mod data;
pub mod logs;
mod net;
mod scan;
pub mod shots;
mod store;
mod watch;
mod windows;

use serde_json::{json, Value};
use std::{path::PathBuf, sync::{Arc, Mutex}, time::Duration};
use store::{Export, Progress, Store, MODES};
use tauri::{ipc::Response, AppHandle, Emitter, Manager, State};
use tauri_plugin_updater::UpdaterExt;

type Db<'a> = State<'a, Mutex<Store>>;
type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn with<T>(db: &Mutex<Store>, f: impl FnOnce(&mut Store) -> rusqlite::Result<T>) -> Res<T> {
    f(&mut db.lock().unwrap_or_else(|p| p.into_inner())).map_err(err)
}

/// The folder set by the user, else the detected one.
fn folder(app: &AppHandle, key: &str) -> Option<PathBuf> {
    let set = with(&app.state::<Mutex<Store>>(), |s| s.settings()).ok()?.get(key).and_then(Value::as_str).filter(|s| !s.is_empty()).map(PathBuf::from);
    set.or_else(|| match key {
        "logsPath" => watch::detect_logs(),
        _ => Some(app.path().document_dir().ok()?.join("Escape from Tarkov").join("Screenshots")),
    })
}

/// Where the daily copies are, and what to tell the player about the progress file.
struct Copies {
    dir: PathBuf,
    notice: Mutex<Option<String>>,
}

#[tauri::command]
fn bootstrap(app: AppHandle, db: Db, copies: State<Copies>) -> Res<Value> {
    let (profiles, settings) = with(&db, |s| Ok((s.profiles()?, s.settings()?)))?;
    let state = |key| folder(&app, key).map(|p| json!({ "path": p, "exists": p.is_dir() }));
    Ok(json!({ "profiles": profiles, "settings": settings, "logs": state("logsPath"), "shots": state("shotsPath"), "copies": copies.dir, "notice": copies.notice.lock().unwrap().take() }))
}

#[tauri::command]
fn progress(db: Db, profile: i64) -> Res<Progress> {
    with(&db, |s| s.progress(profile))
}

#[tauri::command]
fn set_quest(db: Db, profile: i64, id: String, state: Option<String>) -> Res<()> {
    if state.as_deref().is_some_and(|s| !["active", "failed", "complete", "locked"].contains(&s)) {
        return Err("Unknown task state".into());
    }
    with(&db, |s| s.set_quest(profile, &id, state.as_deref())).map(drop)
}

#[tauri::command]
fn set_doc(db: Db, profile: i64, key: String, value: Value) -> Res<()> {
    with(&db, |s| s.set_doc(profile, &key, &value)).map(drop)
}

#[tauri::command]
fn set_setting(db: Db, key: String, value: Value) -> Res<()> {
    with(&db, |s| s.set_setting(&key, &value)).map(drop)
}

#[tauri::command]
fn hide_raid(db: Db, profile: i64, raid: String, hidden: bool) -> Res<()> {
    with(&db, |s| s.hide_raid(profile, &raid, hidden)).map(drop)
}

#[tauri::command]
fn create_profile(db: Db, name: String, mode: String) -> Res<i64> {
    if name.trim().is_empty() || !MODES.contains(&mode.as_str()) {
        return Err("Enter a profile name and mode".into());
    }
    with(&db, |s| s.create_profile(name.trim(), &mode))
}

#[tauri::command]
fn rename_profile(db: Db, id: i64, name: String) -> Res<()> {
    with(&db, |s| s.rename_profile(id, name.trim())).map(drop)
}

#[tauri::command]
fn delete_profile(db: Db, id: i64) -> Res<bool> {
    with(&db, |s| s.delete_profile(id)).map(|n| n > 0)
}

#[tauri::command]
fn export_profile(db: Db, id: i64, path: PathBuf) -> Res<()> {
    let (profile, progress) = with(&db, |s| Ok((s.profiles()?.into_iter().find(|p| p.id == id), s.progress(id)?)))?;
    let p = profile.ok_or("No such profile")?;
    let out = Export { format: "exfilscout-1".into(), name: p.name, mode: p.mode, progress };
    std::fs::write(path, serde_json::to_vec_pretty(&out).map_err(err)?).map_err(err)
}

