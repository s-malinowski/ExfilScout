//! Reads the item name under the cursor, using a small picture of the screen and the text
//! recognition built into Windows. It never opens or touches the game process.
use std::{sync::{atomic::{AtomicBool, AtomicU64, Ordering}, Mutex}, time::Duration};
use tauri::{AppHandle, Emitter};
use windows::{
    core::{Result, HSTRING},
    Globalization::Language,
    Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap},
    Media::Ocr::{OcrEngine, OcrWord},
    Storage::Streams::DataWriter,
    Win32::{
        Foundation::{POINT, RECT},
        Graphics::Gdi::*,
        UI::WindowsAndMessaging::{GetCursorPos, GetForegroundWindow, GetWindowTextW},
    },
};

/// Area read around the cursor, in inventory cells. Wide to both sides, as the game moves
/// the name label left near the screen edge; tall, as an item's short name is at its top.
const SIDE: f32 = 9.0;
const UP: f32 = 5.3;
const DOWN: f32 = 1.7;
/// Text is recognised best at about twice the size it has on a 1440p screen.
const CELL: f32 = 168.0;

/// Side of an inventory cell in pixels. The game scales it with the screen height.
pub fn cell(height: i32) -> f32 {
    height as f32 * 63.0 / 1080.0
}

/// Also check without a key press, once the cursor rests on something in the game.
pub static HOVER: AtomicBool = AtomicBool::new(false);
/// The language of the item names, such as "de". Empty reads with the languages of Windows.
static LANGUAGE: Mutex<String> = Mutex::new(String::new());
static BUSY: AtomicBool = AtomicBool::new(false);

#[derive(Clone, serde::Serialize)]
struct Scan {
    lines: Vec<Vec<Word>>,
    x: i32,
    y: i32,
    hover: bool,
}

/// A recognised word. Its place is counted in cells from the cursor.
#[derive(Clone, Debug, serde::Serialize)]
struct Word {
    t: String,
    x: f32,
    y: f32,
    w: f32,
    h: f32,
}

/// Names are read best by an engine that knows their letters. False when Windows has none for `lang`.
pub fn set_language(lang: &str) -> bool {
    *LANGUAGE.lock().unwrap_or_else(|p| p.into_inner()) = lang.into();
    Language::CreateLanguage(&HSTRING::from(lang)).and_then(|l| OcrEngine::IsLanguageSupported(&l)).unwrap_or(false)
}

fn engine() -> Result<OcrEngine> {
    let lang = HSTRING::from(LANGUAGE.lock().unwrap_or_else(|p| p.into_inner()).as_str());
    let own = if lang.is_empty() { None } else { Language::CreateLanguage(&lang).and_then(|l| OcrEngine::TryCreateFromLanguage(&l)).ok() };
    own.map_or_else(OcrEngine::TryCreateFromUserProfileLanguages, Ok)
}

pub fn check(app: &AppHandle, hover: bool) {
    if BUSY.swap(true, Ordering::AcqRel) {
        return;
    }
    let _ = match read_cursor() {
        Ok((lines, p)) => app.emit("scan", Scan { lines, x: p.x, y: p.y, hover }),
        Err(e) if !hover => app.emit("problem", format!("Price check failed: {e}")),
        Err(_) => Ok(()),
    };
    BUSY.store(false, Ordering::Release);
}

pub fn cursor() -> Result<POINT> {
    let mut p = POINT::default();
    unsafe { GetCursorPos(&mut p)? };
    Ok(p)
}

/// Only the window title is read, so other programs are never photographed on hover.
pub fn game_in_front() -> bool {
    let mut title = [0u16; 64];
    let n = unsafe { GetWindowTextW(GetForegroundWindow(), &mut title) };
    String::from_utf16_lossy(&title[..n.max(0) as usize]) == "EscapeFromTarkov"
}

pub fn run(app: AppHandle) {
    let (mut rest, mut still) = (POINT::default(), 0);
    loop {
        if !HOVER.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(500));
            continue;
        }
        std::thread::sleep(Duration::from_millis(100));
        let Ok(p) = cursor() else { continue };
        if (p.x - rest.x).abs() > 6 || (p.y - rest.y).abs() > 6 {
            (rest, still) = (p, 0);
            continue;
        }
        still += 1;
        // The second look is for the game's own name label, which can appear with a delay.
        if (still == 4 || still == 10) && game_in_front() {
            check(&app, true);
        }
    }
}

