// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! What the upload form shows of a delivery before it is sent: how fine it
//! is — the grid its coordinates are stored on, the spacing of its points,
//! the share of points on the same spot — and, for each resolution the
//! export file may be kept at, how many points and how many bytes that file
//! will about have, as LAZ and as Draco.
//!
//! All of it from the file's first `SAMPLE_POINTS` points, which lie together
//! (a mobile mapping run, a scan): the share kept is counted with the export's
//! own thinning (`export::kept_share`), the bytes per point come from
//! `BYTES_PER_POINT`, measured on real deliveries. On a mobile mapping run of
//! 3.2 million points the share came within 1 % of the file's; on one with many
//! points on the same spot the sample gave about 1.7 times too many — an
//! estimate errs to the large side there.

use std::collections::{HashMap, HashSet};

use serde_json::{Value, json};

use crate::Result;
use crate::export::kept_share;
use crate::import::{Header, read_first_points};
use crate::source::Source;

/// Points the estimate is drawn from.
pub const SAMPLE_POINTS: usize = 200_000;
/// The resolutions offered for the export file [m]; None: every point.
pub const EXPORT_VOXELS: [Option<f64>; 7] = [None, Some(0.001), Some(0.002), Some(0.005), Some(0.01), Some(0.02), Some(0.05)];

/// Bytes a point takes in the export file by its voxel [m]: (voxel, LAZ, Draco),
/// measured on a mobile mapping run (LAZ and E57 of the same 3.2 million points)
/// and on a dense run of 49 million (`5550R_00004000m`, `5550L_00000500_DB_Ref_4`,
/// without colour). The coarser the voxel, the further apart the points, the
/// more each costs. Between the rows it goes by the logarithm of the voxel.
const BYTES_PER_POINT: [(f64, f64, f64); 6] = [
    (0.001, 2.7, 2.3),
    (0.002, 2.8, 2.45),
    (0.005, 3.0, 2.75),
    (0.01, 3.4, 3.0),
    (0.02, 3.9, 3.4),
    (0.05, 4.9, 3.9),
];
/// What a point on a spot another took before costs, where every point is
/// kept [bytes]: (LAZ, Draco). Measured on the dense run, 94 % of whose points
/// lie on another's spot (90.7 MB as LAZ, 25.5 MB as Draco).
const DUPLICATE_BYTES: (f64, f64) = (1.7, 0.4);
/// What colour adds to a point [bytes] — not measured on a delivery with
/// colour: three channels of 16 bits LASzip packs to well under their 6 bytes.
const COLOR_BYTES: f64 = 0.6;

/// Bytes a point takes at `voxel` (None: every point, as at the finest row).
fn bytes_per_point(voxel: Option<f64>, draco: bool) -> f64 {
    let pick = |r: &(f64, f64, f64)| if draco { r.2 } else { r.1 };
    let Some(v) = voxel else { return pick(&BYTES_PER_POINT[0]) };
    let rows = &BYTES_PER_POINT;
    if v <= rows[0].0 {
        return pick(&rows[0]);
    }
    for w in rows.windows(2) {
        if v <= w[1].0 {
            let t = (v.ln() - w[0].0.ln()) / (w[1].0.ln() - w[0].0.ln());
            return pick(&w[0]) + t * (pick(&w[1]) - pick(&w[0]));
        }
    }
    pick(&rows[rows.len() - 1])
}

/// The median distance from a point to its nearest other spot, among the
/// spots of `points` (each spot once) [m]; None for fewer than two spots.
fn median_spacing(spots: &[[f64; 3]]) -> Option<f64> {
    if spots.len() < 2 {
        return None;
    }
    // A grid of cells of edge h: the nearest spot within h lies in the 27 cells
    // around. Where most have none that near, again with a coarser grid.
    let mut h = 0.002;
    loop {
        let cell = |p: &[f64; 3]| ((p[0] / h).floor() as i64, (p[1] / h).floor() as i64, (p[2] / h).floor() as i64);
        let mut grid: HashMap<(i64, i64, i64), Vec<usize>> = HashMap::new();
        for (i, p) in spots.iter().enumerate() {
            grid.entry(cell(p)).or_default().push(i);
        }
        let mut nearest: Vec<f64> = spots
            .iter()
            .enumerate()
            .map(|(i, p)| {
                let (cx, cy, cz) = cell(p);
                let mut best = f64::INFINITY;
                for dx in -1..=1 {
                    for dy in -1..=1 {
                        for dz in -1..=1 {
                            for &j in grid.get(&(cx + dx, cy + dy, cz + dz)).map_or(&[][..], Vec::as_slice) {
                                if j != i {
                                    let q = &spots[j];
                                    let d = ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt();
                                    best = best.min(d);
                                }
                            }
                        }
                    }
                }
                if best <= h { best } else { f64::INFINITY }
            })
            .collect();
        let mid = nearest.len() / 2;
        let (_, m, _) = nearest.select_nth_unstable_by(mid, |a, b| a.total_cmp(b));
        if m.is_finite() || h > 10.0 {
            return m.is_finite().then_some(*m);
        }
        h *= 4.0;
    }
}

