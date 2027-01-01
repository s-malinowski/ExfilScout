//! Optional sharing on the local network: a read-only live map for a phone, and squad positions.
//! Off until the user starts it. Every API call needs a random key: the phone's only reads the map, the squad's only joins the squad.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, ErrorKind, Read, Write},
    net::{TcpListener, TcpStream, UdpSocket},
    sync::{atomic::{AtomicUsize, Ordering}, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

pub const PORT: u16 = 17870;
/// Tests stay on this computer, so Windows does not ask to let every new build through its firewall.
const BIND: &str = if cfg!(test) { "127.0.0.1" } else { "0.0.0.0" };
const MAX_BODY: usize = 256 * 1024;
const MAX_SQUAD: usize = 10;

#[derive(Default)]
pub struct Live {
    pub snapshot: Mutex<Option<Value>>,
    squad: Mutex<HashMap<String, (Instant, Value)>>,
    key: OnceLock<String>,
    /// Set while this app hosts a squad.
    squad_key: Mutex<Option<String>>,
    listening: Mutex<bool>,
    busy: AtomicUsize,
}

pub type Asset = Box<dyn Fn(&str) -> Option<(Vec<u8>, String)> + Send + Sync>;

impl Live {
    /// Adds or refreshes one member and returns the others.
    pub fn join(&self, me: Value) -> Result<Vec<Value>, String> {
        let id = me.get("id").and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 64).ok_or("Missing member id")?.to_string();
        let mut squad = self.squad.lock().unwrap_or_else(|p| p.into_inner());
        squad.retain(|_, (seen, _)| seen.elapsed() < Duration::from_secs(30));
        if !squad.contains_key(&id) && squad.len() >= MAX_SQUAD {
            return Err("The squad is full".into());
        }
        squad.insert(id.clone(), (Instant::now(), me));
        Ok(squad.iter().filter(|(k, _)| **k != id).map(|(_, v)| v.1.clone()).collect())
    }

    /// Closes the hosted squad: its code stops working and everyone is forgotten.
    pub fn leave(&self) {
        *self.squad_key.lock().unwrap_or_else(|p| p.into_inner()) = None;
        self.squad.lock().unwrap_or_else(|p| p.into_inner()).clear();
    }
}

/// Opens the live map for a phone and returns `address/key`. The key lasts until the app closes.
pub fn start(live: &Arc<Live>, port: u16, assets: Asset) -> Result<String, String> {
    listen(live, port, assets)?;
    if live.key.get().is_none() {
        let mut raw = [0u8; 16];
        getrandom::fill(&mut raw).map_err(|e| e.to_string())?;
        let _ = live.key.set(raw.iter().map(|b| format!("{b:02x}")).collect());
    }
    Ok(format!("{}:{port}/{}", local_ip(), live.key.get().unwrap()))
}

/// Opens the squad and returns its code. The caller keeps the key, so the code outlives a restart.
pub fn host(live: &Arc<Live>, port: u16, assets: Asset, key: &str) -> Result<String, String> {
    if key.len() < 32 || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err("The squad key is too weak".into());
    }
    listen(live, port, assets)?;
    *live.squad_key.lock().unwrap_or_else(|p| p.into_inner()) = Some(key.into());
    Ok(format!("{}:{port}/{key}", local_ip()))
}

/// Starts the server once.
fn listen(live: &Arc<Live>, port: u16, assets: Asset) -> Result<(), String> {
    let mut listening = live.listening.lock().unwrap_or_else(|p| p.into_inner());
    if !*listening {
        let listener = TcpListener::bind((BIND, port)).map_err(|e| if e.kind() == ErrorKind::AddrInUse { "Port in use".into() } else { format!("Port {port} is not available: {e}") })?;
        *listening = true;
        let (live, assets) = (live.clone(), Arc::new(assets));
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                if live.busy.fetch_add(1, Ordering::SeqCst) >= 64 {
                    live.busy.fetch_sub(1, Ordering::SeqCst);
                    continue;
                }
                let (live, assets) = (live.clone(), assets.clone());
                std::thread::spawn(move || {
                    let _ = serve(stream, &live, &assets);
                    live.busy.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
    }
    Ok(())
}

/// The address other devices on the network can reach. Connecting a UDP socket sends nothing.
fn local_ip() -> String {
    UdpSocket::bind("0.0.0.0:0").and_then(|s| s.connect("192.0.2.1:9").and_then(|_| s.local_addr())).map_or("127.0.0.1".into(), |a| a.ip().to_string())
}

fn serve(stream: TcpStream, live: &Live, assets: &Asset) -> std::io::Result<()> {
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut out = stream.try_clone()?;
    let mut input = BufReader::new(stream.take((MAX_BODY + 16 * 1024) as u64));
    let (mut first, mut length, mut key) = (String::new(), 0usize, String::new());
    input.read_line(&mut first)?;
    loop {
        let mut line = String::new();
        if input.read_line(&mut line)? == 0 || line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            match name.to_ascii_lowercase().as_str() {
                "content-length" => length = value.trim().parse().unwrap_or(usize::MAX),
                "x-key" => key = value.trim().into(),
                _ => {}
            }
        }
    }
    let mut parts = first.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or("/").split('?').next().unwrap_or("/"));
    let reply = |out: &mut TcpStream, code: &str, mime: &str, body: &[u8]| {
        write!(out, "HTTP/1.1 {code}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data: https://assets.tarkov.dev https://maps.tarkov.dev; style-src 'self' 'unsafe-inline'; connect-src 'self' https://assets.tarkov.dev https://tarkovmappro.com\r\n\r\n", body.len())?;
        out.write_all(body)
    };
    if let Some(call) = path.strip_prefix("/api/") {
        let squad = live.squad_key.lock().unwrap_or_else(|p| p.into_inner()).clone();
        if (if call == "squad" { squad.as_ref() } else { live.key.get() }) != Some(&key) {
            return reply(&mut out, "403 Forbidden", "application/json", b"\"Wrong key\"");
        }
        let answer = match (method, call) {
            ("GET", "state") => Ok(live.snapshot.lock().unwrap_or_else(|p| p.into_inner()).clone().unwrap_or(Value::Null)),
            ("POST", "squad") if length <= MAX_BODY => {
                let mut body = vec![0; length];
                input.read_exact(&mut body)?;
                serde_json::from_slice(&body).map_err(|e| e.to_string()).and_then(|me| live.join(me)).map(|m| json!(m))
            }
            _ => Err("Unknown request".into()),
        };
        let (code, body) = match answer { Ok(v) => ("200 OK", v), Err(e) => ("400 Bad Request", json!(e)) };
        return reply(&mut out, code, "application/json", body.to_string().as_bytes());
    }
    let name = if path == "/" { "index.html" } else { path.trim_start_matches('/') };
    match (method == "GET").then(|| assets(name)).flatten() {
        Some((bytes, mime)) => reply(&mut out, "200 OK", &mime, &bytes),
        None => reply(&mut out, "404 Not Found", "text/plain", b"Not found"),
    }
}

