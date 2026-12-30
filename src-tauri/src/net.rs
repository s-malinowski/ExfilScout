//! Optional sharing on the local network: a read-only live map for a phone, and squad positions.
//! Off until the user starts it. Every API call needs the random key from the link.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream, UdpSocket},
    sync::{atomic::{AtomicUsize, Ordering}, Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

pub const PORT: u16 = 17870;
const MAX_BODY: usize = 256 * 1024;
const MAX_SQUAD: usize = 10;

#[derive(Default)]
pub struct Live {
    pub snapshot: Mutex<Option<Value>>,
    squad: Mutex<HashMap<String, (Instant, Value)>>,
    key: OnceLock<String>,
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
}

/// Starts the server once and returns `address/key`.
pub fn start(live: &Arc<Live>, port: u16, assets: Asset) -> Result<String, String> {
    if live.key.get().is_none() {
        let listener = TcpListener::bind(("0.0.0.0", port)).map_err(|e| format!("Port {port} is not available: {e}"))?;
        let mut raw = [0u8; 16];
        getrandom::fill(&mut raw).map_err(|e| e.to_string())?;
        let _ = live.key.set(raw.iter().map(|b| format!("{b:02x}")).collect());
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
    Ok(format!("{}:{port}/{}", local_ip(), live.key.get().unwrap()))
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
        write!(out, "HTTP/1.1 {code}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'self'; img-src 'self' data: https://assets.tarkov.dev https://maps.tarkov.dev; style-src 'self' 'unsafe-inline'; connect-src 'self' https://assets.tarkov.dev\r\n\r\n", body.len())?;
        out.write_all(body)
    };
    if let Some(call) = path.strip_prefix("/api/") {
        if live.key.get() != Some(&key) {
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
    let (host, key) = code.trim().trim_start_matches("http://").split_once('/').ok_or("The squad code should look like 192.168.0.10:17870/key")?;
    let plain = |s: &str, extra: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c));
    if !plain(host, ".:-[]") || !plain(key, "") {
        return Err("The squad code should look like 192.168.0.10:17870/key".into());
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(4)).redirects(0).build();
    match agent.post(&format!("http://{host}/api/squad")).set("X-Key", key).send_json(me) {
        Ok(r) => {
            let list: Vec<Value> = serde_json::from_reader(r.into_reader().take((MAX_BODY * MAX_SQUAD) as u64)).map_err(|e| e.to_string())?;
            Ok(list.into_iter().take(MAX_SQUAD).collect())
        }
        Err(ureq::Error::Status(_, r)) => Err(r.into_json::<String>().unwrap_or_else(|_| "The host refused".into())),
        Err(_) => Err("Cannot reach the squad host".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn squad_needs_the_key_and_members_see_each_other() {
        let live = Arc::new(Live::default());
        let code = start(&live, 17871, Box::new(|n| (n == "index.html").then(|| (b"hi".to_vec(), "text/html".into())))).unwrap();
        let key = code.rsplit('/').next().unwrap();
        let local = format!("127.0.0.1:17871/{key}");
        assert!(sync(&local, &json!({ "id": "a", "name": "A" })).unwrap().is_empty());
        assert_eq!(sync(&local, &json!({ "id": "b" })).unwrap()[0]["name"], "A");
        assert_eq!(sync("127.0.0.1:17871/wrong", &json!({ "id": "c" })).unwrap_err(), "Wrong key");
        assert!(sync("evil.example/x@y/key", &json!({})).is_err());
        for i in 0..8 {
            live.join(json!({ "id": format!("m{i}") })).unwrap();
        }
        assert_eq!(sync(&local, &json!({ "id": "late" })).unwrap_err(), "The squad is full");
        assert_eq!(ureq::get("http://127.0.0.1:17871/").call().unwrap().into_string().unwrap(), "hi");
        assert!(ureq::get("http://127.0.0.1:17871/../exfilscout.db").call().is_err());
    }
}
