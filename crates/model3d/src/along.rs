// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A track's axis in space: samples along it — close in the arcs, never more
//! than 10 m apart, at every element's end and wherever its superstructure
//! changes —, each with its place in the frame, the direction of the track
//! there, the height of the gradient (its vertical curves, those reaching over
//! a joint from the track beyond included) and the cant. A point beside the track is found from them: so far to the right,
//! so high over the top of the rail, the section turned by the cant where
//! asked.

use rail_across_geom::cant::{cant_ends, curved_ramp, ramp_share};
use rail_across_geom::kind::is_transition;
use rail_across_js::get;
use rail_across_track::joints::{Joined, joined_height_at};
use rail_across_track::platforms::{element_stations, point_on_element};
use serde_json::Value;

use crate::frame::Frame;

/// The longest step between two samples [m]: a vertical curve of R 2000 misses its chord by 6 mm.
const MOST_STEP: f64 = 10.0;
/// The shortest one [m].
const LEAST_STEP: f64 = 0.5;
/// How far a chord may miss an arc [m].
const SAGITTA: f64 = 0.005;
/// How far along the track its direction is taken [m].
const LOOK: f64 = 0.5;

#[derive(Clone, Copy, Debug)]
pub struct Sample {
    /// The station [m].
    pub s: f64,
    /// The axis at the top of the rail, in the frame (its height 0 where the track has none).
    pub p: [f64; 3],
    /// The direction of the track, a unit vector in the frame's plane.
    pub t: [f64; 2],
    /// The frame's units per metre here.
    pub k: f64,
    /// The cant [mm], positive raising the left rail.
    pub cant: f64,
}

impl Sample {
    /// The point `y` metres right of the axis and `h` over the top of the rail.
    pub fn point(&self, y: f64, h: f64) -> [f64; 3] {
        let r = [self.t[1], -self.t[0]];
        [self.p[0] + self.k * y * r[0], self.p[1] + self.k * y * r[1], self.p[2] + self.k * h]
    }

    /// The axes of the section here — along, left, up — turned by `angle`
    /// (the cant's, `cant_angle`, in the section's y-right, z-up plane).
    pub fn axes(&self, angle: f64) -> [[f64; 3]; 3] {
        let (c, s) = (angle.cos(), angle.sin());
        let l = [-self.t[1], self.t[0], 0.0];
        let u = [0.0, 0.0, 1.0];
        let x = [self.t[0], self.t[1], 0.0];
        let y = [c * l[0] - s * u[0], c * l[1] - s * u[1], c * l[2] - s * u[2]];
        let z = [s * l[0] + c * u[0], s * l[1] + c * u[1], s * l[2] + c * u[2]];
        [x, y, z]
    }
}

pub struct Axis<'a> {
    pub track: &'a Value,
    pub samples: Vec<Sample>,
    pub length: f64,
    /// Whether the track states a gradient: without one, its heights are 0.
    pub has_heights: bool,
}

/// How long a step along element `el` may be.
fn step_of(el: &Value) -> f64 {
    let radius = |k: &str| get(el, k).and_then(Value::as_f64).filter(|r| r.is_finite() && *r != 0.0).map(f64::abs);
    let r = if is_transition(el) {
        match (radius("r1"), radius("r2")) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    } else {
        radius("radius")
    };
    match r {
        Some(r) => (8.0 * r * SAGITTA).sqrt().clamp(LEAST_STEP, MOST_STEP),
        None => MOST_STEP,
    }
}

