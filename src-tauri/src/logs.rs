//! Incremental reader for the log text the game writes to disk. Read-only.
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QuestState {
    Started,
    Failed,
    Finished,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Event {
    Mode { mode: String },
    Profile { id: String },
    Scene { path: String },
    /// `scav` is None when the log does not tell.
    /// `raid_id` is given to each player on joining, so a squad in one raid has several. `session` is the same for all of them.
    RaidCreated { location: String, raid_id: String, session: String, online: bool, scav: Option<bool> },
    /// Everyone has loaded and the countdown begins, some ten seconds before the raid.
    RaidReady,
    RaidStarted,
    RaidCancelled,
    RaidOver,
    Quest { id: String, state: QuestState },
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Entry {
    /// Local time exactly as logged: `YYYY-MM-DD HH:MM:SS.mmm`.
    pub at: String,
    pub event: Event,
}

/// Feed it chunks in file order; partial lines and JSON blocks carry over.
#[derive(Default)]
pub struct Parser {
    partial: String,
    at: String,
    awaiting_chat: bool,
    json: Option<String>,
    /// The PMC chosen at login. The game logs it before every raid, in the same file.
    pmc: Option<String>,
}

impl Parser {
    pub fn feed(&mut self, chunk: &str) -> Vec<Entry> {
        self.partial.push_str(chunk);
        let Some(end) = self.partial.rfind('\n') else { return vec![] };
        let rest = self.partial.split_off(end + 1);
        let ready = std::mem::replace(&mut self.partial, rest);
        ready.lines().filter_map(|l| self.line(l.trim_end_matches('\r'))).collect()
    }

    fn line(&mut self, line: &str) -> Option<Entry> {
        let line = line.trim_start_matches('\u{feff}');
        if let Some((at, message)) = header(line) {
            // A new header ends any truncated JSON block before it.
            self.json = None;
            self.at = at.to_string();
            self.awaiting_chat = message.contains("Got notification | ChatMessageReceived");
            let mut event = message_event(message)?;
            match &mut event {
                Event::Profile { id } => self.pmc = Some(id.clone()),
                Event::RaidCreated { scav, .. } => *scav = self.pmc.as_deref().and_then(|pmc| plays_scav(pmc, after(message, "Profileid: ", |c| c == ',')?)),
                _ => {}
            }
            return Some(self.entry(event));
        }
        if self.awaiting_chat && self.json.is_none() && line.starts_with('{') {
            self.json = Some(String::new());
        }
        let buf = self.json.as_mut()?;
        buf.push_str(line);
        buf.push('\n');
        if !line.starts_with('}') && !(line.starts_with('{') && line.ends_with('}')) {
            return None;
        }
        self.awaiting_chat = false;
        let value: Value = serde_json::from_str(&self.json.take()?).ok()?;
        quest_event(&value).map(|event| self.entry(event))
    }

    fn entry(&self, event: Event) -> Entry {
        Entry { at: self.at.clone(), event }
    }
}

fn header(line: &str) -> Option<(&str, &str)> {
    let b = line.as_bytes();
    let shaped = b.len() > 23
        && b[..23].iter().enumerate().all(|(i, c)| match i {
            4 | 7 => *c == b'-',
            10 => *c == b' ',
            13 | 16 => *c == b':',
            19 => *c == b'.',
            _ => c.is_ascii_digit(),
        });
    if !shaped {
        return None;
    }
    Some((&line[..23], &line[line.find('|')? + 1..]))
}

fn after<'a>(text: &'a str, key: &str, stop: impl Fn(char) -> bool) -> Option<&'a str> {
    let tail = &text[text.find(key)? + key.len()..];
    let value = tail[..tail.find(stop).unwrap_or(tail.len())].trim();
    (!value.is_empty()).then_some(value)
}

/// A Scav has the id right after the one of its PMC. Held for all 453 raids in the logs this was checked on.
fn plays_scav(pmc: &str, raid: &str) -> Option<bool> {
    let number = |id| u128::from_str_radix(id, 16).ok();
    match number(raid)?.checked_sub(number(pmc)?)? {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    }
}

fn message_event(m: &str) -> Option<Event> {
    if let Some(mode) = after(m, "Session mode: ", |c| c == '|' || c.is_whitespace()) {
        return Some(Event::Mode { mode: mode.to_ascii_lowercase() });
    }
    if m.contains("Profile ProfileId:") || m.contains("PrepareSelectedProfileLocally ProfileId:") {
        let id = after(m, "ProfileId:", |c| !c.is_ascii_alphanumeric())?;
        return Some(Event::Profile { id: id.into() });
    }
    if let Some(path) = after(m, "scene preset path:", char::is_whitespace) {
        return Some(Event::Scene { path: path.into() });
    }
    if m.contains("TRACE-NetworkGameCreate profileStatus") {
        return Some(Event::RaidCreated {
            location: after(m, "Location: ", |c| c == ',')?.into(),
            raid_id: after(m, "shortId: ", |c| !c.is_ascii_alphanumeric()).unwrap_or("").into(),
            session: after(m, "Sid: ", |c| c == ',').unwrap_or("").into(),
            online: m.contains("RaidMode: Online"),
            scav: None,
        });
    }
    // The colon keeps out `GameSpawned`, which comes later.
    if m.contains("application|GameSpawn:") {
        return Some(Event::RaidReady);
    }
    if m.contains("application|GameStarted") {
        return Some(Event::RaidStarted);
    }
    if m.contains("Network game matching aborted") || m.contains("Network game matching cancelled") {
        return Some(Event::RaidCancelled);
    }
    m.contains("Got notification | UserMatchOver").then_some(Event::RaidOver)
}