#[tauri::command]
fn import_profile(db: Db, path: PathBuf) -> Res<i64> {
    let bytes = std::fs::read(&path).map_err(err)?;
    let not_ours = |e: String| format!("This is not an ExfilScout profile backup: {e}");
    // A daily copy holds every profile, a saved backup only one.
    let all: Vec<Export> = if bytes.starts_with(b"SQLite format 3\0") { Store::read_copy(&path).map_err(|e| not_ours(err(e)))? } else { vec![serde_json::from_slice(&bytes).map_err(|e| not_ours(err(e)))?] };
    if all.is_empty() || all.iter().any(|e| e.format != "exfilscout-1" || !MODES.contains(&e.mode.as_str())) {
        return Err("Unsupported backup format".into());
    }
    with(&db, |s| all.iter().map(|e| s.import(e)).collect::<rusqlite::Result<Vec<_>>>()).map(|ids| ids[0])
}

/// Moves files to the Recycle Bin. Windows asks first if they would be deleted for good instead.
fn recycle(files: &[PathBuf]) -> Res<()> {
    use ::windows::{core::PCWSTR, Win32::UI::Shell::{SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW}};
    use std::os::windows::ffi::OsStrExt;
    if files.is_empty() {
        return Ok(());
    }
    // Every path ends with a zero, and the list with one more.
    let list: Vec<u16> = files.iter().flat_map(|f| f.as_os_str().encode_wide().chain([0])).chain([0]).collect();
    let flags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING).0 as u16;
    let mut job = SHFILEOPSTRUCTW { wFunc: FO_DELETE, pFrom: PCWSTR(list.as_ptr()), fFlags: flags, ..Default::default() };
    match unsafe { SHFileOperationW(&mut job) } {
        0 if !job.fAnyOperationsAborted.as_bool() => Ok(()),
        code => Err(format!("The screenshots could not be moved to the Recycle Bin ({code})")),
    }
}

/// Clears away the position screenshots of every raid but the running one. Returns how many.
#[tauri::command(async)]
fn clean_shots(app: AppHandle) -> Res<usize> {
    let dir = folder(&app, "shotsPath").ok_or("Screenshot folder not found")?;
    let raid = app.state::<Mutex<watch::Now>>().lock().unwrap().raid.clone();
    let files = watch::placed_shots(&dir, None, raid.as_deref());
    recycle(&files).map(|_| files.len())
}

#[tauri::command(async)]
fn import_logs(app: AppHandle, db: Db) -> Res<Value> {
    let dir = folder(&app, "logsPath").filter(|p| p.is_dir()).ok_or("Game log folder not found. Choose it in Settings.")?;
    let done = watch::import_history(&dir, None, false, |c, entries| with(&db, |s| s.apply(c, entries)))?;
    Ok(json!({ "sessions": done.sessions, "applied": done.applied, "skipped": done.skipped }))
}

#[tauri::command(async)]
fn load_data(app: AppHandle, mode: String, name: String, force: bool) -> Res<Response> {
    let cache = app.path().app_cache_dir().map_err(err)?;
    data::load(&cache, &mode, &name, force).map(Response::new)
}

#[tauri::command(async)]
fn tile(app: AppHandle, url: String) -> Res<Response> {
    data::tile(&app.path().app_cache_dir().map_err(err)?, &url).map(Response::new)
}

/// Opens a web page in the default browser. Only the sites the game data links to.
#[tauri::command]
fn open_url(url: String) -> Res<()> {
    let allowed = ["https://github.com/s-malinowski/ExfilScout/", "https://escapefromtarkov.fandom.com/", "https://tarkov.dev/", "https://github.com/the-hideout/"];
    if !allowed.iter().any(|a| url.starts_with(a)) {
        return Err("Address not allowed".into());
    }
    std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", &url]).spawn().map(drop).map_err(err)
}

type Live<'a> = State<'a, Arc<net::Live>>;

/// The main window describes the current map once; overlays and phones only draw it.
#[tauri::command]
fn publish(app: AppHandle, live: Live, snap: Value) -> Res<()> {
    *live.snapshot.lock().unwrap_or_else(|p| p.into_inner()) = Some(snap.clone());
    app.emit("snapshot", snap).map_err(err)
}