impl<'a> Axis<'a> {
    /// The axis of `track` in `frame`, sampled also at `breaks` (stations
    /// where something along it begins or ends); None where it has no plane
    /// or no elements.
    pub fn of(track: &'a Value, joined: &Joined, frame: &Frame, breaks: &[f64]) -> Option<Axis<'a>> {
        let epsg = track.get("epsg").and_then(Value::as_f64)? as i64;
        let els = track.get("elements").and_then(Value::as_array)?;
        let rows = element_stations(track);
        if rows.is_empty() {
            return None;
        }
        let length = rows.last().map(|r| r.2).unwrap_or(0.0);
        let has_heights = track.get("heights").and_then(Value::as_array).is_some_and(|h| h.len() >= 2);
        let mut stations: Vec<(usize, f64)> = Vec::new();
        for &(i, start, end) in &rows {
            let len = end - start;
            let n = (len / step_of(&els[i])).ceil().max(1.0) as usize;
            for j in 0..n {
                stations.push((i, start + len * j as f64 / n as f64));
            }
            for &b in breaks {
                if b > start + 1e-6 && b < end - 1e-6 {
                    stations.push((i, b));
                }
            }
        }
        stations.push((rows[rows.len() - 1].0, length));
        stations.sort_by(|a, b| a.1.total_cmp(&b.1));
        stations.dedup_by(|a, b| (a.1 - b.1).abs() < 1e-6);

        let mut samples = Vec::with_capacity(stations.len());
        let mut heights: Vec<Option<f64>> = Vec::with_capacity(stations.len());
        // Per element: how the frame turns the grid's directions there (the
        // convergence, all but constant along an element), and its cant.
        let mut turn: Option<(usize, f64, (f64, f64), bool)> = None;
        for (i, s) in stations {
            let (_, start, end) = rows[i];
            let Some((utm, bearing)) = point_on_element(&els[i], epsg, s - start) else {
                continue;
            };
            let Some((p, k)) = frame.place(utm.e, utm.n, 0.0, epsg) else { continue };
            if turn.is_none_or(|t| t.0 != i) {
                let b = bearing.to_radians();
                let Some((q, _)) = frame.place(utm.e + LOOK * b.sin(), utm.n + LOOK * b.cos(), 0.0, epsg) else {
                    continue;
                };
                // The frame's direction (anticlockwise from x) less the grid's.
                let angle = (q[1] - p[1]).atan2(q[0] - p[0]) - (std::f64::consts::FRAC_PI_2 - b);
                turn = Some((i, angle, cant_ends(els, i), curved_ramp(&els[i])));
            }
            let (_, angle, (c1, c2), bloss) = turn.expect("the element's turn");
            let dir = std::f64::consts::FRAC_PI_2 - bearing.to_radians() + angle;
            let len = end - start;
            let share = ramp_share(bloss, if len > 0.0 { ((s - start) / len).clamp(0.0, 1.0) } else { 0.0 });
            let cant = c1 + share * (c2 - c1);
            heights.push(if has_heights {
                joined_height_at(joined, s).filter(|z| z.is_finite())
            } else {
                None
            });
            samples.push(Sample {
                s,
                p,
                t: [dir.cos(), dir.sin()],
                k,
                cant,
            });
        }
        // Where the gradient says nothing (before its first point, after its
        // last), the nearest height it gives; without any, 0.
        let first = heights.iter().flatten().next().copied().unwrap_or(0.0);
        let mut last = first;
        for (smp, z) in samples.iter_mut().zip(&heights) {
            if let Some(z) = z {
                last = *z;
            }
            smp.p[2] = frame.height(last, smp.k);
        }
        if samples.len() < 2 {
            return None;
        }
        Some(Axis {
            track,
            samples,
            length,
            has_heights,
        })
    }

    /// The axis at station `s`, between the samples either side.
    pub fn at(&self, s: f64) -> Sample {
        let p = &self.samples;
        let i = p.partition_point(|x| x.s < s).clamp(1, p.len() - 1);
        let (a, b) = (&p[i - 1], &p[i]);
        let u = if b.s > a.s { ((s - a.s) / (b.s - a.s)).clamp(0.0, 1.0) } else { 0.0 };
        let mix = |x: f64, y: f64| x + u * (y - x);
        let t = [mix(a.t[0], b.t[0]), mix(a.t[1], b.t[1])];
        let d = t[0].hypot(t[1]).max(1e-12);
        Sample {
            s: mix(a.s, b.s),
            p: [mix(a.p[0], b.p[0]), mix(a.p[1], b.p[1]), mix(a.p[2], b.p[2])],
            t: [t[0] / d, t[1] / d],
            k: mix(a.k, b.k),
            cant: mix(a.cant, b.cant),
        }
    }

    /// The samples from `from` to `to` (either way round, clamped to the
    /// track), the two ends interpolated.
    pub fn between(&self, from: f64, to: f64) -> Vec<Sample> {
        let (lo, hi) = (from.min(to).max(0.0), from.max(to).min(self.length));
        if hi - lo < 1e-6 {
            return vec![];
        }
        let mut out = vec![self.at(lo)];
        out.extend(self.samples.iter().filter(|x| x.s > lo + 1e-6 && x.s < hi - 1e-6).copied());
        out.push(self.at(hi));
        out
    }
}
