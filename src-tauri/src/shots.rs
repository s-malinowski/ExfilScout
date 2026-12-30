//! Player position from the file name the game gives each screenshot.
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Position {
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Heading in degrees, 0..360, clockwise from the +z axis.
    pub yaw: f64,
}

pub fn parse(name: &str) -> Option<Position> {
    let stem = name.strip_suffix(".png")?;
    let body = &stem[stem.find(']')? + 1..];
    let mut groups = body.trim_start_matches('_').split('_');
    let [x, y, z] = numbers::<3>(groups.next()?)?;
    let [qx, qy, qz, qw] = numbers::<4>(groups.next()?)?;
    let yaw = (2.0 * (qw * qy + qx * qz)).atan2(1.0 - 2.0 * (qx * qx + qy * qy));
    Some(Position { x, y, z, yaw: yaw.to_degrees().rem_euclid(360.0) })
}

fn numbers<const N: usize>(text: &str) -> Option<[f64; N]> {
    // The last group can carry a trailing " (0)" counter.
    let text = text.split(" (").next()?;
    let v: Vec<f64> = text.split(',').map(|p| p.trim().parse().ok()).collect::<Option<_>>()?;
    v.iter().all(|n| n.is_finite()).then_some(())?;
    v.try_into().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_position_and_heading() {
        let p = parse("2026-12-30[18-05]_-12.50, 1.25, 300.00_0.00000, 0.70711, 0.00000, 0.70711_12.34 (0).png").unwrap();
        assert_eq!((p.x, p.y, p.z), (-12.5, 1.25, 300.0));
        assert!((p.yaw - 90.0).abs() < 0.01);
        assert!(parse("2026-12-30[18-05]_1.00, 2.00, 3.00_0.0, 0.0, 0.0, 1.0 (0).png").is_some());
    }

    #[test]
    fn rejects_other_files() {
        for n in ["2026-12-30[18-05] (0).png", "holiday.png", "a]_1, 2_3.png", "2026-12-30[18-05]_1, 2, 3_0, 0, 0, 1.jpg"] {
            assert_eq!(parse(n), None, "{n}");
        }
    }
}
