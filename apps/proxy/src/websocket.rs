// TLS to the school is established by the client inside the binary frames.
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use ring::digest::{Context, SHA1_FOR_LEGACY_USE_ONLY};
use tokio::io::{self, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio_tungstenite::{
    tungstenite::{
        protocol::{Role, WebSocketConfig},
        Message,
    },
    WebSocketStream,
};

#[derive(Debug, PartialEq)]
pub enum Route {
    Connect,
    Auth,
    Check(String),
    Tunnel(String),
}

pub fn handshake(headers: &[httparse::Header<'_>]) -> Result<String, u16> {
    let one = |name: &str| {
        let mut values = headers.iter().filter(|h| h.name.eq_ignore_ascii_case(name));
        let value = values.next().ok_or(400u16)?.value;
        if values.next().is_some() {
            return Err(400u16);
        }
        Ok(value)
    };
    let key = one("Sec-WebSocket-Key")?;
    if !one("Upgrade")?.eq_ignore_ascii_case(b"websocket")
        || !one("Connection")?
            .split(|&b| b == b',')
            .any(|v| v.trim_ascii().eq_ignore_ascii_case(b"upgrade"))
        || one("Sec-WebSocket-Version")? != b"13"
        || key.len() != 24
        || STANDARD.decode(key).map_err(|_| 400u16)?.len() != 16
    {
        return Err(400);
    }
    // RFC 6455 handshake only. Token authentication always uses SHA-256.
    let mut sha = Context::new(&SHA1_FOR_LEGACY_USE_ONLY);
    sha.update(key);
    sha.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
    Ok(STANDARD.encode(sha.finish()))
}

async fn upgrade<S: AsyncRead + AsyncWrite + Unpin>(
    mut client: S,
    accept: String,
) -> io::Result<WebSocketStream<S>> {
    client.write_all(format!("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: {accept}\r\n\r\n").as_bytes()).await?;
    client.flush().await?;
    let config = WebSocketConfig::default()
        .read_buffer_size(16384)
        .write_buffer_size(0)
        .max_write_buffer_size(131072)
        .max_frame_size(Some(65536))
        .max_message_size(Some(65536));
    Ok(WebSocketStream::from_raw_socket(client, Role::Server, Some(config)).await)
}

pub async fn check(client: impl AsyncRead + AsyncWrite + Unpin, accept: String) -> io::Result<()> {
    let mut ws = upgrade(client, accept).await?;
    if let Some(Ok(Message::Text(text))) = ws.next().await {
        if text == "ping" {
            ws.send(Message::text("pong"))
                .await
                .map_err(io::Error::other)?;
            let _ = ws
                .close(Some(tokio_tungstenite::tungstenite::protocol::CloseFrame {
                    code:
                        tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode::Normal,
                    reason: "".into(),
                }))
                .await;
        }
    }
    Ok(())
}

pub async fn relay(
    client: impl AsyncRead + AsyncWrite + Unpin,
    accept: String,
    upstream: tokio::net::TcpStream,
) -> io::Result<()> {
    let (mut sink, mut source) = upgrade(client, accept).await?.split();
    let (mut reader, mut writer) = upstream.into_split();
    // Bound buffering in both directions. A stalled upload must not block downloads.
    let upload = async {
        while let Some(Ok(frame)) = source.next().await {
            match frame {
                Message::Binary(bytes) => writer.write_all(&bytes).await?,
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => break,
            }
        }
        Ok(())
    };
    let download = async {
        let mut buf = [0; 16384];
        loop {
            let n = reader.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            sink.send(Message::binary(buf[..n].to_vec()))
                .await
                .map_err(io::Error::other)?;
        }
        Ok(())
    };
    tokio::select! { result=upload=>result, result=download=>result }
}