#[tauri::command]
fn snapshot(live: Live) -> Option<Value> {
    live.snapshot.lock().unwrap_or_else(|p| p.into_inner()).clone()
}

fn assets(app: &AppHandle) -> net::Asset {
    let files = app.asset_resolver();
    Box::new(move |name| files.get(name.into()).map(|a| (a.bytes, a.mime_type)))
}

#[tauri::command(async)]
fn share(app: AppHandle, live: Live) -> Res<String> {
    net::start(&live, net::PORT, assets(&app))
}

/// Opens the squad this app hosts, or keeps it open, and returns the code for the others.
#[tauri::command(async)]
fn squad_host(app: AppHandle, live: Live, key: String) -> Res<String> {
    net::host(&live, net::PORT, assets(&app), &key)
}

#[tauri::command]
fn squad_leave(live: Live) {
    live.leave();
}

/// Without a code this app is the host, so no request leaves the computer.
#[tauri::command(async)]
fn squad_sync(live: Live, code: Option<String>, me: Value) -> Res<Vec<Value>> {
    match code {
        Some(code) => net::sync(&code, &me),
        None => live.join(me),
    }
}

#[tauri::command]
fn now(state: tauri::State<Mutex<watch::Now>>) -> watch::Now {
    state.lock().unwrap().clone()
}

#[tauri::command]
fn set_hover(on: bool) {
    scan::HOVER.store(on, std::sync::atomic::Ordering::Relaxed);
}

/// The language item names are read in. False when Windows cannot read it and the usual one is used instead.
#[tauri::command]
fn set_names(lang: String) -> bool {
    scan::set_language(&lang)
}

/// Saves the progress picture where the user chose. Only PNG data is accepted.
#[tauri::command]
fn save_png(path: PathBuf, bytes: Vec<u8>) -> Res<()> {
    if !bytes.starts_with(b"\x89PNG") || path.extension().is_none_or(|e| !e.eq_ignore_ascii_case("png")) {
        return Err("Not a PNG picture".into());
    }
    std::fs::write(path, bytes).map_err(err)
}

/// Shows a Windows notification. Windows drops it for a copy that was never installed.
/// With `away`, only while the player looks at something other than the game.
#[tauri::command]
fn notify(app: AppHandle, title: String, body: String, away: Option<bool>) -> Res<()> {
    if away == Some(true) && scan::game_in_front() {
        return Ok(());
    }
    use ::windows::{core::{h, HSTRING}, UI::Notifications::{ToastNotification, ToastNotificationManager, ToastTemplateType}};
    let show = || -> ::windows::core::Result<()> {
        let xml = ToastNotificationManager::GetTemplateContent(ToastTemplateType::ToastText02)?;
        let lines = xml.GetElementsByTagName(h!("text"))?;
        for (i, text) in [title, body].into_iter().enumerate() {
            lines.Item(i as u32)?.AppendChild(&xml.CreateTextNode(&HSTRING::from(text))?)?;
        }
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(&app.config().identifier))?.Show(&ToastNotification::CreateToastNotification(&xml)?)
    };
    show().map_err(err)
}

/// A version downloaded in the background, installed when the app closes.
type Ready = Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>;

/// The published version newer than this one. Its signature is checked before it is installed.
async fn newer(app: &AppHandle) -> Res<Option<tauri_plugin_updater::Update>> {
    let handle = app.clone();
    #[allow(unused_mut)]
    let mut from = app.updater_builder().on_before_exit(move || windows::remember_all(&handle));
    // Debug builds never replace the installed app; tests name a server of their own.
    #[cfg(debug_assertions)]
    {
        let Ok(url) = std::env::var("EXFILSCOUT_UPDATE_URL") else { return Ok(None) };
        from = from.endpoints(vec![url.parse().map_err(err)?]).map_err(err)?;
    }
    from.build().map_err(err)?.check().await.map_err(err)
}

fn playing() -> bool {
    use ::windows::{core::{w, PCWSTR}, Win32::UI::WindowsAndMessaging::FindWindowW};
    unsafe { FindWindowW(PCWSTR::null(), w!("EscapeFromTarkov")) }.is_ok()
}

