// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The study: the trains' runs laid onto the tracks, the emission of every
//! stretch, the levels at the receivers.
//!
//! Every track is cut into stretches of `step` metres. A run (one group of
//! trains of a direction, its speeds the simulation's) adds to each stretch it
//! runs along the level of one of its trains there (`emission::level`, the
//! speed the train has when its middle passes, curvature and cant as it runs),
//! weighed by how many of them pass in an hour by day (16 hours) and by night
//! (8 hours); the stretch's emission level is the sum of them all.
//!
//! A stretch is a source of its length at its middle on the track axis. Its
//! sound spreads over the ground as over half a sphere: from a line source of
//! power level L_W' per metre — the emission level and 10 lg 50, so that an
//! endless straight track is heard at 25 m with its emission level — a
//! stretch of length Δl is heard at distance s with L_W' + 10 lg Δl − 10 lg(2π s²),
//! s reaching from the axis to the receiver at its height above the top of
//! rail. A noise barrier lets nothing past: a stretch the line to the
//! receiver crosses a barrier on is not heard at all. Air and ground take
//! nothing, nothing is reflected. Every receiver hears the sum of the
//! stretches within reach, by day and by night, for all trains and for each
//! group; its use sets the limits it is judged by.

use std::collections::HashMap;
use std::f64::consts::PI;

use rail_across_js::js_string;
use rail_across_ride::line::Line;
use rail_across_ride::routes::Piece;
use rail_across_track::platforms::{element_stations, point_at_station};
use serde_json::{Value, json};

use crate::emission::{Passage, level};
use crate::settings::Settings;

/// The groups of trains, in the order their energies are kept.
pub const GROUPS: [&str; 3] = ["regional", "longDistance", "freight"];
/// The hours of the day (06:00–22:00) and of the night (22:00–06:00).
const HOURS: [f64; 2] = [16.0, 8.0];
/// The power per metre of a line source heard at 25 m with level L: L + 10 lg(2 · 25).
const LINE_POWER: f64 = 50.0;

/// A run of trains: a group of a direction over its way, with the speeds of
/// its trains' heads along it and how many pass by day and by night.
#[derive(Clone, Debug)]
pub struct Run {
    pub group: usize,
    pub pieces: Vec<Piece>,
    pub positions: Vec<f64>,
    pub speeds: Vec<f64>,
    pub train_length: f64,
    pub counts: [f64; 2],
}

impl Run {
    /// A run as JSON states it: { group, pieces, positions, speeds [m/s], trainLength, day, night }; None for
    /// a group this build does not know or a way without pieces.
    pub fn from_json(v: &Value) -> Option<Run> {
        let group = GROUPS.iter().position(|g| v.get("group").and_then(Value::as_str) == Some(*g))?;
        let pieces: Vec<Piece> = v
            .get("pieces")?
            .as_array()?
            .iter()
            .map(|p| Piece {
                track_id: js_string(p.get("trackId")),
                start: p.get("start").and_then(Value::as_f64).unwrap_or(0.0),
                end: p.get("end").and_then(Value::as_f64).unwrap_or(0.0),
            })
            .collect();
        if pieces.is_empty() {
            return None;
        }
        let nums = |key: &str| -> Vec<f64> {
            v.get(key)
                .and_then(Value::as_array)
                .map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect())
                .unwrap_or_default()
        };
        let count = |key: &str| v.get(key).and_then(Value::as_f64).filter(|n| *n > 0.0 && n.is_finite()).unwrap_or(0.0);
        Some(Run {
            group,
            pieces,
            positions: nums("positions"),
            speeds: nums("speeds"),
            train_length: v.get("trainLength").and_then(Value::as_f64).unwrap_or(100.0),
            counts: [count("day"), count("night")],
        })
    }

    /// The speed of the trains' heads at way station `x` [m/s]; a run without speeds stands still.
    fn speed_at(&self, x: f64) -> f64 {
        let (p, v) = (&self.positions, &self.speeds);
        let n = p.len().min(v.len());
        if n == 0 {
            return 0.0;
        }
        if x <= p[0] {
            return v[0];
        }
        if x >= p[n - 1] {
            return v[n - 1];
        }
        let i = p[..n].partition_point(|q| *q <= x).clamp(1, n - 1);
        let (x0, x1) = (p[i - 1], p[i]);
        if x1 - x0 <= 1e-12 {
            return v[i];
        }
        v[i - 1] + (v[i] - v[i - 1]) * (x - x0) / (x1 - x0)
    }
}

/// A stretch of a track: what it sends out per metre, as the power of a line
/// source [relative], by group and period (day, night).
type Energies = [[f64; 2]; 3];

struct Track<'a> {
    value: &'a Value,
    length: f64,
    epsg: i64,
    stretches: Vec<Energies>,
}

/// A source: a stretch's middle in its plane, its length, its power by group and period.
struct Source {
    x: f64,
    y: f64,
    epsg: i64,
    length: f64,
    power: Energies,
}

/// A piece of a noise barrier in its plane.
struct Edge {
    a: (f64, f64),
    b: (f64, f64),
    epsg: i64,
    lo: (f64, f64),
    hi: (f64, f64),
}

