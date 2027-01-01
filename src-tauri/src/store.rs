//! Local progress: profiles, quest states, raids and settings in one SQLite file.
use crate::logs::{Entry, Event, QuestState};
use rusqlite::{params, Connection, ErrorCode, OpenFlags, OptionalExtension, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::{collections::BTreeMap, fs, path::{Path, PathBuf}, time::SystemTime};

const NOW: &str = "strftime('%Y-%m-%d %H:%M:%f','now','localtime')";
pub const MODES: [&str; 3] = ["regular", "pve", "pvp-season"];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Profile {
    pub id: i64,
    pub name: String,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Quest {
    pub state: String,
    pub at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Raid {
    pub raid_id: String,
    pub location: String,
    pub online: bool,
    pub at: String,
    pub ended_at: Option<String>,
    pub hidden: bool,
    /// None for raids kept before the app told them apart, until the logs are imported again.
    pub scav: Option<bool>,
}

#[derive(Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Progress {
    pub quests: BTreeMap<String, Quest>,
    pub docs: Map<String, Value>,
    pub raids: Vec<Raid>,
}

#[derive(Serialize, Deserialize)]
pub struct Export {
    pub format: String,
    pub name: String,
    pub mode: String,
    pub progress: Progress,
}

/// Who the log lines being read belong to.
#[derive(Default, Clone, Debug)]
pub struct Context {
    pub mode: Option<String>,
    pub eft_id: Option<String>,
    /// Leave out characters without a profile instead of making one, so a deleted profile stays deleted.
    pub known_only: bool,
    raid: Option<String>,
}

pub struct Store(Connection);

/// The day in `exfilscout-2027-01-01.db`. Any other name is not a daily copy.
fn day_of(file: &Path) -> Option<String> {
    let day = file.file_name()?.to_str()?.strip_prefix("exfilscout-")?.strip_suffix(".db")?;
    let shaped = day.len() == 10 && day.bytes().enumerate().all(|(i, c)| if i == 4 || i == 7 { c == b'-' } else { c.is_ascii_digit() });
    shaped.then(|| day.into())
}

/// Daily copies, newest first.
fn saved_copies(dir: &Path) -> Vec<(String, PathBuf)> {
    let mut all: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| Some((day_of(&e.path())?, e.path()))).collect();
    all.sort();
    all.reverse();
    all
}

impl Store {
    /// Opens the progress file. A damaged one is set aside, never deleted, and the newest good copy takes its
    /// place; the text tells the player about it.
    pub fn open(file: &Path, copies: &Path) -> Result<(Self, Option<String>), String> {
        let text = |e: rusqlite::Error| e.to_string();
        if let Some(store) = Self::sound(file).map_err(text)? {
            return Ok((store, None));
        }
        let secs = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        // The side files belong to the damaged one and would spoil the copy.
        for end in ["", "-wal", "-shm"] {
            let from = PathBuf::from(format!("{}{end}", file.display()));
            if from.exists() {
                fs::rename(&from, file.with_file_name(format!("exfilscout-damaged-{secs}.db{end}"))).map_err(|e| e.to_string())?;
            }
        }
        for (day, copy) in saved_copies(copies) {
            fs::copy(&copy, file).map_err(|e| e.to_string())?;
            if let Ok(Some(store)) = Self::sound(file) {
                return Ok((store, Some(format!("Your progress file was damaged. The copy from {day} is back in place."))));
            }
            fs::remove_file(file).map_err(|e| e.to_string())?;
        }
        Ok((Self::init(Connection::open(file).map_err(text)?).map_err(text)?, Some("Your progress file was damaged and there was no copy. Import your logs again in Settings.".into())))
    }

    /// None when the file is damaged. Any other trouble, such as a locked file, is an error.
    fn sound(file: &Path) -> Result<Option<Self>> {
        let open = || {
            let db = Connection::open(file)?;
            let state: String = db.query_row("PRAGMA quick_check(1)", [], |r| r.get(0))?;
            if state == "ok" { Self::init(db).map(Some) } else { Ok(None) }
        };
        match open() {
            Err(e) if matches!(e.sqlite_error_code(), Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)) => Ok(None),
            other => other,
        }
    }

    /// Keeps one copy a day, of the last seven days the app was used.
    pub fn save_copy(&self, dir: &Path) -> Result<(), String> {
        let day: String = self.0.query_row("SELECT date('now','localtime')", [], |r| r.get(0)).map_err(|e| e.to_string())?;
        let file = dir.join(format!("exfilscout-{day}.db"));
        if file.exists() {
            return Ok(());
        }
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        // Renamed once it is whole, so a crash never leaves half a copy behind.
        let part = file.with_extension("tmp");
        let _ = fs::remove_file(&part);
        self.0.execute("VACUUM INTO ?", [part.to_string_lossy()]).map_err(|e| e.to_string())?;
        fs::rename(&part, &file).map_err(|e| e.to_string())?;
        for (_, old) in saved_copies(dir).into_iter().skip(7) {
            let _ = fs::remove_file(old);
        }
        Ok(())
    }

    /// Every profile in a daily copy, named after its day. The copy is only read.
    pub fn read_copy(file: &Path) -> Result<Vec<Export>> {
        let store = Store(Connection::open_with_flags(file, OpenFlags::SQLITE_OPEN_READ_ONLY)?);
        let day = day_of(file).map(|d| format!(" ({d})")).unwrap_or_default();
        store.profiles()?.into_iter().map(|p| Ok(Export { format: "exfilscout-1".into(), name: p.name + &day, mode: p.mode, progress: store.progress(p.id)? })).collect()
    }

    fn init(db: Connection) -> Result<Self> {
        db.execute_batch(
            "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
             CREATE TABLE IF NOT EXISTS profile(id INTEGER PRIMARY KEY, name TEXT NOT NULL, mode TEXT NOT NULL, eft_id TEXT UNIQUE);
             CREATE TABLE IF NOT EXISTS quest(profile_id INTEGER NOT NULL REFERENCES profile ON DELETE CASCADE, id TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(profile_id,id));
             CREATE TABLE IF NOT EXISTS doc(profile_id INTEGER NOT NULL REFERENCES profile ON DELETE CASCADE, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(profile_id,key));
             CREATE TABLE IF NOT EXISTS raid(profile_id INTEGER NOT NULL REFERENCES profile ON DELETE CASCADE, raid_id TEXT NOT NULL, location TEXT NOT NULL, online INTEGER NOT NULL, at TEXT NOT NULL, ended_at TEXT, hidden INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(profile_id,raid_id));
             CREATE TABLE IF NOT EXISTS setting(key TEXT PRIMARY KEY, value TEXT NOT NULL);",
        )?;
        let store = Store(db);
        if !store.knows_scavs()? {
            store.0.execute("ALTER TABLE raid ADD COLUMN scav INTEGER", [])?;
        }
        if store.profiles()?.is_empty() {
            store.create_profile("PvP", "regular")?;
            // Shows the first steps until the player is through with them.
            store.set_setting("setup", &false.into())?;
        }
        Ok(store)
    }

    /// Progress files and daily copies from older versions do not have the column.
    fn knows_scavs(&self) -> Result<bool> {
        self.0.query_row("SELECT count(*) FROM pragma_table_info('raid') WHERE name='scav'", [], |r| r.get(0))
    }

    pub fn profiles(&self) -> Result<Vec<Profile>> {
        self.0
            .prepare("SELECT id,name,mode FROM profile ORDER BY id")?
            .query_map([], |r| Ok(Profile { id: r.get(0)?, name: r.get(1)?, mode: r.get(2)? }))?
            .collect()
    }

    pub fn create_profile(&self, name: &str, mode: &str) -> Result<i64> {
        self.0.execute("INSERT INTO profile(name,mode) VALUES(?,?)", params![name, mode])?;
        Ok(self.0.last_insert_rowid())
    }

    pub fn rename_profile(&self, id: i64, name: &str) -> Result<usize> {
        self.0.execute("UPDATE profile SET name=? WHERE id=?", params![name, id])
    }

    pub fn delete_profile(&self, id: i64) -> Result<usize> {
        self.0.execute("DELETE FROM profile WHERE id=? AND (SELECT count(*) FROM profile)>1", [id])
    }

    pub fn settings(&self) -> Result<Map<String, Value>> {
        self.pairs("SELECT key,value FROM setting WHERE ?1=?1", 0)
    }

    pub fn set_setting(&self, key: &str, value: &Value) -> Result<usize> {
        self.0.execute("INSERT OR REPLACE INTO setting VALUES(?,?)", params![key, value.to_string()])
    }

    fn pairs(&self, sql: &str, id: i64) -> Result<Map<String, Value>> {
        self.0
            .prepare(sql)?
            .query_map([id], |r| Ok((r.get(0)?, serde_json::from_str(&r.get::<_, String>(1)?).unwrap_or(Value::Null))))?
            .collect()
    }

    pub fn progress(&self, id: i64) -> Result<Progress> {
        let quests = self
            .0
            .prepare("SELECT id,state,at FROM quest WHERE profile_id=?")?
            .query_map([id], |r| Ok((r.get(0)?, Quest { state: r.get(1)?, at: r.get(2)? })))?
            .collect::<Result<_>>()?;
        let raids = self
            .0
            .prepare(&format!("SELECT raid_id,location,online,at,ended_at,hidden,{} FROM raid WHERE profile_id=? ORDER BY at DESC", if self.knows_scavs()? { "scav" } else { "NULL" }))?
            .query_map([id], |r| {
                Ok(Raid { raid_id: r.get(0)?, location: r.get(1)?, online: r.get(2)?, at: r.get(3)?, ended_at: r.get(4)?, hidden: r.get(5)?, scav: r.get(6)? })
            })?
            .collect::<Result<_>>()?;
        Ok(Progress { quests, docs: self.pairs("SELECT key,value FROM doc WHERE profile_id=?", id)?, raids })
    }

    /// Manual change; `None` clears the state so it is derived from prerequisites again.
    pub fn set_quest(&self, profile: i64, id: &str, state: Option<&str>) -> Result<usize> {
        match state {
            Some(s) => self.0.execute(&format!("INSERT OR REPLACE INTO quest VALUES(?,?,?,{NOW})"), params![profile, id, s]),
            None => self.0.execute("DELETE FROM quest WHERE profile_id=? AND id=?", params![profile, id]),
        }
    }

    pub fn set_doc(&self, profile: i64, key: &str, value: &Value) -> Result<usize> {
        self.0.execute("INSERT OR REPLACE INTO doc VALUES(?,?,?)", params![profile, key, value.to_string()])
    }

    pub fn hide_raid(&self, profile: i64, raid: &str, hidden: bool) -> Result<usize> {
        self.0.execute("UPDATE raid SET hidden=? WHERE profile_id=? AND raid_id=?", params![hidden, profile, raid])
    }

    pub fn import(&mut self, e: &Export) -> Result<i64> {
        let tx = self.0.transaction()?;
        tx.execute("INSERT INTO profile(name,mode) VALUES(?,?)", params![e.name, e.mode])?;
        let id = tx.last_insert_rowid();
        for (q, v) in &e.progress.quests {
            tx.execute("INSERT INTO quest VALUES(?,?,?,?)", params![id, q, v.state, v.at])?;
        }
        for (k, v) in &e.progress.docs {
            tx.execute("INSERT INTO doc VALUES(?,?,?)", params![id, k, v.to_string()])?;
        }
        for r in &e.progress.raids {
            tx.execute("INSERT INTO raid(profile_id,raid_id,location,online,at,ended_at,hidden,scav) VALUES(?,?,?,?,?,?,?,?)", params![id, r.raid_id, r.location, r.online, r.at, r.ended_at, r.hidden, r.scav])?;
        }
        tx.commit()?;
        Ok(id)
    }

    /// The profile for a game account: linked already, else an unlinked one of the same mode, else new.
    fn profile_for(&self, c: &Context) -> Result<Option<i64>> {
        let (Some(mode), Some(eft)) = (&c.mode, &c.eft_id) else { return Ok(None) };
        let find = |sql: &str, arg: &str| self.0.query_row(sql, [arg], |r| r.get::<_, i64>(0)).optional();
        if let Some(id) = find("SELECT id FROM profile WHERE eft_id=?", eft)? {
            return Ok(Some(id));
        }
        if c.known_only {
            return Ok(None);
        }
        let id = match find("SELECT id FROM profile WHERE eft_id IS NULL AND mode=? ORDER BY id LIMIT 1", mode)? {
            Some(id) => id,
            None => {
                let n: i64 = self.0.query_row("SELECT count(*) FROM profile WHERE mode=?", [mode], |r| r.get(0))?;
                let label = match mode.as_str() { "pve" => "PvE", "pvp-season" => "Season", _ => "PvP" };
                self.create_profile(&if n == 0 { label.into() } else { format!("{label} {}", n + 1) }, mode)?
            }
        };
        self.0.execute("UPDATE profile SET eft_id=? WHERE id=?", params![eft, id])?;
        Ok(Some(id))
    }

    /// Selects the character being played. A manual choice stays until the player changes character.
    pub fn select_played(&self, c: &Context, last: &mut Option<i64>) -> Result<bool> {
        let played = self.profile_for(c)?;
        if played.is_none() || played == *last {
            return Ok(false);
        }
        *last = played;
        self.set_setting("profile", &played.into())?;
        Ok(true)
    }

    fn end_raid(&self, c: &mut Context, at: &str) -> Result<()> {
        if let (Some(raid), Some(p)) = (c.raid.take(), self.profile_for(c)?) {
            self.0.execute("UPDATE raid SET ended_at=? WHERE profile_id=? AND raid_id=? AND ended_at IS NULL", params![at, p, raid])?;
        }
        Ok(())
    }

    /// Applies log entries in order. Safe to repeat. Returns (applied, skipped) quest events.
    pub fn apply(&self, c: &mut Context, entries: &[Entry]) -> Result<(usize, usize)> {
        let (mut applied, mut skipped) = (0, 0);
        for e in entries {
            match &e.event {
                Event::Mode { mode } => {
                    let mode = known_mode(mode);
                    if c.mode.as_deref() != mode {
                        *c = Context { mode: mode.map(Into::into), known_only: c.known_only, ..Default::default() };
                    }
                }
                Event::Profile { id } => {
                    // The game reloads the profile on return to the menu. Most raids log no other end.
                    self.end_raid(c, &e.at)?;
                    c.eft_id = Some(id.clone());
                }
                Event::Quest { id, state } => match self.profile_for(c)? {
                    Some(p) => {
                        let state = match state { QuestState::Started => "active", QuestState::Failed => "failed", QuestState::Finished => "complete" };
                        applied += self.0.execute(
                            "INSERT INTO quest VALUES(?1,?2,?3,?4) ON CONFLICT DO UPDATE SET state=?3,at=?4 WHERE at<?4",
                            params![p, id, state, e.at],
                        )?;
                    }
                    None => skipped += 1,
                },
                Event::RaidCreated { location, raid_id, online, scav, .. } if !raid_id.is_empty() => {
                    if let Some(p) = self.profile_for(c)? {
                        self.0.execute(
                            "INSERT INTO raid(profile_id,raid_id,location,online,at,scav) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET scav=coalesce(excluded.scav,scav)",
                            params![p, raid_id, location, online, e.at, scav],
                        )?;
                        c.raid = Some(raid_id.clone());
                    }
                }
                Event::RaidOver => self.end_raid(c, &e.at)?,
                _ => {}
            }
        }
        Ok((applied, skipped))
    }
}

