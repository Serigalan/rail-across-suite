// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The frames the model is built in: the project's plane for the IFC file, Web
//! Mercator for the map. A point of any track's plane is carried into either;
//! the frame says how many of its units a metre is there, so that a profile
//! laid across a track keeps its true size.

use rail_across_geom::coords::{plane_to_wgs84, transform_plane_point, wgs84_to_plane};

/// The radius Web Mercator is drawn on [m].
const EARTH: f64 = 6_378_137.0;

#[derive(Clone, Debug)]
pub enum Frame {
    /// The plane of `epsg`, in metres from `origin` (easting, northing, height).
    Plane { epsg: i64, origin: [f64; 3] },
    /// Web Mercator around (`lng`, `lat`), in metres as they are at that
    /// latitude — what the map's custom layer scales by once; heights in the
    /// same units, as MapLibre draws an altitude.
    Mercator { lng: f64, lat: f64, x0: f64, y0: f64, cos0: f64 },
}

fn mercator(lng: f64, lat: f64) -> (f64, f64) {
    (
        EARTH * lng.to_radians(),
        EARTH * (std::f64::consts::FRAC_PI_4 + lat.to_radians() / 2.0).tan().ln(),
    )
}

impl Frame {
    /// The map's frame around a point of plane `epsg`.
    pub fn mercator_at(e: f64, n: f64, epsg: i64) -> Option<Frame> {
        let (lng, lat) = plane_to_wgs84(e, n, epsg).ok()?;
        let (x0, y0) = mercator(lng, lat);
        Some(Frame::Mercator {
            lng,
            lat,
            x0,
            y0,
            cos0: lat.to_radians().cos(),
        })
    }

    /// A point of plane `epsg` at height `z` in the frame, and how many of
    /// the frame's units a metre is there.
    pub fn place(&self, e: f64, n: f64, z: f64, epsg: i64) -> Option<([f64; 3], f64)> {
        match self {
            Frame::Plane { epsg: to, origin } => {
                let (x, y) = if epsg == *to { (e, n) } else { transform_plane_point(e, n, epsg, *to).ok()? };
                Some(([x - origin[0], y - origin[1], z - origin[2]], 1.0))
            }
            Frame::Mercator { x0, y0, cos0, .. } => {
                let (lng, lat) = plane_to_wgs84(e, n, epsg).ok()?;
                let (x, y) = mercator(lng, lat);
                let k = cos0 / lat.to_radians().cos();
                Some(([(x - x0) * cos0, (y - y0) * cos0, z * k], k))
            }
        }
    }

    /// A height [m] as the frame states it, where a metre is `k` of its units.
    pub fn height(&self, z: f64, k: f64) -> f64 {
        match self {
            Frame::Plane { origin, .. } => z - origin[2],
            Frame::Mercator { .. } => z * k,
        }
    }

    /// The frame's plane, where it is one.
    pub fn epsg(&self) -> Option<i64> {
        match self {
            Frame::Plane { epsg, .. } => Some(*epsg),
            Frame::Mercator { .. } => None,
        }
    }
}

/// The plane most of `epsgs` are in (the first of the most), and a point in it
/// near the middle of `points` (each `(e, n, epsg)`), rounded to 100 m.
pub fn plane_origin(points: &[(f64, f64, i64)]) -> Option<(i64, [f64; 2])> {
    let mut counts: Vec<(i64, usize)> = Vec::new();
    for &(_, _, epsg) in points {
        match counts.iter_mut().find(|(c, _)| *c == epsg) {
            Some(c) => c.1 += 1,
            None => counts.push((epsg, 1)),
        }
    }
    let epsg = counts
        .iter()
        .fold(None::<(i64, usize)>, |best, &c| match best {
            Some(b) if b.1 >= c.1 => Some(b),
            _ => Some(c),
        })?
        .0;
    let mut sum = [0.0, 0.0];
    let mut n = 0.0;
    for &(e, nn, from) in points {
        let p = if from == epsg {
            Some((e, nn))
        } else {
            plane_to_wgs84(e, nn, from).ok().and_then(|(lng, lat)| wgs84_to_plane(lng, lat, epsg).ok())
        };
        if let Some((x, y)) = p {
            sum[0] += x;
            sum[1] += y;
            n += 1.0;
        }
    }
    if n == 0.0 {
        return None;
    }
    let round = |v: f64| (v / n / 100.0).round() * 100.0;
    Some((epsg, [round(sum[0]), round(sum[1])]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_metre_is_a_metre_in_the_plane_and_near_the_origin_on_the_map() {
        let plane = Frame::Plane {
            epsg: 25832,
            origin: [690_000.0, 5_710_000.0, 100.0],
        };
        let (p, k) = plane.place(690_010.0, 5_710_020.0, 101.5, 25832).unwrap();
        assert_eq!((p, k), ([10.0, 20.0, 1.5], 1.0));
        let map = Frame::mercator_at(690_000.0, 5_710_000.0, 25832).unwrap();
        let (a, _) = map.place(690_000.0, 5_710_000.0, 0.0, 25832).unwrap();
        let (b, k) = map.place(690_100.0, 5_710_000.0, 0.0, 25832).unwrap();
        assert!(a[0].abs() < 1e-6 && a[1].abs() < 1e-6);
        // 100 m of UTM east: about 100 m, turned by the convergence — Web Mercator's sphere is
        // 0.2 % smaller than the ellipsoid's radius across at 51°, as the map draws it too.
        let d = (b[0] - a[0]).hypot(b[1] - a[1]);
        assert!((d - 100.0 * 6_378_137.0 / 6_391_200.0).abs() < 0.05, "{d}");
        assert!(b[1].abs() > 1.0, "the grid's east is not the map's: {b:?}");
        assert!((k - 1.0).abs() < 1e-6);
    }
}