impl Edge {
    fn new(a: (f64, f64), b: (f64, f64), epsg: i64) -> Edge {
        Edge {
            a,
            b,
            epsg,
            lo: (a.0.min(b.0), a.1.min(b.1)),
            hi: (a.0.max(b.0), a.1.max(b.1)),
        }
    }
}

/// Whether the segments p–q and the edge cross (touching counts, lying along it does not).
fn crosses(p: (f64, f64), q: (f64, f64), e: &Edge) -> bool {
    if p.0.max(q.0) < e.lo.0 || p.0.min(q.0) > e.hi.0 || p.1.max(q.1) < e.lo.1 || p.1.min(q.1) > e.hi.1 {
        return false;
    }
    let cross = |o: (f64, f64), a: (f64, f64), b: (f64, f64)| (a.0 - o.0) * (b.1 - o.1) - (a.1 - o.1) * (b.0 - o.0);
    let d1 = cross(e.a, e.b, p);
    let d2 = cross(e.a, e.b, q);
    let d3 = cross(p, q, e.a);
    let d4 = cross(p, q, e.b);
    if d1 == 0.0 && d2 == 0.0 {
        return false;
    }
    d1 * d2 <= 0.0 && d3 * d4 <= 0.0
}

fn db(energy: f64) -> Value {
    if energy > 0.0 && energy.is_finite() {
        json!((10.0 * energy.log10() * 10.0).round() / 10.0)
    } else {
        Value::Null
    }
}

fn track_epsg(t: &Value) -> i64 {
    t.get("epsg").and_then(Value::as_i64).unwrap_or(0)
}

/// The study of `tracks` (as the store holds them): the emission of every
/// stretch the runs pass and the levels at the receivers behind the barriers
/// (`barriers` the civil layer's noise barriers as the record holds them).
///
/// { step, emission: [{ trackId, from, to, day, night }], receivers: [{ id,
/// use, day, night, limit: { day, night }, groups: { regional: { day, night },
/// … }, heard, blocked } | { id, use, error }] } — levels in dB(A), to 0.1 dB,
/// null where nothing is heard; `error` `other_plane` for a receiver no track
/// of its plane is near, `unknown_use` for a use this build does not know.
pub fn study(tracks: &[Value], runs: &[Run], receivers: &[Value], barriers: &[Value], s: &Settings) -> Value {
    let step = s.step;
    let mut by_id: HashMap<String, Track> = HashMap::new();
    for t in tracks {
        let length = element_stations(t).last().map(|r| r.2).unwrap_or(0.0);
        if !(length > 0.0) {
            continue;
        }
        let n = (length / step).ceil() as usize;
        by_id.insert(
            js_string(t.get("id")),
            Track {
                value: t,
                length,
                epsg: track_epsg(t),
                stretches: vec![[[0.0; 2]; 3]; n],
            },
        );
    }

    // Every run onto the stretches it passes.
    for run in runs {
        if run.counts.iter().all(|c| *c <= 0.0) {
            continue;
        }
        let Some(group) = s.group(GROUPS[run.group]) else { continue };
        let line = Line::new(tracks, &run.pieces, 1.5);
        let per_hour = [run.counts[0] / HOURS[0], run.counts[1] / HOURS[1]];
        for (piece, offset) in run.pieces.iter().zip(&line.offsets) {
            let Some(track) = by_id.get_mut(&piece.track_id) else { continue };
            let (lo, hi) = (piece.start.min(piece.end).max(0.0), piece.start.max(piece.end).min(track.length));
            if hi - lo <= 1e-6 {
                continue;
            }
            let first = (lo / step).floor() as usize;
            let last = ((hi / step).ceil() as usize).min(track.stretches.len());
            for b in first..last {
                let (b0, b1) = (b as f64 * step, ((b + 1) as f64 * step).min(track.length));
                let (a, z) = (lo.max(b0), hi.min(b1));
                if z - a <= 1e-6 || b1 - b0 <= 1e-9 {
                    continue;
                }
                let x = offset + ((a + z) / 2.0 - piece.start).abs();
                let state = line.state(x, 1);
                let passage = Passage {
                    speed: run.speed_at(x + run.train_length / 2.0) * 3.6,
                    curvature: state.k,
                    cant: state.u,
                    length: run.train_length,
                    disc_brakes: group.disc_brakes,
                };
                let e = 10f64.powf(level(&passage, s) / 10.0) * (z - a) / (b1 - b0);
                for (period, n) in per_hour.iter().enumerate() {
                    track.stretches[b][run.group][period] += e * n;
                }
            }
        }
    }

    // The emission of every stretch, and the sources.
    let mut ids: Vec<&String> = by_id.keys().collect();
    ids.sort();
    let mut emission = Vec::new();
    let mut sources = Vec::new();
    for id in ids {
        let track = &by_id[id];
        for (b, energies) in track.stretches.iter().enumerate() {
            let sum = |p: usize| energies.iter().map(|g| g[p]).sum::<f64>();
            if sum(0) <= 0.0 && sum(1) <= 0.0 {
                continue;
            }
            let (b0, b1) = (b as f64 * step, ((b + 1) as f64 * step).min(track.length));
            emission.push(json!({ "trackId": id, "from": b0, "to": b1, "day": db(sum(0)), "night": db(sum(1)) }));
            let Some((at, _)) = point_at_station(track.value, (b0 + b1) / 2.0) else {
                continue;
            };
            let mut power = *energies;
            for g in power.iter_mut() {
                for p in g.iter_mut() {
                    *p *= LINE_POWER;
                }
            }
            sources.push(Source {
                x: at.e,
                y: at.n,
                epsg: track.epsg,
                length: b1 - b0,
                power,
            });
        }
    }

    let edges = barrier_edges(&by_id, barriers, s);
    let h2 = s.receiver_height * s.receiver_height;
    let reach2 = s.reach * s.reach;
    let out: Vec<Value> = receivers
        .iter()
        .map(|r| {
            let id = r.get("id").cloned().unwrap_or(Value::Null);
            let usage = js_string(r.get("use"));
            let Some(limit) = s.limits.of(&usage) else {
                return json!({ "id": id, "use": usage, "error": "unknown_use" });
            };
            let epsg = r.get("epsg").and_then(Value::as_i64).unwrap_or(0);
            let pos = r.get("position").and_then(Value::as_array);
            let (Some(x), Some(y)) = (
                pos.and_then(|p| p.first()).and_then(Value::as_f64),
                pos.and_then(|p| p.get(1)).and_then(Value::as_f64),
            ) else {
                return json!({ "id": id, "use": usage, "error": "no_position" });
            };
            if !by_id.values().any(|t| t.epsg == epsg) {
                return json!({ "id": id, "use": usage, "error": "other_plane" });
            }
            let mut heard: Energies = [[0.0; 2]; 3];
            let (mut count, mut blocked) = (0usize, 0usize);
            let mine: Vec<&Edge> = edges.iter().filter(|e| e.epsg == epsg).collect();
            for src in sources.iter().filter(|q| q.epsg == epsg) {
                let d2 = (src.x - x).powi(2) + (src.y - y).powi(2);
                if d2 > reach2 {
                    continue;
                }
                if mine.iter().any(|e| crosses((x, y), (src.x, src.y), e)) {
                    blocked += 1;
                    continue;
                }
                count += 1;
                let spread = src.length / (2.0 * PI * (d2 + h2).max(1e-6));
                for (g, power) in src.power.iter().enumerate() {
                    for p in 0..2 {
                        heard[g][p] += power[p] * spread;
                    }
                }
            }
            let total = |p: usize| heard.iter().map(|g| g[p]).sum::<f64>();
            let groups: serde_json::Map<String, Value> = GROUPS
                .iter()
                .zip(heard.iter())
                .map(|(name, g)| ((*name).to_string(), json!({ "day": db(g[0]), "night": db(g[1]) })))
                .collect();
            json!({
                "id": id,
                "use": usage,
                "day": db(total(0)),
                "night": db(total(1)),
                "limit": { "day": limit.day, "night": limit.night },
                "groups": groups,
                "heard": count,
                "blocked": blocked,
            })
        })
        .collect();
    json!({ "step": step, "emission": emission, "receivers": out })
}