/// Sends this player to a squad host and returns the others. `code` is `address:port/key`.
pub fn sync(code: &str, me: &Value) -> Result<Vec<Value>, String> {
    let (host, key) = code.trim().trim_start_matches("http://").split_once('/').ok_or("Wrong code")?;
    let plain = |s: &str, extra: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c));
    if !plain(host, ".:-[]") || !plain(key, "") {
        return Err("Wrong code".into());
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(4)).redirects(0).build();
    match agent.post(&format!("http://{host}/api/squad")).set("X-Key", key).send_json(me) {
        Ok(r) => {
            let list: Vec<Value> = serde_json::from_reader(r.into_reader().take((MAX_BODY * MAX_SQUAD) as u64)).map_err(|e| e.to_string())?;
            Ok(list.into_iter().take(MAX_SQUAD).collect())
        }
        Err(ureq::Error::Status(403, _)) => Err("Squad closed".into()),
        Err(ureq::Error::Status(_, r)) => Err(r.into_json::<String>().unwrap_or_else(|_| "The host refused".into())),
        Err(_) => Err("Host offline".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn squad_needs_the_key_and_members_see_each_other() {
        let live = Arc::new(Live::default());
        let page = || -> Asset { Box::new(|n| (n == "index.html").then(|| (b"hi".to_vec(), "text/html".into()))) };
        let key = "0123456789abcdef0123456789abcdef";
        assert!(host(&live, 17871, page(), "short").is_err());
        assert!(host(&live, 17871, page(), key).unwrap().ends_with(&format!(":17871/{key}")));
        let local = format!("127.0.0.1:17871/{key}");
        assert!(sync(&local, &json!({ "id": "a", "name": "A" })).unwrap().is_empty());
        assert_eq!(sync(&local, &json!({ "id": "b" })).unwrap()[0]["name"], "A");
        assert_eq!(sync("127.0.0.1:17871/wrong", &json!({ "id": "c" })).unwrap_err(), "Squad closed");
        assert!(sync("evil.example/x@y/key", &json!({})).is_err());
        for i in 0..8 {
            live.join(json!({ "id": format!("m{i}") })).unwrap();
        }
        assert_eq!(sync(&local, &json!({ "id": "late" })).unwrap_err(), "The squad is full");
        assert_eq!(ureq::get("http://127.0.0.1:17871/").call().unwrap().into_string().unwrap(), "hi");
        assert!(ureq::get("http://127.0.0.1:17871/../exfilscout.db").call().is_err());

        assert_eq!(host(&Arc::new(Live::default()), 17871, page(), key).unwrap_err(), "Port in use");

        // The two keys do not open each other's doors, and a closed squad lets nobody in until it is hosted again.
        let phone = start(&live, 17871, page()).unwrap().rsplit('/').next().unwrap().to_string();
        let state = |key: &str| ureq::get("http://127.0.0.1:17871/api/state").set("X-Key", key).call().is_ok();
        assert!(state(&phone) && !state(key) && !state(""));
        assert_eq!(sync(&format!("127.0.0.1:17871/{phone}"), &json!({ "id": "p" })).unwrap_err(), "Squad closed");
        live.leave();
        assert_eq!(sync(&local, &json!({ "id": "b" })).unwrap_err(), "Squad closed");
        assert!(state(&phone));
        host(&live, 17871, page(), key).unwrap();
        assert!(sync(&local, &json!({ "id": "b" })).unwrap().is_empty());
        assert_eq!(sync("127.0.0.1:1/abc", &json!({ "id": "b" })).unwrap_err(), "Host offline");
    }
}
