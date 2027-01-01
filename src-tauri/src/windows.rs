//! Overlay windows and global hotkeys. The overlays are ordinary always-on-top windows.
use crate::{err, scan, store::Store, with, Res};
use serde_json::{json, Value};
use std::{collections::HashMap, sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Mutex}, time::Duration};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

const OVERLAYS: [(&str, f64, f64); 2] = [("minimap", 420.0, 320.0), ("compass", 560.0, 84.0)];
/// Must match the main window in tauri.conf.json, as all windows share one browser process.
/// Keeps timers running at full speed while the game covers the app.
const BROWSER: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,CalculateNativeWinOcclusion --disable-background-timer-throttling --disable-renderer-backgrounding";
/// Moved out of sight instead of hidden: showing a hidden window would take focus from the game.
const AWAY: PhysicalPosition<i32> = PhysicalPosition::new(-32000, -32000);
static POPUP: AtomicU64 = AtomicU64::new(0);
/// Chosen by the user, and set while the overlays draw nothing outside raids. Either lets clicks through.
static LOCKED: AtomicBool = AtomicBool::new(false);
static RESTING: AtomicBool = AtomicBool::new(false);

fn remember(app: &AppHandle, w: &WebviewWindow) {
    if let (Ok(p), Ok(s), Ok(f)) = (w.outer_position(), w.inner_size(), w.scale_factor()) {
        let (p, s) = (p.to_logical::<f64>(f), s.to_logical::<f64>(f));
        let place = json!({ "x": p.x, "y": p.y, "w": s.width, "h": s.height });
        let _ = with(&app.state::<Mutex<Store>>(), |db| db.set_setting(&format!("window:{}", w.label()), &place));
    }
}

pub fn remember_all(app: &AppHandle) {
    OVERLAYS.iter().filter_map(|o| app.get_webview_window(o.0)).for_each(|w| remember(app, &w));
}

/// Lets clicks through or not, and keeps the overlay out of Alt+Tab. Both go together because
/// changing the first rewrites the window's style.
fn set_through(w: &WebviewWindow, through: bool) -> Res<()> {
    use ::windows::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_TOOLWINDOW};
    w.set_ignore_cursor_events(through).map_err(err)?;
    let it = w.clone();
    w.run_on_main_thread(move || {
        if let Ok(h) = it.hwnd() {
            unsafe {
                let style = GetWindowLongPtrW(h, GWL_EXSTYLE);
                SetWindowLongPtrW(h, GWL_EXSTYLE, (style | WS_EX_TOOLWINDOW.0 as isize) & !(WS_EX_APPWINDOW.0 as isize));
            }
        }
    })
    .map_err(err)
}

fn overlay<'a>(app: &'a AppHandle, label: &str) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(format!("index.html?view={label}").into()))
        .title(format!("ExfilScout {label}"))
        .additional_browser_args(BROWSER)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
}

/// True while the cursor is still about where the price was asked for.
fn pointing_at(x: i32, y: i32) -> bool {
    scan::cursor().is_ok_and(|p| (p.x - x).abs() <= 60 && (p.y - y).abs() <= 60)
}

/// Shows the price card next to a point on the screen until the cursor leaves it, for 7 seconds at most.
#[tauri::command]
pub async fn show_item(app: AppHandle, x: i32, y: i32) -> Res<()> {
    let w = match app.get_webview_window("item") {
        Some(w) => w,
        // Protected from capture, so the next check never reads the card itself.
        None => overlay(&app, "item").inner_size(340.0, 300.0).content_protected(true).build().map_err(err)?,
    };
    set_through(&w, true)?;
    // Reading takes a moment; by now the cursor may be somewhere else.
    // A new window always opens on the screen, so it has to be moved away as well.
    if !pointing_at(x, y) {
        return w.set_position(AWAY).map_err(err);
    }
    let size = w.outer_size().map_err(err)?;
    let (width, height) = (size.width as i32, size.height as i32);
    let mut at = PhysicalPosition::new(x + 20, y + 80);
    let mut up = false;
    if let Ok(Some(m)) = app.monitor_from_point(x.into(), y.into()) {
        let (left, top) = (m.position().x, m.position().y);
        up = at.y + height > top + m.size().height as i32;
        if up {
            at.y = (y - 110 - height).max(top);
        }
        at.x = at.x.min(left + m.size().width as i32 - width).max(left);
    }
    w.eval(format!("document.body.classList.toggle('up', {up})")).map_err(err)?;
    let mine = POPUP.fetch_add(1, Ordering::Relaxed) + 1;
    w.set_position(at).map_err(err)?;
    std::thread::spawn(move || {
        for _ in 0..70 {
            std::thread::sleep(Duration::from_millis(100));
            // A newer card has its own watcher.
            if POPUP.load(Ordering::Relaxed) != mine {
                return;
            }
            if !pointing_at(x, y) {
                break;
            }
        }
        let _ = w.set_position(AWAY);
    });
    Ok(())
}

