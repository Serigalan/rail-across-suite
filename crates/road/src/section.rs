// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! One cross section of a road against the ground: the formation level at the
//! gradient's height from the left edge to the right one, a slope at 1:n
//! beyond each edge down to the ground or up to it, and the areas of fill
//! and cut between the design and the ground.
//!
//! Offsets are signed across the axis, positive to the right looking along
//! the stationing; heights in metres. The ground is a profile sampled at
//! offsets and taken as straight between them, so the design and the ground
//! are both piecewise straight and the areas are exact for them.

/// A height difference this small is no slope: the edge lies on the ground [m].
pub const LEVEL: f64 = 0.001;

/// The ground across the axis: heights at increasing offsets, None where no source had one.
#[derive(Clone, Debug)]
pub struct Ground {
    pub offsets: Vec<f64>,
    pub z: Vec<Option<f64>>,
}

impl Ground {
    /// The ground's height at an offset, straight between two samples; None outside them or beside a gap.
    pub fn at(&self, o: f64) -> Option<f64> {
        let n = self.offsets.len();
        if n == 0 || o < self.offsets[0] - 1e-9 || o > self.offsets[n - 1] + 1e-9 {
            return None;
        }
        let k = self.offsets.partition_point(|x| *x < o).min(n - 1);
        if (self.offsets[k] - o).abs() <= 1e-9 {
            return self.z[k];
        }
        let (a, b) = (k.checked_sub(1)?, k);
        let (za, zb) = (self.z[a]?, self.z[b]?);
        let t = (o - self.offsets[a]) / (self.offsets[b] - self.offsets[a]);
        Some(za + t * (zb - za))
    }
}

/// What a section's design states: the gradient's height, the formation's width either side of the axis
/// (lanes and edge) and the slopes as 1:n for fill and for cut.
#[derive(Clone, Copy, Debug)]
pub struct Shape {
    pub height: f64,
    pub left: f64,
    pub right: f64,
    pub fill: f64,
    pub cut: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    /// The edge above the ground: a slope down to it (Damm).
    Fill,
    /// The edge below the ground: a slope up to it (Einschnitt).
    Cut,
    /// The edge on the ground: no slope.
    Level,
}

impl Kind {
    pub fn word(self) -> &'static str {
        match self {
            Kind::Fill => "fill",
            Kind::Cut => "cut",
            Kind::Level => "level",
        }
    }
}

/// Where a slope ends on one side: its signed offset and height, its kind, and whether it reached the ground
/// within the profile sampled (where not, it ends at the profile's last sample).
#[derive(Clone, Copy, Debug)]
pub struct SlopeEnd {
    pub offset: f64,
    pub z: f64,
    pub kind: Kind,
    pub reached: bool,
}

/// A cross section worked out: where each slope ends, the areas of cut and fill [m²], and the design as a
/// polyline of (offset, height) from the left slope's end to the right one's.
#[derive(Clone, Debug)]
pub struct Section {
    pub left: SlopeEnd,
    pub right: SlopeEnd,
    pub cut: f64,
    pub fill: f64,
    pub design: Vec<[f64; 2]>,
}

/// The slope on side `sigma` (−1 left, +1 right): from the formation's edge at 1:n down to the ground or up to
/// it, ending where it first meets the ground. None where the ground has no height at the edge.
fn slope_end(shape: &Shape, ground: &Ground, sigma: f64) -> Option<SlopeEnd> {
    let b = if sigma < 0.0 { shape.left } else { shape.right };
    let d0 = shape.height - ground.at(sigma * b)?;
    if d0.abs() < LEVEL {
        return Some(SlopeEnd {
            offset: sigma * b,
            z: shape.height,
            kind: Kind::Level,
            reached: true,
        });
    }
    let (kind, n, down) = if d0 > 0.0 {
        (Kind::Fill, shape.fill, 1.0)
    } else {
        (Kind::Cut, shape.cut, -1.0)
    };
    let slope = |u: f64| shape.height - down * (u - b) / n;
    // The ground's samples beyond the edge on this side, outwards.
    let mut beyond: Vec<(f64, Option<f64>)> = ground
        .offsets
        .iter()
        .zip(&ground.z)
        .filter(|(o, _)| sigma * **o > b + 1e-9)
        .map(|(o, z)| (sigma * o, *z))
        .collect();
    beyond.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (mut u0, mut f0) = (b, d0);
    for (u1, g1) in beyond {
        let Some(g1) = g1 else { break };
        let f1 = slope(u1) - g1;
        if f1 * d0 <= 0.0 {
            let u = u0 + f0 / (f0 - f1) * (u1 - u0);
            return Some(SlopeEnd {
                offset: sigma * u,
                z: slope(u),
                kind,
                reached: true,
            });
        }
        (u0, f0) = (u1, f1);
    }
    Some(SlopeEnd {
        offset: sigma * u0,
        z: slope(u0),
        kind,
        reached: false,
    })
}

/// The design's height at an offset between the two slope ends.
fn design_at(shape: &Shape, left: &SlopeEnd, right: &SlopeEnd, o: f64) -> f64 {
    let along = |end: &SlopeEnd, b: f64, u: f64| -> f64 {
        let n = match end.kind {
            Kind::Fill => shape.fill,
            Kind::Cut => shape.cut,
            Kind::Level => return shape.height,
        };
        let down = if end.kind == Kind::Fill { 1.0 } else { -1.0 };
        shape.height - down * (u - b) / n
    };
    if o < -shape.left {
        along(left, shape.left, -o)
    } else if o > shape.right {
        along(right, shape.right, o)
    } else {
        shape.height
    }
}