/// The noise barriers as pieces in the planes of their tracks: along the
/// track every few metres, beside it on its side (right where it says none)
/// at its offset.
fn barrier_edges(tracks: &HashMap<String, Track>, barriers: &[Value], s: &Settings) -> Vec<Edge> {
    let mut out = Vec::new();
    for b in barriers {
        let at = b.get("at").unwrap_or(&Value::Null);
        let Some(track) = tracks.get(&js_string(at.get("trackId"))) else { continue };
        let a = at.get("startStation").and_then(Value::as_f64).unwrap_or(f64::NAN);
        let z = at.get("endStation").and_then(Value::as_f64).unwrap_or(f64::NAN);
        if !(a.is_finite() && z.is_finite()) {
            continue;
        }
        let (lo, hi) = (a.min(z).max(0.0), a.max(z).min(track.length));
        if hi - lo <= 1e-6 {
            continue;
        }
        let offset = b.get("offset").and_then(Value::as_f64).filter(|o| *o >= 0.0).unwrap_or(s.barrier_offset);
        let left = at.get("side").and_then(Value::as_str) == Some("left");
        let n = ((hi - lo) / s.step.min(5.0)).ceil().max(1.0) as usize;
        let mut points = Vec::new();
        for i in 0..=n {
            let st = lo + (hi - lo) * i as f64 / n as f64;
            let Some((p, bearing)) = point_at_station(track.value, st) else { continue };
            // A bearing from grid north, clockwise: the right of the direction of stationing is (cos, −sin).
            let (sin, cos) = bearing.to_radians().sin_cos();
            let (nx, ny) = if left { (-cos, sin) } else { (cos, -sin) };
            points.push((p.e + offset * nx, p.n + offset * ny));
        }
        for w in points.windows(2) {
            out.push(Edge::new(w[0], w[1], track.epsg));
        }
    }
    out
}