/// The screen the cursor is on.
fn monitor(p: POINT) -> Result<RECT> {
    let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe { GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST), &mut monitor).ok()? };
    Ok(monitor.rcMonitor)
}

fn on_screen<T>(f: impl FnOnce(HDC) -> Result<T>) -> Result<T> {
    unsafe {
        let screen = GetDC(None);
        let done = f(screen);
        ReleaseDC(None, screen);
        done
    }
}

fn read_cursor() -> Result<(Vec<Vec<Word>>, POINT)> {
    let p = cursor()?;
    let area = monitor(p)?;
    Ok((on_screen(|s| read(s, p, area))?, p))
}

/// Counts up whenever the stash marks are turned on or off, which ends the watcher before it. Odd means on.
static MARKS: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, serde::Serialize)]
struct Sweep {
    lines: Vec<Vec<Word>>,
    /// Found-in-raid ticks: the right edge and the bottom of the cell each one is in.
    ticks: Vec<(f32, f32)>,
    run: u64,
    /// The look at the screen this belongs to. It is out of date once the picture has moved.
    look: u64,
}

/// Turns the marks on the stash on or off.
pub fn toggle_marks(app: &AppHandle) {
    let run = MARKS.fetch_add(1, Ordering::AcqRel) + 1;
    if run % 2 == 0 {
        return crate::windows::end_marks(app);
    }
    if let Err(e) = follow_marks(app, run) {
        let _ = app.emit("problem", format!("Reading the stash failed: {e}"));
    }
    stop_marks(app, run);
}

pub fn marks_on(run: u64) -> bool {
    MARKS.load(Ordering::Acquire) == run
}

pub fn stop_marks(app: &AppHandle, run: u64) {
    if MARKS.compare_exchange(run, run + 1, Ordering::AcqRel, Ordering::Acquire).is_ok() {
        crate::windows::end_marks(app);
    }
}

/// Reads the whole screen, and again each time the picture has changed and come to rest, as after
/// scrolling. Ends when another window comes to the front. No mouse or key is listened to.
fn follow_marks(app: &AppHandle, run: u64) -> Result<()> {
    let area = monitor(cursor()?)?;
    let (w, h) = (area.right - area.left, area.bottom - area.top);
    let front = unsafe { GetForegroundWindow() };
    let mut shown = crate::windows::begin_marks(app, area)?;
    // The marks are protected from capture, so they never count as a change.
    let look = || on_screen(|s| capture(s, (area.left, area.top, w, h), SMALL));
    let on = || marks_on(run) && unsafe { GetForegroundWindow() } == front;
    while on() {
        let seen = look()?;
        let (lines, ticks) = on_screen(|s| read_all(s, area, h))?;
        if !on() {
            break;
        }
        let _ = app.emit("stash", Sweep { lines, ticks, run, look: shown });
        while on() && !changed(&seen, &look()?) {
            std::thread::sleep(Duration::from_millis(150));
        }
        if !on() {
            break;
        }
        shown = crate::windows::say(app, "moving");
        let mut last = look()?;
        while on() {
            std::thread::sleep(Duration::from_millis(200));
            let next = look()?;
            if !changed(&last, &next) {
                break;
            }
            last = next;
        }
        if on() {
            shown = crate::windows::say(app, "reading");
        }
    }
    Ok(())
}

const SMALL: (i32, i32) = (96, 54);
/// Whether more than a few cells look different, as after scrolling even a small window. A lit cell or a name label is not a change.
fn changed(a: &[u8], b: &[u8]) -> bool {
    let far = |(a, b): (&[u8], &[u8])| a.iter().zip(b).take(3).any(|(a, b)| a.abs_diff(*b) > 24);
    a.chunks_exact(4).zip(b.chunks_exact(4)).filter(|p| far(*p)).count() * 40 > a.len() / 4
}

/// Reads the part of `area` around `p`.
fn read(source: HDC, p: POINT, area: RECT) -> Result<Vec<Vec<Word>>> {
    let cell = cell(area.bottom - area.top);
    let near = |v: f32| (v * cell) as i32;
    let (left, top) = ((p.x - near(SIDE)).max(area.left), (p.y - near(UP)).max(area.top));
    let (right, bottom) = ((p.x + near(SIDE)).min(area.right), (p.y + near(DOWN)).min(area.bottom));
    read_area(source, RECT { left, top, right, bottom }, p, cell, CELL / cell, (100, 155))
}

