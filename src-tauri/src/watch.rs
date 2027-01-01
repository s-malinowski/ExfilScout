//! Finds and follows the files the game writes: logs and screenshots. Never changes them.
use crate::{
    logs::{Entry, Event, Parser},
    shots,
    store::Context,
};
use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

pub fn detect_logs() -> Option<PathBuf> {
    use winreg::{enums::*, RegKey};
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let mut roots = vec![];
    if let Ok(k) = hklm.open_subkey(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\EscapeFromTarkov") {
        roots.extend(k.get_value::<String, _>("InstallLocation").ok().map(PathBuf::from));
    }
    if let Ok(steam) = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam").and_then(|k| k.get_value::<String, _>("SteamPath")) {
        let vdf = fs::read_to_string(Path::new(&steam).join("steamapps/libraryfolders.vdf")).unwrap_or_default();
        roots.extend(vdf.lines().filter_map(|l| {
            let path = l.trim().strip_prefix("\"path\"")?.trim().trim_matches('"').replace("\\\\", "\\");
            Some(Path::new(&path).join("steamapps/common/Escape from Tarkov"))
        }));
    }
    roots.iter().flat_map(|r| [r.join("Logs"), r.join("build").join("Logs")]).find(|p| p.is_dir())
}

/// Game sessions, oldest first, each with the time its folder was made in milliseconds.
fn sessions(logs: &Path) -> Vec<(u64, PathBuf)> {
    let mut dirs: Vec<(u64, PathBuf)> = fs::read_dir(logs)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_name().to_string_lossy().starts_with("log_"))
        .filter_map(|e| Some((e.metadata().ok().filter(|m| m.is_dir())?.created().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as u64, e.path())))
        .collect();
    dirs.sort();
    dirs
}

#[derive(Default)]
pub struct Session {
    dir: PathBuf,
    files: HashMap<PathBuf, (u64, Parser)>,
    pub context: Context,
}

impl Session {
    pub fn new(dir: PathBuf) -> Self {
        Session { dir, ..Default::default() }
    }

    /// New entries from the application and notification logs, in time order.
    pub fn read(&mut self) -> Vec<Entry> {
        let mut paths: Vec<PathBuf> = fs::read_dir(&self.dir)
            .into_iter()
            .flatten()
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                let name = p.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
                name.ends_with(".log") && (name.contains("application") || name.contains("notifications"))
            })
            .collect();
        paths.sort();
        let mut out = vec![];
        for path in paths {
            let (offset, parser) = self.files.entry(path.clone()).or_default();
            if let Ok(text) = complete_lines(&path, offset) {
                out.extend(parser.feed(&text));
            }
        }
        out.sort_by(|a, b| a.at.cmp(&b.at));
        out
    }
}

