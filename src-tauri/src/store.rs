//! Local progress: profiles, quest states, raids and settings in one SQLite file.
use crate::logs::{Entry, Event, QuestState};
use rusqlite::{params, Connection, OptionalExtension, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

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
    raid: Option<String>,
}

pub struct Store(Connection);

impl Store {
    pub fn open(path: &std::path::Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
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
        if store.profiles()?.is_empty() {
            store.create_profile("PvP", "regular")?;
        }
        Ok(store)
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
            .prepare("SELECT raid_id,location,online,at,ended_at,hidden FROM raid WHERE profile_id=? ORDER BY at DESC")?
            .query_map([id], |r| {
                Ok(Raid { raid_id: r.get(0)?, location: r.get(1)?, online: r.get(2)?, at: r.get(3)?, ended_at: r.get(4)?, hidden: r.get(5)? })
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
            tx.execute("INSERT INTO raid VALUES(?,?,?,?,?,?,?)", params![id, r.raid_id, r.location, r.online, r.at, r.ended_at, r.hidden])?;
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
                        *c = Context { mode: mode.map(Into::into), ..Default::default() };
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
                Event::RaidCreated { location, raid_id, online } if !raid_id.is_empty() => {
                    if let Some(p) = self.profile_for(c)? {
                        self.0.execute("INSERT OR IGNORE INTO raid(profile_id,raid_id,location,online,at) VALUES(?,?,?,?,?)", params![p, raid_id, location, online, e.at])?;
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
        log.push(at("11:01:00", Event::RaidCreated { location: "Woods".into(), raid_id: "R1".into(), online: true }));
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
        log.push(at("10:10:00", Event::RaidCreated { location: "Woods".into(), raid_id: "R1".into(), online: true }));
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