/// Reads the short names on a whole screen. They are tiny in full HD, which reads best at three
/// times the size and with more contrast; measured on pictures of the game.
fn read_all(source: HDC, area: RECT, height: i32) -> Result<(Vec<Vec<Word>>, Vec<(f32, f32)>)> {
    let cell = cell(height);
    let (zoom, contrast) = if cell < 75.0 { (3.0, (60, 130)) } else { (CELL / cell, (100, 155)) };
    let (w, h) = (area.right - area.left, area.bottom - area.top);
    let picture = capture(source, (area.left, area.top, w, h), (w, h))?;
    let lines = read_area(source, area, POINT { x: area.left, y: area.top }, cell, zoom, contrast)?;
    let ticks = ticks(&picture, w as usize, &lines, cell);
    Ok((lines, ticks))
}

/// The found-in-raid tick as the game draws it at 1440p: brightness in 14 rows of 16 pixels.
const TICK: [[u8; 16]; 14] = [
    [30, 30, 27, 40, 55, 78, 97, 93, 86, 67, 40, 34, 31, 37, 45, 35],
    [28, 31, 48, 76, 105, 122, 125, 128, 123, 114, 90, 59, 52, 76, 90, 64],
    [30, 46, 97, 140, 135, 107, 83, 81, 97, 127, 146, 120, 104, 146, 154, 92],
    [41, 82, 158, 107, 64, 39, 35, 34, 37, 46, 96, 138, 162, 168, 121, 63],
    [65, 114, 138, 72, 51, 44, 28, 31, 30, 40, 107, 149, 164, 139, 70, 39],
    [88, 131, 97, 79, 84, 87, 49, 34, 45, 79, 133, 159, 153, 124, 53, 27],
    [97, 132, 69, 104, 142, 152, 90, 63, 82, 145, 159, 150, 139, 136, 53, 29],
    [98, 133, 68, 68, 111, 159, 158, 144, 147, 162, 108, 98, 114, 146, 55, 29],
    [91, 135, 96, 56, 63, 103, 157, 161, 148, 113, 60, 92, 130, 127, 52, 27],
    [71, 123, 138, 65, 44, 56, 103, 127, 108, 65, 59, 106, 140, 92, 39, 30],
    [47, 93, 162, 106, 64, 41, 47, 63, 61, 47, 96, 136, 129, 53, 33, 28],
    [31, 51, 116, 148, 139, 109, 83, 83, 100, 129, 156, 127, 75, 31, 29, 28],
    [28, 32, 54, 90, 122, 136, 132, 135, 134, 132, 109, 65, 39, 29, 27, 30],
    [29, 29, 27, 47, 69, 92, 105, 102, 96, 80, 51, 37, 28, 28, 30, 27],
];
/// Its place in a cell, from the left and from the bottom. It moves up to make room for a number.
const TICK_X: f32 = 65.0 / 84.0;
const TICK_UP: [f32; 2] = [0.24, 0.43];
/// Ticks score from 0.54, even on a white item, and anything else up to 0.47; measured on pictures of the game.
const TICK_LIKE: f32 = 0.51;