#[tauri::command]
async fn check_update(app: AppHandle) -> Res<Option<Value>> {
    Ok(newer(&app).await?.map(|u| json!({ "version": u.version, "playing": playing() })))
}

/// Downloads the new version, for `install_on_close`.
#[tauri::command]
async fn prepare_update(app: AppHandle) -> Res<()> {
    let Some(update) = newer(&app).await? else { return Ok(()) };
    if app.state::<Ready>().lock().unwrap().as_ref().is_some_and(|r| r.0.version == update.version) {
        return Ok(());
    }
    let bytes = update.download(|_, _| {}, || {}).await.map_err(err)?;
    *app.state::<Ready>().lock().unwrap() = Some((update, bytes));
    Ok(())
}

/// Ends the app when it works. A failure is left for the next start, which downloads again.
fn install_on_close(app: &AppHandle) {
    let wanted = with(&app.state::<Mutex<Store>>(), |s| s.settings()).is_ok_and(|s| s.get("autoUpdate") != Some(&Value::Bool(false)));
    if !wanted || playing() {
        return;
    }
    let ready = app.state::<Ready>().lock().unwrap().take();
    if let Some((update, bytes)) = ready {
        let _ = update.restart_after_install(false).install(bytes);
    }
}

/// Starts the installer, which closes this app and opens the new version.
#[tauri::command]
async fn install_update(app: AppHandle) -> Res<()> {
    let ready = app.state::<Ready>().lock().unwrap().take();
    let (update, bytes) = match ready {
        Some(r) => r,
        None => {
            let update = newer(&app).await?.ok_or("This is already the newest version")?;
            let bytes = update.download(|_, _| {}, || {}).await.map_err(err)?;
            (update, bytes)
        }
    };
    update.install(bytes).map_err(err)
}

/// Clears away the position screenshots of the raid that just ended, if the player asked for it in Settings.
fn tidy(app: &AppHandle, from: Option<String>, to: Option<String>) {
    let wanted = with(&app.state::<Mutex<Store>>(), |s| s.settings()).is_ok_and(|s| s.get("cleanShots") == Some(&Value::Bool(true)));
    let Some(dir) = folder(app, "shotsPath").filter(|_| wanted) else { return };
    let app = app.clone();
    std::thread::spawn(move || {
        if let Err(e) = recycle(&watch::placed_shots(&dir, from.as_deref(), to.as_deref())) {
            let _ = app.emit("problem", e);
        }
    });
}

/// Reads what the game logged while the app was closed. Goes on from the newest session of the last start,
/// as the game may have kept writing to it.
fn catch_up(app: &AppHandle, logs: &std::path::Path) -> Res<()> {
    let db = app.state::<Mutex<Store>>();
    let since = with(&db, |s| s.settings())?.get("logsRead").and_then(Value::as_u64);
    let done = watch::import_history(logs, since, true, |c, entries| with(&db, |s| s.apply(c, entries)))?;
    if let Some(newest) = done.newest {
        with(&db, |s| s.set_setting("logsRead", &newest.into()))?;
    }
    app.emit("game", ()).map_err(err)
}

fn follow(app: AppHandle) {
    let mut w = watch::Watcher::default();
    let mut played = None;
    let mut now = watch::Now::default();
    let mut caught_up = false;
    // ponytail: polling twice a second; switch to change notifications if it ever shows up in a profile
    for tick in 0u64.. {
        if tick % 4 == 0 {
            if let Some(dir) = folder(&app, "logsPath") {
                let (entries, context) = w.poll_logs(&dir);
                let before = now.raid.clone();
                now.apply(&entries);
                if before.is_some() && before != now.raid {
                    tidy(&app, before, now.raid.clone());
                }
                if !entries.is_empty() {
                    let done = with(&app.state::<Mutex<Store>>(), |s| {
                        s.apply(context, &entries)?;
                        s.select_played(context, &mut played)
                    });
                    let _ = match done {
                        Ok(_) => app.emit("game", &entries),
                        Err(e) => app.emit("problem", e),
                    };
                }
                // After the first look at the running session, so the character played now has its profile.
                if !caught_up && dir.is_dir() {
                    caught_up = true;
                    let app = app.clone();
                    std::thread::spawn(move || {
                        if let Err(e) = catch_up(&app, &dir) {
                            let _ = app.emit("problem", e);
                        }
                    });
                }
            }
        }
        if let Some(name) = folder(&app, "shotsPath").and_then(|d| w.poll_shots(&d, now.raid.as_deref())) {
            now.screenshot(&name);
        }
        let shared = app.state::<Mutex<watch::Now>>();
        let mut shared = shared.lock().unwrap();
        if *shared != now {
            *shared = now.clone();
            let _ = app.emit("now", &now);
        }
        drop(shared);
        std::thread::sleep(Duration::from_millis(500));
    }
}