/// The section of `shape` on `ground`; None where the ground has no height under the formation or the slopes.
pub fn section(shape: &Shape, ground: &Ground) -> Option<Section> {
    let left = slope_end(shape, ground, -1.0)?;
    let right = slope_end(shape, ground, 1.0)?;
    let (a, b) = (left.offset, right.offset);
    let mut breaks: Vec<f64> = vec![a, -shape.left, shape.right, b];
    breaks.extend(ground.offsets.iter().copied().filter(|o| *o > a + 1e-9 && *o < b - 1e-9));
    breaks.sort_by(f64::total_cmp);
    breaks.dedup_by(|x, y| (*x - *y).abs() <= 1e-9);
    let diff = |o: f64| -> Option<f64> { Some(design_at(shape, &left, &right, o) - ground.at(o)?) };
    let (mut cut, mut fill) = (0.0, 0.0);
    let mut add = |d: f64, w: f64| {
        if d > 0.0 {
            fill += d * w;
        } else {
            cut -= d * w;
        }
    };
    for w in breaks.windows(2) {
        let (x0, x1) = (w[0], w[1]);
        let (d0, d1) = (diff(x0)?, diff(x1)?);
        if d0 * d1 >= 0.0 {
            add((d0 + d1) / 2.0, x1 - x0);
        } else {
            let xm = x0 + d0 / (d0 - d1) * (x1 - x0);
            add(d0 / 2.0, xm - x0);
            add(d1 / 2.0, x1 - xm);
        }
    }
    let mut design = vec![[a, left.z]];
    for p in [[-shape.left, shape.height], [shape.right, shape.height], [b, right.z]] {
        let last = design[design.len() - 1];
        if (p[0] - last[0]).abs() > 1e-9 {
            design.push(p);
        }
    }
    Some(Section {
        left,
        right,
        cut,
        fill,
        design,
    })
}

/// The volume between sections by the average of their end areas [m³]: `areas` (station, area) in order.
pub fn average_end_volume(areas: &[(f64, f64)]) -> f64 {
    areas.windows(2).map(|w| (w[0].1 + w[1].1) / 2.0 * (w[1].0 - w[0].0)).sum()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn flat(z: f64, reach: f64) -> Ground {
        let offsets: Vec<f64> = (-(reach as i64)..=reach as i64).map(|k| k as f64).collect();
        let z = offsets.iter().map(|_| Some(z)).collect();
        Ground { offsets, z }
    }

    const SHAPE: Shape = Shape {
        height: 102.0,
        left: 5.0,
        right: 5.0,
        fill: 1.5,
        cut: 1.5,
    };

    #[test]
    fn an_embankment_on_level_ground_is_a_trapezoid() {
        // 2 m high, 10 m wide on top, slopes 1:1.5: each runs 3 m out; the area is (10 + 16) / 2 · 2 = 26 m².
        let s = section(&SHAPE, &flat(100.0, 30.0)).unwrap();
        assert_eq!(s.left.kind, Kind::Fill);
        assert!(s.left.reached && s.right.reached);
        assert!((s.left.offset + 8.0).abs() < 1e-9 && (s.right.offset - 8.0).abs() < 1e-9);
        assert!((s.fill - 26.0).abs() < 1e-9, "{}", s.fill);
        assert!(s.cut.abs() < 1e-12);
        assert_eq!(s.design.len(), 4);
    }

    #[test]
    fn a_cutting_runs_up_to_the_ground() {
        let s = section(&SHAPE, &flat(104.0, 30.0)).unwrap();
        assert_eq!(s.right.kind, Kind::Cut);
        assert!((s.right.offset - 8.0).abs() < 1e-9);
        assert!((s.right.z - 104.0).abs() < 1e-9);
        assert!((s.cut - 26.0).abs() < 1e-9 && s.fill.abs() < 1e-12);
    }

    #[test]
    fn on_a_side_slope_one_side_is_cut_and_the_other_fill() {
        // The ground rises 1:10 to the right through the gradient's height at the axis.
        let offsets: Vec<f64> = (-30..=30).map(|k| k as f64).collect();
        let z = offsets.iter().map(|o| Some(102.0 + o / 10.0)).collect();
        let s = section(&SHAPE, &Ground { offsets, z }).unwrap();
        assert_eq!(s.left.kind, Kind::Fill);
        assert_eq!(s.right.kind, Kind::Cut);
        // Symmetric: as much cut as fill.
        assert!((s.cut - s.fill).abs() < 1e-9 && s.fill > 0.0);
        // Left: 0.5 m above at the edge, slope 1/1.5 against the ground's 1/10 falling the same way.
        let u = 5.0 + 0.5 / (1.0 / 1.5 - 0.1);
        assert!((s.left.offset + u).abs() < 1e-9, "{}", s.left.offset);
    }

    #[test]
    fn an_edge_on_the_ground_has_no_slope() {
        let s = section(&SHAPE, &flat(102.0, 30.0)).unwrap();
        assert_eq!(s.left.kind, Kind::Level);
        assert!(s.cut.abs() < 1e-12 && s.fill.abs() < 1e-12);
        assert_eq!(s.design.len(), 2);
    }

    #[test]
    fn a_slope_beyond_the_profile_is_said_so() {
        let s = section(&Shape { height: 150.0, ..SHAPE }, &flat(100.0, 30.0)).unwrap();
        assert!(!s.left.reached && !s.right.reached);
        assert!((s.right.offset - 30.0).abs() < 1e-9);
    }

    #[test]
    fn no_ground_under_the_formation_is_no_section() {
        let mut g = flat(100.0, 30.0);
        g.z[30] = None;
        assert!(section(&SHAPE, &g).is_none());
    }

    #[test]
    fn volumes_by_the_average_of_the_end_areas() {
        assert!((average_end_volume(&[(0.0, 10.0), (10.0, 20.0), (30.0, 0.0)]) - 350.0).abs() < 1e-12);
    }
}