/// Looks for the found-in-raid tick in the column under every word that could be a name.
fn ticks(picture: &[u8], w: usize, lines: &[Vec<Word>], cell: f32) -> Vec<(f32, f32)> {
    let h = picture.len() / 4 / w;
    let zoom = cell / 84.0;
    let mean = TICK.iter().flatten().map(|v| *v as f32).sum::<f32>() / 224.0;
    let size = TICK.iter().flatten().map(|v| (*v as f32 - mean).powi(2)).sum::<f32>().sqrt();
    let light = |x: usize, y: usize| {
        let p = &picture[(y * w + x) * 4..][..3];
        p[0] as f32 * 0.114 + p[1] as f32 * 0.587 + p[2] as f32 * 0.299
    };
    let like = |left: f32, top: f32| {
        if left < 0.0 || top < 0.0 || left + 15.0 * zoom + 1.0 >= w as f32 || top + 13.0 * zoom + 1.0 >= h as f32 {
            return 0.0;
        }
        let (mut sum, mut square, mut both) = (0.0, 0.0, 0.0);
        for (row, line) in TICK.iter().enumerate() {
            for (col, want) in line.iter().enumerate() {
                let (x, y) = (left + col as f32 * zoom, top + row as f32 * zoom);
                let (cx, cy, fx, fy) = (x as usize, y as usize, x.fract(), y.fract());
                let v = (light(cx, cy) * (1.0 - fx) + light(cx + 1, cy) * fx) * (1.0 - fy) + (light(cx, cy + 1) * (1.0 - fx) + light(cx + 1, cy + 1) * fx) * fy;
                sum += v;
                square += v * v;
                both += v * (*want as f32 - mean);
            }
        }
        let spread = (square - sum * sum / 224.0).max(0.0).sqrt();
        // An almost even picture has no shape to compare.
        if spread < 60.0 { 0.0 } else { both / spread / size }
    };
    let mut seen = std::collections::HashSet::new();
    let mut found = vec![];
    for word in lines.iter().flatten() {
        let (right, top) = (word.x + word.w + 0.03, word.y - 0.04);
        // Both readings of a name end at the same place.
        if !seen.insert(((right * 20.0).round() as i32, (top * 20.0).round() as i32)) {
            continue;
        }
        for n in 1..=5 {
            let bottom = top + n as f32;
            let near = |up: f32| (-2..=2).any(|dy| (-4..=2).any(|dx| like((right - 1.0 + TICK_X) * cell + dx as f32, (bottom - up) * cell + dy as f32) > TICK_LIKE));
            if TICK_UP.into_iter().any(near) {
                found.push((right, bottom));
            }
        }
    }
    found
}

/// Reads all of `area`. Words are placed in cells from `p`. `contrast`: the light that turns white
/// in the second pass, and how much more turns black.
fn read_area(source: HDC, area: RECT, p: POINT, cell: f32, zoom: f32, contrast: (u8, u32)) -> Result<Vec<Vec<Word>>> {
    let (left, top, w, h) = (area.left, area.top, area.right - area.left, area.bottom - area.top);
    let (zw, zh) = ((w as f32 * zoom) as i32, (h as f32 * zoom) as i32);
    // Windows enlarges in steps, which small letters do not survive at three times the size.
    let mut pixels = if zoom == 3.0 { triple(&capture(source, (left, top, w, h), (w, h))?, w as usize) } else { capture(source, (left, top, w, h), (zw, zh))? };
    let mut lines = recognise(&pixels, zw, zh)?;
    // Read again as dark text on white: the game lights up the cell under the cursor, which hides
    // its pale name from the first pass.
    for p in pixels.chunks_exact_mut(4) {
        let light = p[0].max(p[1]).max(p[2]);
        p[..3].fill(255 - (light.saturating_sub(contrast.0) as u32 * 255 / contrast.1).min(255) as u8);
    }
    lines.extend(recognise(&pixels, zw, zh)?);
    for word in lines.iter_mut().flatten() {
        let size = zoom * cell;
        word.x = word.x / size + (left - p.x) as f32 / cell;
        word.y = word.y / size + (top - p.y) as f32 / cell;
        word.w /= size;
        word.h /= size;
    }
    Ok(lines)
}

/// Pixels of a rectangle as BGRA, scaled to `zw` by `zh`.
fn capture(source: HDC, (x, y, w, h): (i32, i32, i32, i32), (zw, zh): (i32, i32)) -> Result<Vec<u8>> {
    let mut pixels = vec![0u8; (zw * zh * 4) as usize];
    unsafe {
        let memory = CreateCompatibleDC(Some(source));
        let bitmap = CreateCompatibleBitmap(source, zw, zh);
        let old = SelectObject(memory, bitmap.into());
        SetStretchBltMode(memory, HALFTONE);
        let drawn = StretchBlt(memory, 0, 0, zw, zh, Some(source), x, y, w, h, SRCCOPY).ok();
        let mut info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: zw, biHeight: -zh, biPlanes: 1, biBitCount: 32, ..Default::default() },
            ..Default::default()
        };
        SelectObject(memory, old);
        let rows = GetDIBits(memory, bitmap, 0, zh as u32, Some(pixels.as_mut_ptr().cast()), &mut info, DIB_RGB_COLORS);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(memory);
        drawn?;
        if rows == 0 {
            return Err(windows::core::Error::from_thread());
        }
    }
    Ok(pixels)
}

