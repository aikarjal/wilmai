//! The native app owns its own proxy credentials. Only the gateway and
//! destination labels cross into the WebView, never a token or a file path.
use reqwest::{header::HeaderValue, Client, Proxy, Url};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::OnceLock;
use tokio::sync::Mutex;

const INVALID: &str = "Invalid proxy file";
const LOCKED: &str = "Home proxy keychain unavailable";
const UNREACHABLE: &str = "Home proxy connection failed";

// No keychain access on ordinary launches. The marker contains no credentials.
static MARKER: OnceLock<PathBuf> = OnceLock::new();
pub fn init(folder: PathBuf) {
    let _ = MARKER.set(folder.join("wilma-proxy.enabled"));
}

#[derive(Clone, Serialize, Deserialize)]
struct Route {
    url: String,
    token: String,
}

type Routes = BTreeMap<String, Route>;
type Labels = BTreeMap<String, String>;

fn entry() -> super::SecretEntry {
    super::SecretEntry {
        service: "ai.wilm.home.proxy".into(),
        account: "gateways".into(),
        #[cfg(not(test))]
        keychain_file: None,
        #[cfg(test)]
        keychain_file: Some(
            std::env::var("WILMAI_HOME_PROXY_TEST_KEYCHAIN")
                .expect("temporary test keychain required"),
        ),
    }
}

fn parse_export(data: &str) -> Result<(String, Route), &'static str> {
    let (mut endpoint, mut tenant, mut secret) = (None, None, None);
    for line in data.lines() {
        if let Some(value) = line.strip_prefix("# WILMAI_TENANT_HOST=") {
            if tenant.replace(value).is_some()
                || (value != "directory" && !super::wilma_hosts().contains(value))
            {
                return Err(INVALID);
            }
        } else if let Some(value) = line.strip_prefix("WILMAI_PROXY=") {
            if endpoint.replace(value).is_some() {
                return Err(INVALID);
            }
        } else if let Some(value) = line.strip_prefix("WILMAI_PROXY_TOKEN=") {
            if secret.replace(value).is_some() {
                return Err(INVALID);
            }
        } else if !line.is_empty() && !line.starts_with("# ") {
            return Err(INVALID);
        }
    }
    let url = endpoint.ok_or(INVALID)?;
    let token = secret.ok_or(INVALID)?;
    let parsed = Url::parse(url).map_err(|_| INVALID)?;
    if parsed.scheme() != "https"
        || parsed.origin().ascii_serialization() != url
        || parsed.port() == Some(0)
        || token.len() != 64
        || !token.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(INVALID);
    }
    let key = match tenant {
        Some("directory") | None => "*",
        Some(host) => host,
    };
    Ok((
        key.to_owned(),
        Route {
            url: url.to_owned(),
            token: token.to_owned(),
        },
    ))
}

fn build(route: &Route) -> Result<Client, &'static str> {
    let mut auth =
        HeaderValue::from_str(&format!("Bearer {}", route.token)).map_err(|_| INVALID)?;
    auth.set_sensitive(true);
    let proxy = Proxy::https(&route.url)
        .map_err(|_| INVALID)?
        .custom_http_auth(auth);
    let builder = super::http_builder().no_proxy().proxy(proxy);
    #[cfg(test)]
    let builder = if let Ok(path) = std::env::var("WILMAI_TEST_ROOTS") {
        let certs = reqwest::Certificate::from_pem_bundle(&std::fs::read(path).unwrap()).unwrap();
        certs
            .into_iter()
            .fold(builder, |builder, cert| builder.add_root_certificate(cert))
    } else {
        builder
    };
    builder.build().map_err(|_| INVALID)
}

struct State {
    routes: Routes,
    clients: BTreeMap<String, Client>,
}

impl State {
    fn new(routes: Routes) -> Result<Self, &'static str> {
        let mut clients = BTreeMap::new();
        for (key, route) in &routes {
            clients.insert(key.clone(), build(route)?);
        }
        Ok(Self { routes, clients })
    }
    fn get(&self, host: &str) -> Option<Client> {
        self.clients
            .get(host)
            .or_else(|| self.clients.get("*"))
            .cloned()
    }
    fn labels(&self) -> Labels {
        self.routes
            .iter()
            .map(|(key, route)| (key.clone(), route.url.clone()))
            .collect()
    }
}