fn complete_lines(path: &Path, offset: &mut u64) -> std::io::Result<String> {
    let mut f = File::open(path)?;
    if f.metadata()?.len() <= *offset {
        return Ok(String::new());
    }
    f.seek(SeekFrom::Start(*offset))?;
    let mut bytes = vec![];
    f.read_to_end(&mut bytes)?;
    bytes.truncate(bytes.iter().rposition(|b| *b == b'\n').map_or(0, |i| i + 1));
    *offset += bytes.len() as u64;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[derive(Debug, Default, PartialEq)]
pub struct Imported {
    pub sessions: usize,
    pub applied: usize,
    pub skipped: usize,
    /// When the newest session was made.
    pub newest: Option<u64>,
}

/// Reads the sessions made at `since` or later, or all of them, and hands each to `apply` as the store does it.
/// With `known_only`, characters without a profile are left out.
pub fn import_history(logs: &Path, since: Option<u64>, known_only: bool, mut apply: impl FnMut(&mut Context, &[Entry]) -> Result<(usize, usize), String>) -> Result<Imported, String> {
    let mut out = Imported::default();
    for (made, dir) in sessions(logs).into_iter().filter(|(made, _)| since.is_none_or(|t| *made >= t)) {
        let mut s = Session::new(dir);
        s.context.known_only = known_only;
        let entries = s.read();
        let (applied, skipped) = apply(&mut s.context, &entries)?;
        out = Imported { sessions: out.sessions + 1, applied: out.applied + applied, skipped: out.skipped + skipped, newest: Some(made) };
    }
    Ok(out)
}

/// What is happening in the game right now. Kept here so a window can ask for it at any time.
#[derive(Default, Clone, PartialEq, serde::Serialize)]
pub struct Now {
    /// Location id or scene path of the latest raid.
    pub place: Option<String>,
    /// When the current raid was created, in log time. None outside raids.
    pub raid: Option<String>,
    /// The server session of the current raid, the same for everyone in it.
    pub session: Option<String>,
    /// When everyone had loaded and the countdown began.
    pub ready: Option<String>,
    pub started: Option<String>,
    /// Whether the current raid is played as a Scav. None when the log does not tell.
    pub scav: Option<bool>,
    pub position: Option<shots::Position>,
    /// The last screenshot was taken before the game knew the position.
    pub unplaced: bool,
}

impl Now {
    pub fn apply(&mut self, entries: &[Entry]) {
        for e in entries {
            match &e.event {
                Event::RaidCreated { location, session, scav, .. } => *self = Now { place: Some(location.clone()), raid: Some(e.at.clone()), session: Some(session.clone()).filter(|s| !s.is_empty()), scav: *scav, ..Default::default() },
                // Offline raids only name the scene.
                Event::Scene { path } if self.raid.is_none() => *self = Now { place: Some(path.clone()), ..Default::default() },
                Event::RaidReady => self.ready = Some(e.at.clone()),
                Event::RaidStarted => self.started = Some(e.at.clone()),
                Event::RaidOver | Event::RaidCancelled | Event::Profile { .. } => *self = Now { place: self.place.take(), ..Default::default() },
                _ => {}
            }
        }
    }

    pub fn screenshot(&mut self, name: &str) {
        match shots::parse(name) {
            Some(p) => (self.position, self.unplaced) = (Some(p), false),
            None => self.unplaced = self.raid.is_some(),
        }
    }
}

/// `2026-12-30[19-04]_...` as `2026-12-30 19:04`, comparable with log times.
fn shot_minute(name: &str) -> Option<String> {
    let (day, rest) = name.split_once('[')?;
    Some(format!("{day} {}", rest.split_once(']')?.0.replace('-', ":")))
}

/// Screenshots that carry a position, from the minute `from` until the minute `to`. Pictures of menus have no
/// position in their name, and other files are not the game's, so those are never listed.
pub fn placed_shots(dir: &Path, from: Option<&str>, to: Option<&str>) -> Vec<PathBuf> {
    let taken = |name: &str| {
        let at = shots::parse(name).and(shot_minute(name));
        at.is_some_and(|t| from.is_none_or(|f| f.get(..16).is_some_and(|f| t.as_str() >= f)) && to.is_none_or(|e| e.get(..16).is_some_and(|e| t.as_str() < e)))
    };
    fs::read_dir(dir).into_iter().flatten().flatten().filter(|e| taken(&e.file_name().to_string_lossy())).map(|e| e.path()).collect()
}

#[derive(Default)]
pub struct Watcher {
    logs: PathBuf,
    session: Session,
    shots: PathBuf,
    seen: HashSet<String>,
}

impl Watcher {
    pub fn poll_logs(&mut self, logs: &Path) -> (Vec<Entry>, &mut Context) {
        if let Some((_, dir)) = sessions(logs).pop() {
            if self.logs != logs || self.session.dir != dir {
                self.logs = logs.into();
                self.session = Session::new(dir);
            }
        }
        (self.session.read(), &mut self.session.context)
    }

    /// Newest screenshot since the last poll. The first poll only accepts one from the raid
    /// that is already running, given by its start time.
    pub fn poll_shots(&mut self, dir: &Path, raid: Option<&str>) -> Option<String> {
        let names = fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name().to_string_lossy().into_owned());
        let mut new: Vec<String> = names.filter(|n| !self.seen.contains(n)).collect();
        new.sort();
        self.seen.extend(new.iter().cloned());
        if self.shots != dir {
            self.shots = dir.into();
            new.retain(|n| shots::parse(n).is_some() && raid.is_some_and(|r| shot_minute(n).as_deref() >= r.get(..16)));
        }
        new.retain(|n| n.ends_with(".png"));
        new.pop()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn now_follows_a_raid() {
        let at = |t: &str, event| Entry { at: format!("2026-12-30 {t}:00.000"), event };
        let mut n = Now::default();
        n.apply(&[at("19:03", Event::RaidCreated { location: "Woods".into(), raid_id: "R".into(), session: "fr-1".into(), online: true, scav: Some(true) }), at("19:03", Event::Scene { path: "x".into() })]);
        n.screenshot("2026-12-30[19-03]_2.00 (0).png");
        assert_eq!(n.session.as_deref(), Some("fr-1"));
        assert!(n.scav == Some(true) && n.unplaced && n.position.is_none() && n.place.as_deref() == Some("Woods"));
        n.screenshot("2026-12-30[19-04]_1.0, 2.0, 3.0_0.0, 0.0, 0.0, 1.0_2.00 (0).png");
        assert!(!n.unplaced && n.position.is_some());
        n.apply(&[at("19:13", Event::Profile { id: "a".into() })]);
        assert!(n.raid.is_none() && n.session.is_none() && n.scav.is_none() && n.place.is_some());
        n.apply(&[at("19:20", Event::RaidCreated { location: "bigmap".into(), raid_id: "S".into(), session: String::new(), online: true, scav: Some(false) })]);
        assert!(n.session.is_none(), "an empty one is unknown");
        assert!(n.position.is_none(), "position belongs to the previous map");
    }

    #[test]
    fn follows_appended_logs_and_new_screenshots() {
        let root = std::env::temp_dir().join(format!("exfilscout-test-{}", std::process::id()));
        let (logs, shots) = (root.join("Logs"), root.join("Shots"));
        let dir = logs.join("log_2026.12.30_9-00-00");
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(&shots).unwrap();
        fs::write(shots.join("2026-12-30[09-00]_1.0, 2.0, 3.0_0.0, 0.0, 0.0, 1.0 (0).png"), "").unwrap();
        let mut w = Watcher::default();
        let mut f = File::create(dir.join("x application_000.log")).unwrap();
        write!(f, "2026-12-30 09:00:00.000|1|Info|application|Session mode: Pve\n2026-12-30 09:00:01.000|1|Info|application|Game").unwrap();
        assert_eq!(w.poll_logs(&logs).0.len(), 1);
        assert_eq!(w.poll_logs(&logs).0.len(), 0);
        writeln!(f, "Started:1").unwrap();
        assert_eq!(w.poll_logs(&logs).0.len(), 1, "half-written line completes later");
        assert_eq!(w.poll_shots(&shots, None), None, "old screenshot is not a live position");
        fs::write(shots.join("2026-12-30[09-05]_7.0, 2.0, 3.0_0.0, 0.0, 0.0, 1.0 (0).png"), "").unwrap();
        assert!(w.poll_shots(&shots, None).unwrap().contains("7.0"));
        assert_eq!(w.poll_shots(&shots, None), None);
        let first = |raid| Watcher::default().poll_shots(&shots, Some(raid));
        assert!(first("2026-12-30 09:05:40.000").unwrap().contains("7.0"), "app opened during a raid");
        assert_eq!(first("2026-12-30 09:06:00.000"), None, "screenshot from an earlier raid");
        for n in ["2026-12-30[09-05]_2.00 (0).png", "holiday.png"] {
            fs::write(shots.join(n), "").unwrap();
        }
        let listed = |from, to| placed_shots(&shots, from, to).len();
        assert_eq!(listed(None, None), 2, "menus and other pictures stay");
        assert_eq!((listed(Some("2026-12-30 09:05:40.000"), None), listed(None, Some("2026-12-30 09:05:40.000"))), (1, 1));
        drop(f);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn history_goes_on_from_the_last_session_read() {
        let logs = std::env::temp_dir().join(format!("exfilscout-history-{}", std::process::id()));
        let session = |name: &str| {
            fs::create_dir_all(logs.join(name)).unwrap();
            fs::write(logs.join(name).join("x application_000.log"), format!("2026-12-30 09:00:00.000|1|Info|application|Session mode: {name}\n")).unwrap();
            std::thread::sleep(std::time::Duration::from_millis(20));
        };
        let read = |since| {
            let mut seen = vec![];
            let done = import_history(&logs, since, true, |c, e| {
                assert!(c.known_only);
                seen.extend(e.iter().map(|e| format!("{:?}", e.event)));
                Ok((1, 0))
            });
            (done.unwrap(), seen.len())
        };
        session("log_a");
        session("log_b");
        let (all, seen) = read(None);
        assert_eq!((all.sessions, all.applied, seen), (2, 2, 2));
        session("log_c");
        let (new, seen) = read(all.newest);
        assert_eq!((new.sessions, seen), (2, 2), "the last one read may have gone on, older ones are done");
        assert!(new.newest > all.newest);
        fs::remove_dir_all(&logs).unwrap();
    }
}