/// A BGRA picture at three times the size, with smooth (cubic) edges.
fn triple(from: &[u8], w: usize) -> Vec<u8> {
    // Weights of four neighbours for the new pixel left of, on and right of an old one, in 1/54.
    const K: [[i32; 4]; 3] = [[-2, 18, 42, -4], [0, 54, 0, 0], [-4, 42, 18, -2]];
    let h = from.len() / 4 / w;
    let mut wide = vec![0u8; w * 3 * h * 4];
    for (row, out) in from.chunks_exact(w * 4).zip(wide.chunks_exact_mut(w * 12)) {
        for (x, to) in out.chunks_exact_mut(4).enumerate() {
            let (at, k) = (x / 3, &K[x % 3]);
            let first = if x % 3 == 0 { 2 } else { 1 };
            let near = [0, 1, 2, 3].map(|n| (at + n).saturating_sub(first).min(w - 1) * 4);
            for c in 0..3 {
                to[c] = ((0..4).map(|n| k[n] * row[near[n] + c] as i32).sum::<i32>() / 54).clamp(0, 255) as u8;
            }
        }
    }
    let line = w * 12;
    let mut tall = vec![0u8; line * h * 3];
    for (y, out) in tall.chunks_exact_mut(line).enumerate() {
        let (at, k) = (y / 3, &K[y % 3]);
        let first = if y % 3 == 0 { 2 } else { 1 };
        let near = [0, 1, 2, 3].map(|n| &wide[(at + n).saturating_sub(first).min(h - 1) * line..][..line]);
        for (x, to) in out.iter_mut().enumerate() {
            *to = ((0..4).map(|n| k[n] * near[n][x] as i32).sum::<i32>() / 54).clamp(0, 255) as u8;
        }
    }
    tall
}