static STATE: Mutex<Option<State>> = Mutex::const_new(None);
static PENDING: Mutex<Option<(String, Route)>> = Mutex::const_new(None);

async fn load(state: &mut Option<State>) -> Result<&State, &'static str> {
    if state.is_none() {
        let marker = MARKER.get().ok_or(LOCKED)?;
        let routes = if marker.try_exists().map_err(|_| LOCKED)? {
            let raw = super::read_secrets(entry())
                .await
                .map_err(|_| LOCKED)?
                .ok_or(LOCKED)?;
            serde_json::from_str(&raw).map_err(|_| LOCKED)?
        } else {
            Routes::new()
        };
        *state = Some(State::new(routes)?);
    }
    state.as_ref().ok_or(LOCKED)
}

async fn save(state: &mut Option<State>, routes: Routes) -> Result<Labels, &'static str> {
    let marker = MARKER.get().ok_or(LOCKED)?;
    let next = State::new(routes)?;
    if next.routes.is_empty() {
        if marker.try_exists().map_err(|_| LOCKED)? {
            super::delete_secrets(entry()).await.map_err(|_| LOCKED)?;
            std::fs::remove_file(marker).map_err(|_| LOCKED)?;
        }
    } else {
        let value = serde_json::to_string(&next.routes).map_err(|_| LOCKED)?;
        if !super::valid_secret_value(&value) {
            return Err("Too many proxy settings");
        }
        let created = !marker.try_exists().map_err(|_| LOCKED)?;
        if created {
            super::replace_sessions_file(marker, "enabled").map_err(|_| LOCKED)?;
        }
        // The macOS backend replaces an entry by deleting and adding it.
        // Confirm persistence before telling the user to discard the export.
        if super::write_secrets(entry(), value.clone()).await.is_err()
            || super::read_secrets(entry()).await.ok().flatten() != Some(value)
        {
            if created {
                let _ = super::delete_secrets(entry()).await;
                let _ = std::fs::remove_file(marker);
            } else if let Some(previous) = state.as_ref() {
                let prior = serde_json::to_string(&previous.routes).map_err(|_| LOCKED)?;
                let _ = super::write_secrets(entry(), prior).await;
            }
            return Err(LOCKED);
        }
    }
    let labels = next.labels();
    *state = Some(next);
    Ok(labels)
}

pub async fn client(url: &Url) -> Result<Option<Client>, &'static str> {
    let mut state = STATE.lock().await;
    let client = load(&mut state).await?.get(url.host_str().ok_or(INVALID)?);
    if client.is_some() && url.port_or_known_default() != Some(443) {
        return Err(INVALID);
    }
    Ok(client)
}

#[tauri::command]
pub async fn proxy_status() -> Result<Labels, &'static str> {
    let mut state = STATE.lock().await;
    Ok(load(&mut state).await?.labels())
}

#[tauri::command]
pub async fn proxy_choose() -> Result<Option<(String, String)>, &'static str> {
    let mut pending = PENDING.lock().await;
    *pending = None;
    let Some(file) = rfd::AsyncFileDialog::new()
        .add_filter("WilmAI", &["env"])
        .pick_file()
        .await
    else {
        return Ok(None);
    };
    let path = file.path();
    let info = tokio::fs::metadata(path).await.map_err(|_| INVALID)?;
    if !info.is_file() || info.len() > 4096 {
        return Err(INVALID);
    }
    let data = tokio::fs::read_to_string(path).await.map_err(|_| INVALID)?;
    let (key, route) = parse_export(&data)?;
    let preview = (key.clone(), route.url.clone());
    *pending = Some((key, route));
    Ok(Some(preview))
}

#[tauri::command]
pub async fn proxy_apply(scope: Option<String>) -> Result<Labels, &'static str> {
    let mut pending = PENDING.lock().await;
    let mut state = STATE.lock().await;
    let mut routes = load(&mut state).await?.routes.clone();
    if let Some(key) = scope {
        let (allowed, route) = pending.as_ref().ok_or(INVALID)?;
        if (allowed != "*" && allowed != &key)
            || (key != "*" && !super::wilma_hosts().contains(&key))
        {
            return Err(INVALID);
        }
        routes.insert(key, route.clone());
        let result = save(&mut state, routes).await?;
        *pending = None;
        Ok(result)
    } else {
        *pending = None;
        Ok(load(&mut state).await?.labels())
    }
}