/// What the stash overlay says it is doing, and a count of how often that changed.
static SAYS: Mutex<(&str, u64)> = Mutex::new(("off", 0));

/// Tells the stash overlay what is going on: "reading", "moving", "on", "none" or "off".
pub fn say(app: &AppHandle, what: &'static str) -> u64 {
    let look = {
        let mut says = SAYS.lock().unwrap_or_else(|e| e.into_inner());
        *says = (what, says.1 + 1);
        says.1
    };
    let _ = app.emit("marks", what);
    look
}

/// For an overlay that has just opened and missed the event.
#[tauri::command]
pub fn marks_state() -> &'static str {
    SAYS.lock().unwrap_or_else(|e| e.into_inner()).0
}

/// Lays the stash overlay over a screen before anything is read, so a key press shows at once.
pub fn begin_marks(app: &AppHandle, area: ::windows::Win32::Foundation::RECT) -> ::windows::core::Result<u64> {
    let look = say(app, "reading");
    let open = || -> Res<()> {
        let w = match app.get_webview_window("stash") {
            Some(w) => w,
            // Protected from capture, so a reading never sees the marks.
            None => overlay(app, "stash").content_protected(true).build().map_err(err)?,
        };
        set_through(&w, true)?;
        w.set_size(tauri::PhysicalSize::new((area.right - area.left) as u32, (area.bottom - area.top) as u32)).map_err(err)?;
        w.set_position(PhysicalPosition::new(area.left, area.top)).map_err(err)
    };
    open().map_err(|e| ::windows::core::Error::new(::windows::Win32::Foundation::E_FAIL, e))?;
    Ok(look)
}

/// Shows the marks worked out from a reading, unless the picture has moved since.
#[tauri::command]
pub fn show_marks(app: AppHandle, run: u64, look: u64, any: bool) {
    if !scan::marks_on(run) || SAYS.lock().unwrap_or_else(|e| e.into_inner()).1 != look {
        return;
    }
    say(&app, if any { "on" } else { "none" });
}

/// Says that the marks are off, then takes the overlay away.
pub fn end_marks(app: &AppHandle) {
    let look = say(app, "off");
    std::thread::sleep(Duration::from_millis(1500));
    if SAYS.lock().unwrap_or_else(|e| e.into_inner()).1 == look {
        if let Some(w) = app.get_webview_window("stash") {
            let _ = w.set_position(AWAY);
        }
    }
}

/// Where an overlay opens: x, y, width and height. Without a place of its own it keeps clear of the top left corner, where the game shows health.
fn spot(label: &str, (w, h): (f64, f64), saved: &Value, scale: f64, screen: f64) -> [f64; 4] {
    let n = |k: &str| saved.get(k).and_then(Value::as_f64);
    // Up to 0.10.0 every overlay opened at 40, 40, so that is not a place someone chose.
    let own = n("x").zip(n("y")).filter(|p| (p.0 - 40.0).abs() > 1.0 || (p.1 - 40.0).abs() > 1.0);
    let (w, h) = if label == "compass" { (w * scale, h * scale) } else { (n("w").unwrap_or(w).max(120.0), n("h").unwrap_or(h).max(120.0)) };
    let (x, y) = own.unwrap_or(if label == "compass" { ((screen - w) / 2.0, 8.0) } else { (screen - w - 24.0, 24.0) });
    [x, y, w, h]
}