/// What the form shows of a file: `{ sample, grid, spacing, duplicates,
/// estimates: [{ voxel, share, points, laz, draco }] }` — `grid` the step its
/// coordinates are stored in [m] (null for E57, stored as floating point),
/// `spacing` the median distance to the nearest other point [m],
/// `duplicates` the share of points on a spot another took before (to 10 µm),
/// the estimates' `voxel` null for every point, their bytes rounded.
pub fn analyse(source: &dyn Source, header: &Header) -> Result<Value> {
    let first = read_first_points(source, header, SAMPLE_POINTS)?;
    let points: Vec<[f64; 3]> = first.iter().map(|p| [p[0], p[1], p[2]]).collect();
    let mut seen = HashSet::new();
    let spots: Vec<[f64; 3]> = points
        .iter()
        .filter(|p| seen.insert(((p[0] / 1e-5).round() as i64, (p[1] / 1e-5).round() as i64, (p[2] / 1e-5).round() as i64)))
        .copied()
        .collect();
    let duplicates = if points.is_empty() {
        0.0
    } else {
        1.0 - spots.len() as f64 / points.len() as f64
    };
    let (grid, laz_source) = match header {
        Header::Las(h) => {
            let grid = h.scale.iter().copied().fold(f64::INFINITY, f64::min);
            // A LAZ file of every point is about the delivery itself, if it is LAZ.
            let laz = (h.compressed && h.point_count > 0).then(|| source.size() as f64 / h.point_count as f64);
            (grid.is_finite().then_some(grid), laz)
        }
        Header::E57(_) => (None, None),
    };
    let total = header.point_count() as f64;
    let color = if header.rgb() { COLOR_BYTES } else { 0.0 };
    let estimates: Vec<Value> = EXPORT_VOXELS
        .iter()
        .map(|&voxel| {
            let share = voxel.map_or(Ok(1.0), |v| kept_share(&points, v))?;
            let n = (total * share).round();
            // Thinned, no two points share a voxel; every point kept, the ones
            // on the same spot cost less.
            let (single, double) = if voxel.is_some() {
                (n, 0.0)
            } else {
                (n * (1.0 - duplicates), n * duplicates)
            };
            let laz = match (voxel, laz_source) {
                (None, Some(bpp)) => n * bpp,
                _ => single * (bytes_per_point(voxel, false) + color) + double * DUPLICATE_BYTES.0,
            };
            let draco = single * (bytes_per_point(voxel, true) + color) + double * DUPLICATE_BYTES.1;
            Ok(json!({ "voxel": voxel, "share": share, "points": n, "laz": laz.round(), "draco": draco.round() }))
        })
        .collect::<Result<_>>()?;
    let spacing = median_spacing(&spots);
    Ok(json!({ "sample": points.len(), "grid": grid, "spacing": spacing, "duplicates": duplicates, "estimates": estimates }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bytes_per_point_follow_the_measured_rows_and_lie_between_them() {
        assert_eq!(bytes_per_point(Some(0.005), false), 3.0);
        assert_eq!(bytes_per_point(Some(0.005), true), 2.75);
        assert_eq!(bytes_per_point(None, false), 2.7);
        let mid = bytes_per_point(Some(0.0075), false);
        assert!(mid > 3.0 && mid < 3.4);
        assert_eq!(bytes_per_point(Some(0.5), true), 3.9);
    }

    #[test]
    fn the_spacing_of_a_grid_is_its_step() {
        let pts: Vec<[f64; 3]> = (0..10_000).map(|k| [(k % 100) as f64 * 0.003, (k / 100) as f64 * 0.003, 0.0]).collect();
        assert!((median_spacing(&pts).unwrap() - 0.003).abs() < 1e-9);
        let far: Vec<[f64; 3]> = (0..100).map(|k| [k as f64 * 0.5, 0.0, 0.0]).collect();
        assert!((median_spacing(&far).unwrap() - 0.5).abs() < 1e-9);
        assert_eq!(median_spacing(&far[..1]), None);
    }
}
