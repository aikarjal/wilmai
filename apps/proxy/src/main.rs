// Private, allowlisted CONNECT and WebSocket relay. Only the outer TLS terminates here.
// Never log a request, a peer address, an authorization header or a tunnel error.
mod websocket;
use websocket::Route;
mod limits;
use limits::Limits;
use ring::digest::{digest, SHA256};
use std::{
    env, fs, io,
    net::Ipv4Addr,
    sync::Arc,
    time::{Duration, Instant},
};
use subtle::ConstantTimeEq;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{lookup_host, TcpListener, TcpStream},
    sync::Semaphore,
    time::timeout,
};
use tokio_rustls::{
    rustls::{
        pki_types::{pem::PemObject, CertificateDer, PrivateKeyDer},
        ServerConfig,
    },
    TlsAcceptor,
};

struct Policy {
    authorities: std::collections::HashSet<String>,
    diagnostics: bool,
    #[cfg(test)]
    fixture: Option<u16>,
}

impl Policy {
    fn authority(host: &str) -> Option<String> {
        let label = host.strip_suffix(".inschool.fi")?;
        if label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
            || !label
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        {
            return None;
        }
        Some(format!("{host}:443"))
    }

    fn new(host: &str) -> Option<Self> {
        let authorities = if host == "directory" {
            include_str!("schools.txt")
                .lines()
                .map(Self::authority)
                .collect::<Option<_>>()?
        } else {
            std::collections::HashSet::from([Self::authority(host)?])
        };
        Some(Self {
            diagnostics: env::var("WILMAI_DIAGNOSTICS").as_deref() == Ok("1"),
            authorities,
            #[cfg(test)]
            fixture: None,
        })
    }

    fn check(&self, bytes: &[u8], registry: &str) -> Result<([u8; 32], Route, String), u16> {
        let mut headers = [httparse::EMPTY_HEADER; 32];
        let mut req = httparse::Request::new(&mut headers);
        if !matches!(req.parse(bytes), Ok(httparse::Status::Complete(n)) if n == bytes.len())
            || req.version != Some(1)
        {
            return Err(400);
        }
        let route = match (req.method, req.path) {
            (Some("CONNECT"), _) => Route::Connect,
            (Some("GET"), Some("/v1/auth-check")) if self.diagnostics => Route::Auth,
            (Some("GET"), Some("/v1/ws-check")) if self.diagnostics => {
                Route::Check(websocket::handshake(req.headers)?)
            }
            (Some("GET"), Some(path)) if path.starts_with("/v1/tunnel/") => {
                Route::Tunnel(websocket::handshake(req.headers)?)
            }
            _ => return Err(400),
        };
        let probe = matches!(route, Route::Auth | Route::Check(_));
        let upgrade = matches!(route, Route::Tunnel(_));
        let denied = if probe || upgrade { 401u16 } else { 407u16 };
        let mut auth = None;
        for header in req.headers.iter() {
            if upgrade && header.name.eq_ignore_ascii_case("origin") {
                return Err(403);
            }
            if (!upgrade && header.name.eq_ignore_ascii_case("proxy-authorization"))
                || ((probe || upgrade) && header.name.eq_ignore_ascii_case("x-wilma-proxy-token"))
            {
                if auth.replace(header.value).is_some() {
                    return Err(400);
                }
            } else if (probe || upgrade)
                && header.name.eq_ignore_ascii_case("content-length")
                && header.value == b"0"
            {
                continue;
            } else if [
                "content-length",
                "transfer-encoding",
                "authorization",
                "proxy-authorization",
                "cookie",
                "x-wilma-proxy-token",
            ]
            .iter()
            .any(|name| header.name.eq_ignore_ascii_case(name))
            {
                return Err(400);
            }
        }
        let value = auth.ok_or(denied)?;
        let secret = match value.strip_prefix(b"Bearer ") {
            Some(token) if !upgrade => token,
            None if probe || upgrade => value,
            _ => return Err(denied),
        };
        if secret.len() != 64 || !secret.iter().all(u8::is_ascii_hexdigit) {
            return Err(denied);
        }
        let hash = digest(&SHA256, secret);
        let hex = hash
            .as_ref()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>();
        let mut matched = subtle::Choice::from(0);
        for line in registry.lines() {
            let (_, stored) = line.split_once(' ').ok_or(denied)?;
            matched |= stored.as_bytes().ct_eq(hex.as_bytes());
        }
        if !bool::from(matched) {
            return Err(denied);
        }
        let target = if upgrade {
            req.path.and_then(|path| path.strip_prefix("/v1/tunnel/"))
        } else {
            req.path
        };
        let authority = if probe {
            String::new()
        } else {
            self.authorities
                .get(target.ok_or(403u16)?)
                .ok_or(403u16)?
                .clone()
        };
        Ok((hash.as_ref().try_into().unwrap(), route, authority))
    }
}