fn known_mode(raw: &str) -> Option<&'static str> {
    match raw {
        "regular" | "pvp" => Some("regular"),
        "pve" => Some("pve"),
        s if s == "szn" || s.contains("season") => Some("pvp-season"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_damaged_file_gives_way_to_the_newest_good_copy() {
        let dir = std::env::temp_dir().join(format!("exfilscout-copies-{}", std::process::id()));
        let (file, copies) = (dir.join("exfilscout.db"), dir.join("backups"));
        fs::create_dir_all(&dir).unwrap();
        let (s, notice) = Store::open(&file, &copies).unwrap();
        assert!(notice.is_none() && s.settings().unwrap()["setup"] == false, "a new player sees the first steps");
        s.set_doc(1, "level", &42.into()).unwrap();
        fs::create_dir_all(&copies).unwrap();
        for d in 1..=8 {
            fs::write(copies.join(format!("exfilscout-2020-01-0{d}.db")), "x").unwrap();
        }
        fs::write(copies.join("exfilscout-mine.db"), "kept").unwrap();
        s.save_copy(&copies).unwrap();
        s.save_copy(&copies).unwrap();
        assert_eq!(saved_copies(&copies).len(), 7);
        assert!(copies.join("exfilscout-mine.db").exists(), "only daily copies are cleared");
        drop(s);

        fs::write(copies.join("exfilscout-2999-01-01.db"), "a damaged copy is passed over").unwrap();
        fs::write(&file, "not a database, but long enough to be looked at").unwrap();
        let (s, notice) = Store::open(&file, &copies).unwrap();
        assert!(notice.unwrap().contains("is back in place"));
        assert_eq!(s.progress(1).unwrap().docs["level"], 42);
        drop(s);
        assert!(fs::read_dir(&dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("exfilscout-damaged-")));
        assert!(Store::open(&file, &copies).unwrap().1.is_none(), "said once");

        let good = saved_copies(&copies).remove(1).1;
        let all = Store::read_copy(&good).unwrap();
        assert!(all.len() == 1 && all[0].name.starts_with("PvP (20") && all[0].progress.docs["level"] == 42);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn older_files_learn_who_was_played_from_the_logs() {
        let dir = std::env::temp_dir().join(format!("exfilscout-scav-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("exfilscout-2026-12-31.db");
        let s = Store::init(Connection::open(&file).unwrap()).unwrap();
        let raid = |scav| at("10:10:00", Event::RaidCreated { location: "Woods".into(), raid_id: "R1".into(), session: String::new(), online: true, scav });
        let play = |s: &Store, scav| s.apply(&mut Context::default(), &[login("10:00:00", "regular", "a"), vec![raid(scav)]].concat()).unwrap();
        play(&s, None);
        s.hide_raid(1, "R1", true).unwrap();
        s.0.execute("ALTER TABLE raid DROP COLUMN scav", []).unwrap();
        drop(s);
        assert_eq!(Store::read_copy(&file).unwrap()[0].progress.raids[0].scav, None, "an old daily copy is only read");

        let s = Store::init(Connection::open(&file).unwrap()).unwrap();
        for (found, kept) in [(None, None), (Some(true), Some(true)), (None, Some(true))] {
            play(&s, found);
            let raid = s.progress(1).unwrap().raids.remove(0);
            assert_eq!((raid.scav, raid.hidden), (kept, true));
        }
        let old = r#"{"raid_id":"R","location":"Woods","online":true,"at":"","ended_at":null,"hidden":false}"#;
        assert_eq!(serde_json::from_str::<Raid>(old).unwrap().scav, None, "an export from an older version");
        drop(s);
        fs::remove_dir_all(&dir).unwrap();
    }

    fn at(t: &str, event: Event) -> Entry {
        Entry { at: format!("2026-12-30 {t}.000"), event }
    }

    fn login(t: &str, mode: &str, id: &str) -> Vec<Entry> {
        vec![at(t, Event::Mode { mode: mode.into() }), at(t, Event::Profile { id: id.into() })]
    }

    #[test]
    fn modes_stay_separate_and_replay_is_idempotent() {
        let s = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let quest = |t: &str, state| at(t, Event::Quest { id: "q".into(), state });
        let mut log = login("10:00:00", "regular", "a");
        log.push(quest("10:05:00", QuestState::Started));
        log.extend(login("11:00:00", "pve", "b"));
        log.push(at("11:01:00", Event::RaidCreated { location: "Woods".into(), raid_id: "R1".into(), session: String::new(), online: true, scav: Some(false) }));
        log.push(at("11:30:00", Event::RaidOver));
        log.push(quest("11:31:00", QuestState::Finished));
        assert_eq!(s.apply(&mut Context::default(), &log).unwrap(), (2, 0));
        assert_eq!(s.apply(&mut Context::default(), &log).unwrap(), (0, 0));
        let p = s.profiles().unwrap();
        assert_eq!(p.iter().map(|p| p.mode.as_str()).collect::<Vec<_>>(), ["regular", "pve"]);
        assert_eq!(s.progress(p[0].id).unwrap().quests["q"].state, "active");
        let pve = s.progress(p[1].id).unwrap();
        assert_eq!(pve.quests["q"].state, "complete");
        assert_eq!(pve.raids[0].ended_at.as_deref(), Some("2026-12-30 11:30:00.000"));
    }

    #[test]
    fn catching_up_makes_no_profiles() {
        let s = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let mut live = Context::default();
        s.apply(&mut live, &login("09:00:00", "regular", "a")).unwrap();
        s.select_played(&live, &mut None).unwrap();
        let mut log = vec![];
        for (mode, id) in [("regular", "a"), ("pve", "deleted")] {
            log.extend(login("10:00:00", mode, id));
            log.push(at("10:05:00", Event::Quest { id: "q".into(), state: QuestState::Started }));
        }
        assert_eq!(s.apply(&mut Context { known_only: true, ..Default::default() }, &log).unwrap(), (1, 1));
        assert_eq!(s.profiles().unwrap().len(), 1);
        // A state set by hand is newer than the log, so it stays.
        s.set_quest(1, "q", Some("complete")).unwrap();
        s.apply(&mut Context { known_only: true, ..Default::default() }, &log).unwrap();
        assert_eq!(s.progress(1).unwrap().quests["q"].state, "complete");
    }

    #[test]
    fn follows_the_played_character_but_keeps_a_manual_choice() {
        let s = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let (mut c, mut last) = (Context::default(), None);
        let mut play = |mode: &str, id: &str| {
            s.apply(&mut c, &login("10:00:00", mode, id)).unwrap();
            s.select_played(&c, &mut last).unwrap();
            s.settings().unwrap()["profile"].as_i64().unwrap()
        };
        let (pvp, season) = (play("regular", "a"), play("pvpseason", "b"));
        assert_ne!(pvp, season);
        assert_eq!(s.profiles().unwrap().iter().find(|p| p.id == season).unwrap().mode, "pvp-season");
        s.set_setting("profile", &pvp.into()).unwrap();
        assert_eq!(play("pvpseason", "b"), pvp, "same character again: the manual choice stays");
        assert_eq!(play("pve", "c"), 3, "new character: switch");
    }

    #[test]
    fn profile_reload_ends_a_raid() {
        let s = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let mut log = login("10:00:00", "regular", "a");
        log.push(at("10:10:00", Event::RaidCreated { location: "Woods".into(), raid_id: "R1".into(), session: String::new(), online: true, scav: Some(false) }));
        log.push(at("10:25:00", Event::Profile { id: "a".into() }));
        log.push(at("10:26:00", Event::RaidOver));
        s.apply(&mut Context::default(), &log).unwrap();
        assert_eq!(s.progress(1).unwrap().raids[0].ended_at.as_deref(), Some("2026-12-30 10:25:00.000"));
    }

    #[test]
    fn unknown_account_is_skipped_and_export_round_trips() {
        let mut s = Store::init(Connection::open_in_memory().unwrap()).unwrap();
        let q = at("10:00:00", Event::Quest { id: "q".into(), state: QuestState::Started });
        assert_eq!(s.apply(&mut Context::default(), &[q]).unwrap(), (0, 1));
        s.set_quest(1, "q", Some("complete")).unwrap();
        s.set_doc(1, "hideout", &serde_json::json!({ "x": 2 })).unwrap();
        let progress = s.progress(1).unwrap();
        let id = s.import(&Export { format: "exfilscout-1".into(), name: "Copy".into(), mode: "regular".into(), progress }).unwrap();
        assert_eq!(s.progress(id).unwrap(), s.progress(1).unwrap());
        s.delete_profile(id).unwrap();
        assert_eq!(s.delete_profile(1).unwrap(), 0, "the last profile stays");
    }
}