fn quest_event(v: &Value) -> Option<Event> {
    let message = v.get("message")?;
    let state = match message.get("type")?.as_i64()? {
        10 => QuestState::Started,
        11 => QuestState::Failed,
        12 => QuestState::Finished,
        _ => return None,
    };
    let id = message.get("templateId")?.as_str()?.split(' ').next()?;
    let valid = id.len() == 24 && id.bytes().all(|b| b.is_ascii_hexdigit());
    valid.then(|| Event::Quest { id: id.into(), state })
}

#[cfg(test)]
mod tests {
    use super::*;

    const LOG: &str = "2026-12-30 18:00:00.000 +01:00|1.4.0.0|Info|application|Session mode: Pve\r\n\
2026-12-30 18:00:01.000 +01:00|1.4.0.0|Info|application|SelectProfile ProfileId:abc123 AccountId:42\r\n\
2026-12-30 18:01:00.000 +01:00|1.4.0.0|Debug|application|TRACE-NetworkGameCreate profileStatus: 'Location: Woods, Sid: fr-1_6b37_01.01.27_20-56-33, RaidMode: Online, shortId: AB12CD'\r\n\
2026-12-30 18:30:00.000 +01:00|1.4.0.0|Info|push-notifications|Got notification | ChatMessageReceived\r\n\
{\r\n  \"type\": \"new_message\",\r\n  \"message\": {\r\n    \"type\": 12,\r\n    \"templateId\": \"657315ddab5a49b71f098853 successMessageText\"\r\n  }\r\n}\r\n";

    #[test]
    fn same_events_for_any_chunking() {
        let whole = Parser::default().feed(LOG);
        assert_eq!(whole.len(), 4);
        assert_eq!(whole[0].event, Event::Mode { mode: "pve".into() });
        assert_eq!(whole[2].event, Event::RaidCreated { location: "Woods".into(), raid_id: "AB12CD".into(), session: "fr-1_6b37_01.01.27_20-56-33".into(), online: true, scav: None });
        assert_eq!(whole[3].at, "2026-12-30 18:30:00.000");
        assert_eq!(whole[3].event, Event::Quest { id: "657315ddab5a49b71f098853".into(), state: QuestState::Finished });
        let mut p = Parser::default();
        let split: Vec<_> = LOG.as_bytes().chunks(7).flat_map(|c| p.feed(std::str::from_utf8(c).unwrap())).collect();
        assert_eq!(split, whole);
    }

    #[test]
    fn a_scav_has_the_id_after_its_pmc() {
        let login = |id: &str| format!("2026-12-30 18:00:00.000|1.4|Info|application|SelectProfile ProfileId:{id} AccountId:42\n");
        let raid = |id: &str| format!("2026-12-30 18:01:00.000|1.4|Debug|application|TRACE-NetworkGameCreate profileStatus: '{id}Status: Busy, RaidMode: Online, Location: Woods, shortId: AB12CD'\n");
        let scav = |log: String| match Parser::default().feed(&log).pop().unwrap().event {
            Event::RaidCreated { scav, .. } => scav,
            e => panic!("{e:?}"),
        };
        let pmc = login("5f00000000000000000000ff");
        assert_eq!(scav(pmc.clone() + &raid("Profileid: 5f00000000000000000000ff, ")), Some(false));
        assert_eq!(scav(pmc.clone() + &raid("Profileid: 5f0000000000000000000100, ")), Some(true));
        assert_eq!(scav(pmc.clone() + &raid("Profileid: 5f00000000000000000000fe, ")), None, "someone else");
        assert_eq!(scav(pmc + &raid("")), None, "no id in the line");
        assert_eq!(scav(raid("Profileid: 5f0000000000000000000100, ")), None, "no login before");
    }

    #[test]
    fn player_chat_and_broken_json_are_ignored() {
        let mut p = Parser::default();
        let head = "2026-12-30 18:30:00.000|1.4|Info|n|Got notification | ChatMessageReceived\n";
        assert!(p.feed(&format!("{head}{{\n \"message\": {{\"type\": 1, \"text\": \"hi\"}}\n}}\n")).is_empty());
        assert!(p.feed(&format!("{head}{{\n \"message\": \n")).is_empty());
        assert_eq!(p.feed("2026-12-30 18:31:00.000|1.4|Info|application|GameStarted:1\n").len(), 1);
        let ready = p.feed("2026-12-30 18:32:00.000|1.4|Info|application|GameSpawn:1\n2026-12-30 18:32:10.000|1.4|Info|application|GameSpawned:2\n");
        assert_eq!(ready.iter().map(|e| &e.event).collect::<Vec<_>>(), [&Event::RaidReady]);
    }
}
