//! Reads the item name under the cursor, using a small picture of the screen and the text
//! recognition built into Windows. It never opens or touches the game process.
use std::{sync::atomic::{AtomicBool, Ordering}, time::Duration};
use tauri::{AppHandle, Emitter};
use windows::{
    core::Result,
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
fn game_in_front() -> bool {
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

fn read_cursor() -> Result<(Vec<Vec<Word>>, POINT)> {
    let p = cursor()?;
    let mut monitor = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
    unsafe {
        GetMonitorInfoW(MonitorFromPoint(p, MONITOR_DEFAULTTONEAREST), &mut monitor).ok()?;
        let screen = GetDC(None);
        let words = read(screen, p, monitor.rcMonitor);
        ReleaseDC(None, screen);
        Ok((words?, p))
    }
}

/// Reads the part of `area` around `p`.
fn read(source: HDC, p: POINT, area: RECT) -> Result<Vec<Vec<Word>>> {
    let cell = cell(area.bottom - area.top);
    let near = |v: f32| (v * cell) as i32;
    let (left, top) = ((p.x - near(SIDE)).max(area.left), (p.y - near(UP)).max(area.top));
    let (w, h) = ((p.x + near(SIDE)).min(area.right) - left, (p.y + near(DOWN)).min(area.bottom) - top);
    let zoom = CELL / cell;
    let (zw, zh) = ((w as f32 * zoom) as i32, (h as f32 * zoom) as i32);
    let mut pixels = capture(source, (left, top, w, h), (zw, zh))?;
    let mut lines = recognise(&pixels, zw, zh)?;
    // Read again as dark text on white: the game lights up the cell under the cursor, which hides
    // its pale name from the first pass.
    for p in pixels.chunks_exact_mut(4) {
        let light = p[0].max(p[1]).max(p[2]);
        p[..3].fill(255 - (light.saturating_sub(100) as u32 * 255 / 155) as u8);
    }
    lines.extend(recognise(&pixels, zw, zh)?);
    for word in lines.iter_mut().flatten() {
        word.x = word.x / CELL + (left - p.x) as f32 / cell;
        word.y = word.y / CELL + (top - p.y) as f32 / cell;
        word.w /= CELL;
        word.h /= CELL;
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

fn recognise(pixels: &[u8], w: i32, h: i32) -> Result<Vec<Vec<Word>>> {
    let writer = DataWriter::new()?;
    writer.WriteBytes(pixels)?;
    let image = SoftwareBitmap::CreateCopyFromBuffer(&writer.DetachBuffer()?, BitmapPixelFormat::Bgra8, w, h)?;
    let result = OcrEngine::TryCreateFromUserProfileLanguages()?.RecognizeAsync(&image)?.join()?;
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
        let lines = recognise(&pixels, w, h).unwrap();
        let first: Vec<_> = lines[0].iter().map(|w| w.t.to_lowercase()).collect();
        assert_eq!(first, ["graphics", "card"]);
    }

    #[test]
    fn captures_the_requested_size() {
        unsafe {
            let screen = GetDC(None);
            assert_eq!(capture(screen, (0, 0, 40, 20), (80, 40)).unwrap().len(), 80 * 40 * 4);
            ReleaseDC(None, screen);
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