// Pin the connection to a checked DNS answer. IPv4 only in the first version.
fn public(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_private()
        || ip.is_link_local()
        || ip.is_loopback()
        || ip.is_documentation()
        || a == 0
        || a >= 224
        || (a == 100 && (64..=127).contains(&b))
        || (a == 198 && (b == 18 || b == 19))
        || (a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99))))
}

async fn connect(_policy: &Policy, authority: &str) -> io::Result<TcpStream> {
    #[cfg(test)]
    if let Some(port) = _policy.fixture {
        return TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await;
    }
    let address = lookup_host(authority)
        .await?
        .find(|addr| matches!(addr.ip(), std::net::IpAddr::V4(ip) if public(ip)))
        .ok_or(io::ErrorKind::AddrNotAvailable)?;
    TcpStream::connect(address).await
}

async fn authenticate(
    client: &mut tokio_rustls::server::TlsStream<TcpStream>,
    policy: &Policy,
) -> io::Result<Result<([u8; 32], Route, String), u16>> {
    let mut buf = [0; 8192];
    let mut size = 0;
    while !buf[..size].ends_with(b"\r\n\r\n") {
        let n = client.read(&mut buf[size..]).await?;
        if n == 0 {
            return Ok(Err(400));
        }
        size += n;
    }
    // Atomic replacements affect the next CONNECT, without a service restart.
    let registry = tokio::fs::read_to_string("secrets/tokens").await?;
    Ok(policy.check(&buf[..size], &registry))
}

async fn refuse(
    client: &mut tokio_rustls::server::TlsStream<TcpStream>,
    code: u16,
) -> io::Result<()> {
    let challenge = if code == 407 {
        "Proxy-Authenticate: Bearer\r\n"
    } else if code == 401 {
        "WWW-Authenticate: Bearer\r\nCache-Control: no-store\r\n"
    } else {
        ""
    };
    client.write_all(format!("HTTP/1.1 {code} Refused\r\n{challenge}Connection: close\r\nContent-Length: 0\r\n\r\n").as_bytes()).await?;
    client.shutdown().await?;
    Ok(())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let (policy, tls) = config()?;
    serve(TcpListener::bind("0.0.0.0:8443").await?, policy, tls).await?;
    Ok(())
}

fn config() -> Result<(Policy, TlsAcceptor), Box<dyn std::error::Error>> {
    fs::read_to_string("secrets/tokens")?;
    let policy = Policy::new(&env::var("WILMAI_TENANT_HOST")?)
        .ok_or("Expected a school.inschool.fi hostname or directory")?;
    let certs =
        CertificateDer::pem_file_iter("secrets/fullchain.pem")?.collect::<Result<Vec<_>, _>>()?;
    let key = PrivateKeyDer::from_pem_file("secrets/privkey.pem")?;
    let tls = TlsAcceptor::from(Arc::new(
        ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(certs, key)?,
    ));
    Ok((policy, tls))
}

