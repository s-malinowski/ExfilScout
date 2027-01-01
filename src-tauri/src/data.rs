//! Game data from json.tarkov.dev, cached on disk so the app also works offline.
use std::{fs, path::Path, sync::{atomic::{AtomicU32, Ordering}, Arc}, time::Duration};

const FILES: [&str; 8] = ["tasks", "maps", "items", "hideout", "traders", "crafts", "barters", "prices"];
/// Languages of the game whose names the app can also read from the screen.
const LANGUAGES: [&str; 11] = ["en", "cs", "de", "es", "fr", "hu", "it", "pt", "ro", "sk", "tr"];
const MAX_AGE: Duration = Duration::from_secs(15 * 60);

fn agent() -> Result<ureq::Agent, String> {
    let tls = native_tls::TlsConnector::new().map_err(|e| e.to_string())?;
    Ok(ureq::AgentBuilder::new().tls_connector(Arc::new(tls)).timeout(Duration::from_secs(60)).user_agent("ExfilScout").build())
}

/// `name` is an endpoint, optionally with a language suffix such as `tasks_en`.
pub fn load(cache: &Path, mode: &str, name: &str, force: bool) -> Result<String, String> {
    let (base, lang) = name.split_once('_').unwrap_or((name, "en"));
    if !crate::store::MODES.contains(&mode) || !FILES.contains(&base) || !LANGUAGES.contains(&lang) {
        return Err(format!("Unknown data: {mode}/{name}"));
    }
    let file = cache.join(format!("{mode}-{name}.json"));
    let fresh = fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age < MAX_AGE);
    if fresh && !force {
        if let Ok(text) = fs::read_to_string(&file) {
            return Ok(text);
        }
    }
    match download(&format!("https://json.tarkov.dev/{mode}/{name}")) {
        Ok(text) => {
            // Fresh data is still good when it cannot be cached.
            let _ = save(&file, text.as_bytes());
            Ok(text)
        }
        Err(e) => fs::read_to_string(&file).map_err(|_| format!("Could not download {name}: {e}")),
    }
}

/// Writes then renames, so a crash never leaves half a file behind. The temporary name is unique,
/// as the same file can be downloaded twice at once.
fn save(file: &Path, text: &[u8]) -> std::io::Result<()> {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let tmp = file.with_extension(format!("{}-{}.tmp", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed)));
    fs::create_dir_all(file.parent().unwrap_or(Path::new("")))?;
    fs::write(&tmp, text)?;
    fs::rename(&tmp, file).inspect_err(|_| drop(fs::remove_file(&tmp)))
}

/// A picture of a part of a map, empty where there is none. Pictures hardly ever change and a changed map gets a new address.
pub fn tile(cache: &Path, url: &str) -> Result<Vec<u8>, String> {
    static AGENT: std::sync::OnceLock<Result<ureq::Agent, String>> = std::sync::OnceLock::new();
    const MONTH: Duration = Duration::from_secs(30 * 24 * 60 * 60);
    let path = ["https://assets.tarkov.dev/maps/", "https://maps.tarkov.dev/"].iter().find_map(|host| url.strip_prefix(host));
    let name = path.and_then(|p| p.strip_suffix(".png")).filter(|p| p.chars().all(|c| c.is_ascii_alphanumeric() || "/_-.".contains(c)) && !p.contains(".."));
    let name = name.ok_or("Address not allowed")?.replace('/', "~");
    let file = cache.join("tiles").join(name);
    let fresh = fs::metadata(&file).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|age| age < MONTH);
    if let (true, Ok(bytes)) = (fresh, fs::read(&file)) {
        return Ok(bytes);
    }
    let mut bytes = Vec::new();
    let got = match AGENT.get_or_init(agent).clone()?.get(url).call() {
        Ok(r) => std::io::Read::read_to_end(&mut std::io::Read::take(r.into_reader(), 4 << 20), &mut bytes).map(drop).map_err(|e| e.to_string()),
        Err(ureq::Error::Status(403 | 404, _)) => Ok(()),
        Err(e) => Err(e.to_string()),
    };
    match got {
        Ok(()) => {
            let _ = save(&file, &bytes);
            Ok(bytes)
        }
        Err(e) => fs::read(&file).map_err(|_| format!("Could not download the map pictures: {e}")),
    }
}

fn download(url: &str) -> Result<String, String> {
    let mut text = String::new();
    let reader = agent()?.get(url).call().map_err(|e| e.to_string())?.into_reader();
    std::io::Read::read_to_string(&mut std::io::Read::take(reader, 200 << 20), &mut text).map_err(|e| e.to_string())?;
    serde_json::from_str::<serde::de::IgnoredAny>(&text).map_err(|e| format!("damaged response: {e}"))?;
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_only_for_known_files() {
        let dir = std::env::temp_dir();
        for (mode, name) in [("regular", "items_xx"), ("regular", "items_../en"), ("regular", "secrets"), ("arena", "items_de")] {
            assert!(load(&dir, mode, name, false).unwrap_err().starts_with("Unknown data"));
        }
    }

    #[test]
    fn asks_only_for_map_pictures() {
        let dir = std::env::temp_dir();
        for url in ["https://example.com/a.png", "https://maps.tarkov.dev/../a.png", "https://maps.tarkov.dev/a.exe", "https://maps.tarkov.dev/a?b.png", "https://maps.tarkov.dev/c:a.png", "https://maps.tarkov.dev.example.com/a.png"] {
            assert_eq!(tile(&dir, url).unwrap_err(), "Address not allowed", "{url}");
        }
    }

    #[test]
    fn overlapping_saves_all_succeed() {
        let dir = std::env::temp_dir().join(format!("exfilscout-cache-{}", std::process::id()));
        let file = dir.join("regular-tasks.json");
        let text = "x".repeat(200_000);
        fs::create_dir_all(&dir).unwrap();
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| drop(save(&file, text.as_bytes())));
            }
        });
        assert_eq!(fs::read_to_string(&file).unwrap(), text);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1, "no temporary files left");
        fs::remove_dir_all(&dir).unwrap();
    }
}