/// True when ExfilScout already runs; its window is brought to the front. A second copy would lose
/// every hotkey to the first one.
fn already_running(id: &str) -> bool {
    use ::windows::{core::{w, HSTRING}, Win32::{Foundation::{GetLastError, ERROR_ALREADY_EXISTS}, System::Threading::CreateMutexW, UI::WindowsAndMessaging::{FindWindowW, SetForegroundWindow, ShowWindow, SW_RESTORE}}};
    unsafe {
        // Never closed: Windows frees it when the app ends.
        let made = CreateMutexW(None, false, &HSTRING::from(id));
        if made.is_err() || GetLastError() != ERROR_ALREADY_EXISTS {
            return false;
        }
        if let Ok(window) = FindWindowW(w!("Tauri Window"), w!("ExfilScout")) {
            let _ = ShowWindow(window, SW_RESTORE);
            let _ = SetForegroundWindow(window);
        }
    }
    true
}

pub fn run() {
    let testing = cfg!(debug_assertions) && std::env::var_os("EXFILSCOUT_TEST_DIR").is_some();
    let context = tauri::generate_context!();
    if !testing && already_running(&context.config().identifier) {
        return;
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_data_dir()?;
            // Debug builds can be pointed elsewhere, so tests never touch real progress.
            #[cfg(debug_assertions)]
            let dir = std::env::var_os("EXFILSCOUT_TEST_DIR").map(PathBuf::from).unwrap_or(dir);
            std::fs::create_dir_all(&dir)?;
            let copies = dir.join("backups");
            let (store, notice) = Store::open(&dir.join("exfilscout.db"), &copies)?;
            // ponytail: once per start is enough, as hardly anyone leaves the app open for days
            let notice = notice.or(store.save_copy(&copies).err().map(|e| format!("Today's copy of your progress could not be saved: {e}")));
            app.manage(Copies { dir: copies, notice: Mutex::new(notice) });
            app.manage(Mutex::new(store));
            app.manage(Arc::new(net::Live::default()));
            app.manage(Mutex::new(watch::Now::default()));
            app.manage(Ready::default());
            let handle = app.handle().clone();
            std::thread::spawn(move || follow(handle));
            let handle = app.handle().clone();
            std::thread::spawn(move || scan::run(handle));
            Ok(())
        })
        .on_window_event(|w, e| {
            // Overlays must not keep the app alive once the main window is gone.
            if w.label() == "main" && matches!(e, tauri::WindowEvent::CloseRequested { .. }) {
                windows::remember_all(w.app_handle());
                install_on_close(w.app_handle());
                w.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            bootstrap, now, progress, set_quest, set_doc, set_setting, hide_raid, create_profile, rename_profile, delete_profile,
            export_profile, import_profile, import_logs, clean_shots, load_data, tile, open_url, publish, snapshot, share, squad_host, squad_leave, squad_sync, set_hover, set_names, save_png, notify, check_update, prepare_update, install_update,
            windows::toggle_window, windows::show_item, windows::show_marks, windows::marks_state, windows::lock_windows, windows::set_hotkeys
        ])
        .run(context)
        .expect("ExfilScout could not start");
}

#[cfg(test)]
mod tests {
    /// Leaves one tiny file in the Recycle Bin, so it only runs when asked for: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn recycles_files() {
        let file = std::env::temp_dir().join("exfilscout recycle test ż.png");
        std::fs::write(&file, "x").unwrap();
        super::recycle(&[file.clone()]).unwrap();
        assert!(!file.exists());
        super::recycle(&[]).unwrap();
    }
}