/// Opens or closes an overlay; returns whether it is open now. Async, as building a window in a sync command deadlocks on Windows.
#[tauri::command]
pub async fn toggle_window(app: AppHandle, kind: String) -> Res<bool> {
    let (label, w, h) = OVERLAYS.into_iter().find(|o| o.0 == kind).ok_or("Unknown window")?;
    if let Some(open) = app.get_webview_window(label) {
        remember(&app, &open);
        open.close().map_err(err)?;
        return Ok(false);
    }
    let set = with(&app.state::<Mutex<Store>>(), |s| s.settings())?;
    let saved = set.get(&format!("window:{label}")).cloned().unwrap_or_default();
    let scale = set.get("overlay").and_then(|o| o.get("scale")).and_then(Value::as_f64).unwrap_or(1.0);
    let screen = app.primary_monitor().ok().flatten().map_or(1920.0, |m| m.size().width as f64 / m.scale_factor());
    let [x, y, w, h] = spot(label, (w, h), &saved, scale, screen);
    let made = overlay(&app, label)
        .inner_size(w, h)
        .position(x, y)
        .build()
        .map_err(err)?;
    set_through(&made, LOCKED.load(Ordering::Relaxed))?;
    Ok(true)
}

/// Locked or resting overlays let every click through to the game.
#[tauri::command]
pub fn lock_windows(app: AppHandle, locked: Option<bool>, resting: Option<bool>) -> Res<()> {
    for (state, new) in [(&LOCKED, locked), (&RESTING, resting)] {
        if let Some(new) = new {
            state.store(new, Ordering::Relaxed);
        }
    }
    let locked = LOCKED.load(Ordering::Relaxed) || RESTING.load(Ordering::Relaxed);
    for w in OVERLAYS.iter().filter_map(|o| app.get_webview_window(o.0)) {
        set_through(&w, locked)?;
    }
    Ok(())
}

/// Replaces all hotkeys; returns the ones Windows refused, usually because another app holds them.
#[tauri::command]
pub fn set_hotkeys(app: AppHandle, keys: HashMap<String, String>) -> Res<Vec<String>> {
    let shortcuts = app.global_shortcut();
    shortcuts.unregister_all().map_err(err)?;
    let mut refused = vec![];
    for (action, key) in keys.into_iter().filter(|k| !k.1.trim().is_empty()) {
        let name = action.clone();
        let done = shortcuts.on_shortcut(key.as_str(), move |app, _, e| {
            if e.state() != ShortcutState::Pressed {
                return;
            }
            if name == "price" || name == "stash" {
                let (app, stash) = (app.clone(), name == "stash");
                std::thread::spawn(move || if stash { scan::toggle_marks(&app) } else { scan::check(&app, false) });
            } else {
                let _ = app.emit("hotkey", &name);
            }
        });
        if done.is_err() {
            refused.push(action);
        }
    }
    Ok(refused)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlays_open_clear_of_the_health_corner() {
        let old = json!({ "x": 40.0, "y": 40.0, "w": 261.6, "h": 300.0 });
        assert_eq!(spot("minimap", (420.0, 320.0), &Value::Null, 1.0, 2048.0), [1604.0, 24.0, 420.0, 320.0]);
        assert_eq!(spot("compass", (560.0, 84.0), &old, 1.0, 2048.0), [744.0, 8.0, 560.0, 84.0]);
        assert_eq!(spot("minimap", (420.0, 320.0), &json!({ "x": -900.0, "y": 40.0, "w": 500.0, "h": 50.0 }), 1.0, 2048.0), [-900.0, 40.0, 500.0, 120.0], "a chosen place stays");
    }

    #[test]
    fn zoom_keys_are_valid() {
        for key in ["Ctrl+Alt+Equal", "Ctrl+Alt+Minus"] {
            assert!(key.parse::<tauri_plugin_global_shortcut::Shortcut>().is_ok(), "{key}");
        }
    }
}