#[tauri::command]
pub async fn proxy_remove(scope: Option<String>) -> Result<Labels, &'static str> {
    if scope.is_none() {
        *PENDING.lock().await = None;
    }
    let mut state = STATE.lock().await;
    let mut routes = Routes::new();
    if let Some(key) = scope {
        routes = load(&mut state).await?.routes.clone();
        routes.remove(&key);
    }
    save(&mut state, routes).await
}

#[tauri::command]
pub async fn proxy_check(host: String) -> Result<(), &'static str> {
    if !super::wilma_hosts().contains(&host) {
        return Err(INVALID);
    }
    let url = Url::parse(&format!("https://{host}/login")).map_err(|_| INVALID)?;
    let response = client(&url)
        .await?
        .ok_or("Direct")?
        .get(url)
        .send()
        .await
        .map_err(|_| UNREACHABLE)?;
    if !(200..400).contains(&response.status().as_u16()) {
        return Err(UNREACHABLE);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    #[ignore = "started by test/proxy.mjs --home with an isolated TLS fixture"]
    async fn home_connect() {
        let file = std::fs::read_to_string(std::env::var("WILMAI_TEST_AGENT").unwrap()).unwrap();
        let routes = Routes::from([parse_export(&file).unwrap()]);
        *STATE.lock().await = Some(State::new(routes).unwrap());
        for host in ["helsinki.inschool.fi", "ahlman.inschool.fi"] {
            proxy_check(host.to_owned()).await.unwrap();
        }
    }

    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "requires WILMAI_HOME_PROXY_TEST_KEYCHAIN in a fresh temporary directory"]
    async fn home_proxy_keychain() {
        let path = PathBuf::from(std::env::var("WILMAI_HOME_PROXY_TEST_KEYCHAIN").unwrap());
        init(path.parent().unwrap().to_path_buf());
        assert!(proxy_status().await.unwrap().is_empty());
        let file = format!("WILMAI_PROXY=https://relay.example.org\n# WILMAI_TENANT_HOST=directory\nWILMAI_PROXY_TOKEN={}\n", "a".repeat(64));
        *PENDING.lock().await = Some(parse_export(&file).unwrap());
        proxy_apply(Some("*".into())).await.unwrap();
        *STATE.lock().await = None;
        assert_eq!(
            proxy_status().await.unwrap()["*"],
            "https://relay.example.org"
        );
        *PENDING.lock().await = Some(parse_export(&file.replace("relay", "other")).unwrap());
        let school = "ahlman.inschool.fi".to_owned();
        proxy_apply(Some(school.clone())).await.unwrap();
        *STATE.lock().await = None;
        assert_eq!(
            proxy_status().await.unwrap()[&school],
            "https://other.example.org"
        );
        assert_eq!(proxy_remove(Some(school)).await.unwrap().len(), 1);
        proxy_remove(None).await.unwrap();
        assert!(super::super::read_secrets(entry()).await.unwrap().is_none());
        assert!(!MARKER.get().unwrap().exists());
    }

    #[test]
    fn only_a_valid_home_export_and_no_secrets_in_preview() {
        let file = format!("WILMAI_PROXY=https://relay.example.org\n# WILMAI_TENANT_HOST=directory\nWILMAI_PROXY_TOKEN={}\n", "a".repeat(64));
        let mut routes = Routes::from([parse_export(&file).unwrap()]);
        assert!(routes.contains_key("*"));
        let school = "ahlman.inschool.fi";
        let (key, special) = parse_export(
            &file
                .replace("directory", school)
                .replace("relay", "special"),
        )
        .unwrap();
        routes.insert(key, special);
        let state = State::new(routes).unwrap();
        assert_eq!(state.labels()[school], "https://special.example.org");
        assert!(!serde_json::to_string(&state.labels())
            .unwrap()
            .contains(&"a".repeat(64)));
        assert!(parse_export(&file.replace("directory", "foreign.invalid")).is_err());
        assert!(parse_export(&file.repeat(2)).is_err());
        assert!(parse_export(&file.replace("https:", "http:")).is_err());
        assert!(parse_export(&file.replace("relay", "user@relay")).is_err());
    }
}