fn recognise(pixels: &[u8], w: i32, h: i32) -> Result<Vec<Vec<Word>>> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(pixels)?;
    let image = SoftwareBitmap::CreateCopyFromBuffer(&writer.DetachBuffer()?, BitmapPixelFormat::Bgra8, w, h)?;
    let result = engine()?.RecognizeAsync(&image)?.join()?;
    let word = |w: OcrWord| w.BoundingRect().and_then(|b| Ok(Word { t: w.Text()?.to_string(), x: b.X, y: b.Y, w: b.Width, h: b.Height }));
    result.Lines()?.into_iter().map(|l| l.Words()?.into_iter().map(word).collect()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows::{core::w, Win32::Foundation::COLORREF};

    /// Draws a name the way a tooltip would, then reads it back.
    #[test]
    fn reads_drawn_text() {
        let (w, h) = (900, 120);
        let mut pixels = vec![0u8; (w * h * 4) as usize];
        unsafe {
            let dc = CreateCompatibleDC(None);
            let info = BITMAPINFO { bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: w, biHeight: -h, biPlanes: 1, biBitCount: 32, ..Default::default() }, ..Default::default() };
            let mut bits = std::ptr::null_mut();
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).unwrap();
            SelectObject(dc, bitmap.into());
            let font = CreateFontW(40, 0, 0, 0, 400, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, 0, w!("Segoe UI"));
            SelectObject(dc, font.into());
            SetTextColor(dc, COLORREF(0x00d8e0e0));
            SetBkColor(dc, COLORREF(0x00101010));
            let mut text: Vec<u16> = "Graphics card".encode_utf16().collect();
            DrawTextW(dc, &mut text, &mut RECT { left: 30, top: 30, right: w, bottom: h }, DT_LEFT);
            let _ = GdiFlush();
            let size = pixels.len();
            pixels.copy_from_slice(std::slice::from_raw_parts(bits.cast::<u8>(), size));
        }
        // A language Windows cannot read falls back to the usual one.
        for (lang, known) in [("", None), ("en", None), ("xx", Some(false))] {
            let found = set_language(lang);
            assert!(known.is_none_or(|k| k == found), "{lang}");
            let lines = recognise(&pixels, w, h).unwrap();
            let first: Vec<_> = lines[0].iter().map(|w| w.t.to_lowercase()).collect();
            assert_eq!(first, ["graphics", "card"], "{lang}");
        }
    }

    #[test]
    fn captures_the_requested_size() {
        unsafe {
            let screen = GetDC(None);
            assert_eq!(capture(screen, (0, 0, 40, 20), (80, 40)).unwrap().len(), 80 * 40 * 4);
            ReleaseDC(None, screen);
        }
    }

    #[test]
    fn enlarging_keeps_the_picture() {
        let small: Vec<u8> = [10, 10, 200, 200].iter().flat_map(|v| [*v, *v, *v, 0]).cycle().take(4 * 4 * 3).collect();
        let big = triple(&small, 4);
        assert_eq!(big.len(), small.len() * 9);
        // The middle of every enlarged pixel is the old one, and the edge between them is a slope.
        assert_eq!([1, 4, 7, 10].map(|x| big[(4 * 12 + x) * 4]), [10, 10, 200, 200]);
        assert!(big[(4 * 12 + 5) * 4] < big[(4 * 12 + 6) * 4]);
    }

    #[test]
    fn finds_the_found_in_raid_tick() {
        // Two cells under two names: the first with a tick in its corner, the second with a plain box of that size.
        let (w, h) = (200, 100);
        let mut picture = vec![30u8; w * h * 4];
        for (row, line) in TICK.iter().enumerate() {
            for (col, v) in line.iter().enumerate() {
                for (x, v) in [(65 + col, *v), (149 + col, 150)] {
                    picture[((64 + row) * w + x) * 4..][..3].fill(v);
                }
            }
        }
        let name = |x: f32| Word { t: "Nuts".into(), x, y: 0.04, w: 0.37, h: 0.12 };
        let found = ticks(&picture, w, &[vec![name(0.6), name(1.6)]], 84.0);
        assert_eq!(found.len(), 1);
        assert!((found[0].0 - 1.0).abs() < 0.01 && (found[0].1 - 1.0).abs() < 0.01);
    }

    #[test]
    fn scrolling_is_a_change_and_one_lit_cell_is_not() {
        let still = vec![20u8; (SMALL.0 * SMALL.1 * 4) as usize];
        let lit = |n: usize| still.iter().enumerate().map(|(i, v)| if i / 4 < n { 90 } else { *v }).collect::<Vec<u8>>();
        assert!(!changed(&still, &lit(60)) && changed(&still, &lit(900)));
    }

    /// Reads whole pictures of the game. EXFILSCOUT_SCREENS lists `file.bmp,width,height,screen height`, split by `;`.
    #[test]
    #[ignore]
    fn reads_screens() {
        use windows::Win32::UI::WindowsAndMessaging::{LoadImageW, IMAGE_BITMAP, LR_CREATEDIBSECTION, LR_LOADFROMFILE};
        for shot in std::env::var("EXFILSCOUT_SCREENS").unwrap().split(';') {
            let f: Vec<&str> = shot.split(',').collect();
            let n = |i: usize| f[i].parse::<i32>().unwrap();
            unsafe {
                let dc = CreateCompatibleDC(None);
                let bitmap = LoadImageW(None, &windows::core::HSTRING::from(f[0]), IMAGE_BITMAP, 0, 0, LR_LOADFROMFILE | LR_CREATEDIBSECTION).unwrap();
                SelectObject(dc, HGDIOBJ(bitmap.0));
                let start = std::time::Instant::now();
                let (lines, ticks) = read_all(dc, RECT { left: 0, top: 0, right: n(1), bottom: n(2) }, n(3)).unwrap();
                std::fs::write(format!("{}.json", f[0]), serde_json::json!({ "ms": start.elapsed().as_millis() as u64, "lines": lines, "ticks": ticks }).to_string()).unwrap();
            }
        }
    }

    /// Reads pictures of the game. EXFILSCOUT_SHOTS lists `file.bmp,screen height,x,y,screen width`, split by `;`.
    #[test]
    #[ignore]
    fn reads_pictures() {
        use windows::Win32::UI::WindowsAndMessaging::{LoadImageW, IMAGE_BITMAP, LR_CREATEDIBSECTION, LR_LOADFROMFILE};
        for shot in std::env::var("EXFILSCOUT_SHOTS").unwrap().split(';') {
            let f: Vec<&str> = shot.split(',').collect();
            let n = |i: usize| f[i].parse::<i32>().unwrap();
            unsafe {
                let dc = CreateCompatibleDC(None);
                let bitmap = LoadImageW(None, &windows::core::HSTRING::from(f[0]), IMAGE_BITMAP, 0, 0, LR_LOADFROMFILE | LR_CREATEDIBSECTION).unwrap();
                SelectObject(dc, HGDIOBJ(bitmap.0));
                let start = std::time::Instant::now();
                let lines = read(dc, POINT { x: n(2), y: n(3) }, RECT { left: 0, top: 0, right: n(4), bottom: n(1) }).unwrap();
                println!("SHOT {}", serde_json::json!({ "shot": shot, "ms": start.elapsed().as_millis() as u64, "lines": lines }));
            }
        }
    }
}