async fn serve(listener: TcpListener, policy: Policy, tls: TlsAcceptor) -> io::Result<()> {
    let policy = Arc::new(policy);
    let pending = Arc::new(Semaphore::new(32));
    let active = Arc::new(Semaphore::new(64));
    let limits = Arc::new(Limits::default());
    let cleanup = limits.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            cleanup.expire(Instant::now());
        }
    });
    loop {
        let (socket, peer) = listener.accept().await?;
        let ip = peer.ip();
        let Ok(global) = pending.clone().try_acquire_owned() else {
            continue;
        };
        let Some(source) = limits.admit(ip, Instant::now()) else {
            continue;
        };
        let limits = limits.clone();
        let active = active.clone();
        let tls = tls.clone();
        let policy = policy.clone();
        tokio::spawn(async move {
            let auth = async {
                let mut client = tls.accept(socket).await?;
                let result = authenticate(&mut client, &policy).await?;
                Ok::<_, io::Error>((client, result))
            };
            let Ok(Ok((mut client, result))) = timeout(Duration::from_secs(5), auth).await else {
                return;
            };
            let (digest, route, authority) = match result {
                Ok(hash) => hash,
                Err(code) => {
                    if matches!(code, 401 | 407) {
                        limits.failed(ip, Instant::now());
                    }
                    let _ = timeout(Duration::from_secs(1), refuse(&mut client, code)).await;
                    return;
                }
            };
            let (Ok(_total), Some(_token)) = (active.try_acquire_owned(), limits.tunnel(digest))
            else {
                let _ = timeout(Duration::from_secs(1), refuse(&mut client, 429)).await;
                return;
            };
            drop((global, source));
            match route {
                Route::Auth => {
                    let _=timeout(Duration::from_secs(1),async {
                        client.write_all(b"HTTP/1.1 204 No Content\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").await?;
                        client.shutdown().await
                    }).await;
                    return;
                }
                Route::Check(accept) => {
                    let _ = timeout(Duration::from_secs(5), websocket::check(client, accept)).await;
                    return;
                }
                _ => {}
            }
            let Ok(Ok(mut upstream)) =
                timeout(Duration::from_secs(10), connect(&policy, &authority)).await
            else {
                let _ = timeout(Duration::from_secs(1), refuse(&mut client, 502)).await;
                return;
            };
            if let Route::Tunnel(accept) = route {
                let _ = timeout(
                    Duration::from_secs(600),
                    websocket::relay(client, accept, upstream),
                )
                .await;
                return;
            }
            let tunnel = async {
                client
                    .write_all(b"HTTP/1.1 200 Connection Established\r\n\r\n")
                    .await?;
                client.flush().await?;
                tokio::io::copy_bidirectional(&mut client, &mut upstream).await
            };
            let _ = timeout(Duration::from_secs(600), tunnel).await;
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Started by packages/wilma-cli/test/proxy.mjs. Only the test binary can
    // substitute a loopback fixture for the approved public address.
    #[tokio::test]
    #[ignore]
    async fn loopback_fixture() {
        let (mut policy, tls) = config().unwrap();
        policy.fixture = Some(env::var("FIXTURE_PORT").unwrap().parse().unwrap());
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        println!("READY {}", listener.local_addr().unwrap().port());
        serve(listener, policy, tls).await.unwrap();
    }

    #[test]
    fn websocket_requires_one_scoped_token_and_exact_destination() {
        let mut policy = Policy::new("example.inschool.fi").unwrap();
        policy.diagnostics = false;
        let registry = "muse ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb";
        let request = format!(concat!(
            "GET /v1/tunnel/example.inschool.fi:443 HTTP/1.1\r\nHost: relay.example.org\r\n",
            "Connection: keep-alive, Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\n",
            "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nX-Wilma-Proxy-Token: {}\r\n\r\n"
        ), "a".repeat(64));
        assert_eq!(
            policy.check(request.as_bytes(), registry).unwrap().1,
            Route::Tunnel("s3pPLMBiTxaQ9kYGzzhZRbK+xOo=".into())
        );
        assert_eq!(policy.check(request.as_bytes(), ""), Err(401));
        for (from, to, status) in [
            ("example.inschool.fi", "other.inschool.fi", 403),
            (":443", ":8443", 403),
            (":443", ":443?url=other", 403),
            ("Host:", "Origin: https://example.org\r\nHost:", 403),
            ("Host:", "X-Wilma-Proxy-Token: invalid\r\nHost:", 400),
            ("Host:", "Cookie: denied\r\nHost:", 400),
            ("X-Wilma-Proxy-Token:", "Proxy-Authorization: Bearer", 400),
            ("Version: 13", "Version: 12", 400),
            ("dGhl", "@@@@", 400),
        ] {
            assert_eq!(
                policy.check(request.replace(from, to).as_bytes(), registry),
                Err(status)
            );
        }
    }

    #[test]
    fn directory_matches_only_exact_listed_schools() {
        let policy = Policy::new("directory").unwrap();
        assert!(policy.authorities.len() > 400);
        let token = "a".repeat(64);
        let registry = format!(
            "fixture {}",
            digest(&SHA256, token.as_bytes())
                .as_ref()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        );
        let check = |host: &str| {
            policy.check(
                format!("CONNECT {host} HTTP/1.1\r\nProxy-Authorization: Bearer {token}\r\n\r\n")
                    .as_bytes(),
                &registry,
            )
        };
        for host in ["helsinki.inschool.fi:443", "ahlman.inschool.fi:443"] {
            assert_eq!(check(host).unwrap().2, host);
        }
        for host in [
            "unlisted-school.inschool.fi:443",
            "helsinki.inschool.fi:80",
            "helsinki.inschool.fi.evil:443",
            "127.0.0.1:443",
        ] {
            assert_eq!(check(host), Err(403));
        }
    }

    #[test]
    fn only_the_configured_school_with_one_valid_token() {
        let token = "a".repeat(64);
        let policy = Policy::new("example.inschool.fi").unwrap();
        let registry = "muse ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb";

        let request = format!("CONNECT example.inschool.fi:443 HTTP/1.1\r\nProxy-Authorization: Bearer {token}\r\n\r\n");
        assert!(policy.check(request.as_bytes(), registry).is_ok());
        let mut policy = policy;
        policy.diagnostics = false;
        let probe = format!("GET /v1/auth-check HTTP/1.1\r\nProxy-Authorization: {token}\r\n\r\n");
        assert_eq!(policy.check(probe.as_bytes(), registry), Err(400));
        policy.diagnostics = true;
        assert_eq!(
            policy.check(probe.as_bytes(), registry).unwrap().1,
            Route::Auth
        );
        assert_eq!(policy.check(probe.as_bytes(), ""), Err(401));
        for (from, to) in [
            ("GET", "POST"),
            ("auth-check", "auth-check?url=x"),
            ("auth-check", "ws-check"),
            (
                "Proxy-Authorization",
                "X-Wilma-Proxy-Token: invalid\r\nProxy-Authorization",
            ),
            (
                "Proxy-Authorization",
                "Transfer-Encoding: chunked\r\nProxy-Authorization",
            ),
        ] {
            assert_eq!(
                policy.check(probe.replace(from, to).as_bytes(), registry),
                Err(400)
            );
        }
        assert_eq!(
            policy.check(request.replace("Bearer ", "").as_bytes(), registry),
            Err(407)
        );

        for (from, to, code) in [
            ("example.", "other.", 403),
            (":443", ":80", 403),
            ("CONNECT", "GET", 400),
            ("Bearer", "Bearer invalid", 407),
            ("Bearer", "bad\r\nProxy-Authorization: Bearer", 400),
            ("Bearer", "bad\r\nContent-Length: 1\r\nX: Bearer", 400),
        ] {
            assert_eq!(
                policy.check(request.replace(from, to).as_bytes(), registry),
                Err(code)
            );
        }
        assert_eq!(
            policy.check(
                b"CONNECT example.inschool.fi:443 HTTP/1.1\r\n\r\n",
                registry
            ),
            Err(407)
        );
        for bad in [
            "localhost",
            "*.inschool.fi",
            "a.b.inschool.fi",
            ".inschool.fi",
            "example.inschool.fi:443",
            "127.0.0.1",
        ] {
            assert!(Policy::new(bad).is_none());
        }
        assert_eq!(policy.check(request.as_bytes(), ""), Err(407));
    }
    #[test]
    fn no_private_or_reserved_ipv4_destinations() {
        for addr in [
            "127.0.0.1",
            "0.1.2.3",
            "10.0.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "192.168.1.1",
            "100.64.0.1",
            "198.18.0.1",
            "224.1.2.3",
            "255.255.255.255",
        ] {
            assert!(!public(addr.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
    }
}
