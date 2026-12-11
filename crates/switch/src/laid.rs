// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Turnouts lying together, their sleepers as they are laid: no sleeper twice.
//!
//! Each turnout's sleepers from WA to the ldS — and those before WA — are its
//! own. Behind the ldS a turnout has sleepers only where no other turnout's
//! sleepers lie: in a switch connection the sleepers behind one turnout's ldS
//! lie on the other's from WA to its ldS. Such a sleeper is cut short where
//! another's begins, or left out where it would not hold its rails any more;
//! of two turnouts' sleepers behind their ldS, the one nearer its own ldS
//! keeps its place.

use std::collections::HashMap;

use rail_across_js::{js_number, js_string, number};
use rail_across_track::heights::track_length;
use rail_across_track::switch_model::{port_end, port_track, turnout_diverging_port, turnout_line_port};
use serde_json::{Value, json};

use crate::detail::{SLEEPER_GAP, SLEEPER_WIDTH, switch_detail};
use crate::sleepers::{FIRST_SLEEPER, FormOf, SLEEPER_SPACING};

type P = [f64; 2];

fn pt(v: &Value) -> P {
    [
        v.get(0).and_then(Value::as_f64).unwrap_or(f64::NAN),
        v.get(1).and_then(Value::as_f64).unwrap_or(f64::NAN),
    ]
}
fn pj(p: P) -> Value {
    json!([number(p[0]), number(p[1])])
}
fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}
fn cross(a: P, b: P) -> f64 {
    a[0] * b[1] - a[1] * b[0]
}
fn at(p: P, u: P, t: f64) -> P {
    [p[0] + u[0] * t, p[1] + u[1] * t]
}

fn is_behind(s: &Value) -> bool {
    matches!(s["kind"].as_str(), Some("main" | "branch"))
}

/// A sleeper's footprint: the corners of the rectangle it covers, grown by `grow` all round.
fn corners(e0: P, e1: P, grow: f64) -> Option<[P; 4]> {
    let d = sub(e1, e0);
    let l = d[0].hypot(d[1]);
    if !(l > 1e-9) {
        return None;
    }
    let u = [d[0] / l, d[1] / l];
    let v = [-u[1], u[0]];
    let w = SLEEPER_WIDTH / 2.0 + grow;
    let (a, b) = (at(e0, u, -grow), at(e1, u, grow));
    Some([at(a, v, -w), at(b, v, -w), at(b, v, w), at(a, v, w)])
}

/// The convex hull of points, anticlockwise.
fn hull(mut pts: Vec<P>) -> Vec<P> {
    pts.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    let mut h: Vec<P> = Vec::new();
    for pass in 0..2 {
        let start = h.len();
        let it: Box<dyn Iterator<Item = &P>> = if pass == 0 { Box::new(pts.iter()) } else { Box::new(pts.iter().rev()) };
        for &p in it {
            while h.len() >= start + 2 && cross(sub(h[h.len() - 1], h[h.len() - 2]), sub(p, h[h.len() - 2])) <= 0.0 {
                h.pop();
            }
            h.push(p);
        }
        h.pop();
    }
    h
}

/// Along a sleeper from `e0` (unit direction `u`), where its width meets a
/// footprint: the stretch of t where the sleeper's cross-section at `e0 + u t`
/// touches it (the footprint grown by the cross-section, the line clipped by it).
fn blocked(e0: P, u: P, footprint: &[P; 4]) -> Option<(f64, f64)> {
    let v = [-u[1], u[0]];
    let w = SLEEPER_WIDTH / 2.0;
    let grown = hull(footprint.iter().flat_map(|&c| [at(c, v, -w), at(c, v, w)]).collect());
    let (mut lo, mut hi) = (f64::NEG_INFINITY, f64::INFINITY);
    for i in 0..grown.len() {
        let (a, b) = (grown[i], grown[(i + 1) % grown.len()]);
        let edge = sub(b, a);
        // Inside: to the left of every edge — cross(edge, p - a) >= 0, p = e0 + u t.
        let (c0, c1) = (cross(edge, sub(e0, a)), cross(edge, u));
        if c1.abs() < 1e-12 {
            if c0 < 0.0 {
                return None;
            }
            continue;
        }
        let t = -c0 / c1;
        if c1 > 0.0 {
            lo = lo.max(t);
        } else {
            hi = hi.min(t);
        }
    }
    (lo < hi).then_some((lo, hi))
}

/// The box a sleeper's footprint lies in.
fn bounds(c: &[P; 4]) -> [f64; 4] {
    c.iter().fold([f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY], |b, p| {
        [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]
    })
}
fn meets(a: &[f64; 4], b: &[f64; 4]) -> bool {
    a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]
}

/// The sleepers of turnouts lying together, settled (see the module): the
/// details (switch_detail, all in one frame) changed in place — a sleeper
/// behind the ldS cut short or left out, the counts as they are laid then.
pub fn settle_sleepers(details: &mut [Value]) {
    // What lies: every sleeper not behind an ldS — whose it is, its footprint grown by the gap.
    let mut lying: Vec<(usize, [P; 4], [f64; 4])> = Vec::new();
    let mut behind: Vec<(i64, String, usize, usize)> = Vec::new();
    for (o, d) in details.iter().enumerate() {
        let id = js_string(d["sw"].get("switchId"));
        for (i, s) in d["sleepers"].as_array().into_iter().flatten().enumerate() {
            if is_behind(s) {
                behind.push((s["k"].as_i64().unwrap_or(0), id.clone(), o, i));
            } else if let Some(c) = corners(pt(&s["ends"][0]), pt(&s["ends"][1]), SLEEPER_GAP) {
                lying.push((o, c, bounds(&c)));
            }
        }
    }
    // Nearest its own ldS first: of two behind the ldS, that one keeps its place.
    behind.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)).then(a.3.cmp(&b.3)));
    let mut gone: Vec<(usize, usize)> = Vec::new();
    for (_, _, o, i) in behind {
        let s = &details[o]["sleepers"][i];
        let (e0, e1) = (pt(&s["ends"][0]), pt(&s["ends"][1]));
        let d = sub(e1, e0);
        let len = d[0].hypot(d[1]);
        if !(len > 1e-9) {
            gone.push((o, i));
            continue;
        }
        let u = [d[0] / len, d[1] / len];
        let hold = s["hold"].as_array().map(|h| [js_number(h.first()), js_number(h.get(1))]).unwrap_or([0.0, len]);
        let (hold0, hold1) = (hold[0].max(0.0), hold[1].min(len));
        let mine = corners(e0, e1, 0.0).map(|c| bounds(&c));
        let (mut from, mut to) = (0.0f64, len);
        let mut left_out = false;
        for (owner, c, b) in &lying {
            if *owner == o || mine.is_some_and(|m| !meets(&m, b)) {
                continue;
            }
            let Some((lo, hi)) = blocked(e0, u, c) else { continue };
            if hi <= from || lo >= to {
                continue;
            }
            if lo < hold1 && hi > hold0 {
                left_out = true;
                break;
            }
            if hi <= hold0 {
                from = from.max(hi);
            } else {
                to = to.min(lo);
            }
        }
        if left_out {
            gone.push((o, i));
            continue;
        }
        let (n0, n1) = (at(e0, u, from), at(e0, u, to));
        let s = &mut details[o]["sleepers"][i];
        if from > 0.0 || to < len {
            s["ends"] = json!([pj(n0), pj(n1)]);
            s["hold"] = json!([number(hold0 - from), number(hold1 - from)]);
        }
        if let Some(c) = corners(n0, n1, SLEEPER_GAP) {
            lying.push((o, c, bounds(&c)));
        }
    }
    gone.sort_unstable_by(|a, b| b.cmp(a));
    for (o, i) in gone {
        if let Some(list) = details[o]["sleepers"].as_array_mut() {
            list.remove(i);
        }
    }
    for d in details.iter_mut() {
        let counted = |kind: &str| d["sleepers"].as_array().into_iter().flatten().filter(|s| s["kind"] == kind).count();
        let counts = json!({
            "throughSleepers": counted("grid") + counted("lds"), "before": counted("before"),
            "behindMain": counted("main"), "behindBranch": counted("branch"),
        });
        d["counts"] = counts;
    }
}

/// A detail carried from its own frame into the plane: its sleepers' ends, its rails and marks.
fn in_plane(detail: &Value) -> Value {
    let origin = pt(&detail["origin"]);
    let (x, y) = (pt(&detail["axes"]["x"]), pt(&detail["axes"]["y"]));
    let f = |q: P| [origin[0] + q[0] * x[0] + q[1] * y[0], origin[1] + q[0] * x[1] + q[1] * y[1]];
    let mut out = detail.clone();
    if let Some(list) = out["sleepers"].as_array_mut() {
        for s in list {
            let ends: Vec<Value> = s["ends"].as_array().into_iter().flatten().map(|p| pj(f(pt(p)))).collect();
            s["ends"] = Value::Array(ends);
        }
    }
    if let Some(list) = out["rails"].as_array_mut() {
        for r in list {
            let points: Vec<Value> = r["points"].as_array().into_iter().flatten().map(|p| pj(f(pt(p)))).collect();
            r["points"] = Value::Array(points);
        }
    }
    out["origin"] = json!([0, 0]);
    out["axes"] = json!({ "x": [1, 0], "y": [0, 1] });
    out
}

/// One laid turnout: its detail in the plane of its main track (`epsg`), settled
/// with the others, and the stretches of tracks its sleepers lie on, as it
/// would lay them alone — there a track has no sleepers of its own.
pub struct Laid {
    pub detail: Value,
    pub epsg: i64,
    /// (track id, from station, to station).
    pub covers: Vec<(String, f64, f64)>,
}

/// The stretch along a track (`port`'s) from the turnout's end of it, `from` to `to` metres on.
fn stretch(tracks: &[Value], sw: &Value, port: &str, from: f64, to: f64) -> Option<(String, f64, f64)> {
    let id = port_track(sw, port)?;
    let track = tracks.iter().find(|t| js_string(t.get("id")) == js_string(Some(id)))?;
    let length = track_length(track);
    let (a, b) = if port_end(sw, port) == Some("END") {
        (length - to, length - from)
    } else {
        (from, to)
    };
    Some((js_string(Some(id)), a.max(0.0), b.min(length)))
}

/// Every turnout of a project laid (see the module): its detail in its plane,
/// those in one plane settled together.
pub fn laid_turnouts(tracks: &[Value], switches: &[Value], form_of: FormOf) -> Vec<Laid> {
    let mut laid: Vec<Laid> = Vec::new();
    for sw in switches {
        let Some(detail) = switch_detail(tracks, sw, form_of, None) else { continue };
        let main_port = turnout_line_port(sw);
        let Some(epsg) = port_track(sw, main_port)
            .and_then(|id| tracks.iter().find(|t| js_string(t.get("id")) == js_string(Some(id))))
            .and_then(|t| t.get("epsg").and_then(Value::as_f64))
        else {
            continue;
        };
        // Where its sleepers lie along its tracks: before WA on the track at A, then the main track and the branch.
        let sleepers = detail["sleepers"].as_array().cloned().unwrap_or_default();
        let reach = |key: &str| {
            sleepers
                .iter()
                .filter_map(|s| s[key].as_f64())
                .fold(None::<f64>, |a, x| Some(a.map_or(x, |a| a.max(x))))
        };
        let before = sleepers.iter().filter(|s| s["kind"] == "before").count();
        let half = SLEEPER_SPACING / 2.0;
        let mut covers = Vec::new();
        if before > 0 {
            let back = SLEEPER_SPACING * before as f64 - FIRST_SLEEPER + half;
            covers.extend(stretch(tracks, sw, "A", 0.0, back));
        }
        if let Some(m) = reach("m") {
            covers.extend(stretch(tracks, sw, main_port, 0.0, m + half));
        }
        if let Some(b) = reach("b") {
            covers.extend(stretch(tracks, sw, turnout_diverging_port(sw), 0.0, b + half));
        }
        laid.push(Laid {
            detail: in_plane(&detail),
            epsg: epsg as i64,
            covers,
        });
    }
    let mut planes: HashMap<i64, Vec<usize>> = HashMap::new();
    for (i, l) in laid.iter().enumerate() {
        planes.entry(l.epsg).or_default().push(i);
    }
    for idx in planes.values() {
        let mut details: Vec<Value> = idx.iter().map(|&i| std::mem::take(&mut laid[i].detail)).collect();
        settle_sleepers(&mut details);
        for (&i, d) in idx.iter().zip(details) {
            laid[i].detail = d;
        }
    }
    laid
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sleeper(kind: &str, k: i64, a: P, b: P, hold: Option<[f64; 2]>) -> Value {
        let mut s = json!({ "kind": kind, "k": k, "ends": [a, b] });
        if let Some(h) = hold {
            s["hold"] = json!(h);
        }
        s
    }
    fn detail(id: &str, sleepers: Vec<Value>) -> Value {
        json!({ "sw": { "switchId": id }, "sleepers": sleepers })
    }
    fn ends(d: &Value) -> Vec<(String, [f64; 4])> {
        d["sleepers"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| {
                (
                    format!("{}{}", s["kind"].as_str().unwrap(), s["k"]),
                    [
                        s["ends"][0][0].as_f64().unwrap(),
                        s["ends"][0][1].as_f64().unwrap(),
                        s["ends"][1][0].as_f64().unwrap(),
                        s["ends"][1][1].as_f64().unwrap(),
                    ],
                )
            })
            .collect()
    }

    #[test]
    fn behind_the_lds_a_turnout_has_sleepers_only_where_no_others_lie() {
        // W1's sleeper from WA to the ldS lies across y −1.3…1.3 at x 0.
        let w1 = detail("w1", vec![sleeper("grid", 10, [0.0, -1.3], [0.0, 1.3], None)]);
        let w2 = detail(
            "w2",
            vec![
                // On W1's: left out.
                sleeper("branch", 1, [0.1, -1.3], [0.1, 1.3], Some([0.2, 2.4])),
                // Beside it, clear of it: kept as it is.
                sleeper("main", 1, [0.1, 1.5], [0.1, 4.1], Some([0.2, 2.4])),
                // Reaching onto it with its end, its rails clear: cut short where W1's begins.
                sleeper("main", 2, [0.1, 3.6], [0.1, 1.0], Some([0.2, 2.1])),
            ],
        );
        let mut all = vec![w1, w2];
        settle_sleepers(&mut all);
        let w2 = ends(&all[1]);
        assert_eq!(w2.len(), 2, "{w2:?}");
        assert_eq!(w2[0], ("main1".into(), [0.1, 1.5, 0.1, 4.1]));
        assert_eq!(w2[1].0, "main2");
        // W1's ends at y 1.3, W2's 0.05 apart from it.
        let end = w2[1].1[3];
        assert!((end - 1.35).abs() < 1e-9, "{end}");
        assert_eq!(all[1]["counts"]["behindBranch"], 0);
        assert_eq!(all[1]["counts"]["behindMain"], 2);
        // W1's own sleepers stay.
        assert_eq!(ends(&all[0]).len(), 1);
    }

    #[test]
    fn of_two_behind_their_lds_the_one_nearer_its_own_keeps_its_place() {
        let w1 = detail("w1", vec![sleeper("branch", 1, [0.0, 0.0], [0.0, 2.6], Some([0.2, 2.4]))]);
        let w2 = detail("w2", vec![sleeper("branch", 5, [0.05, 0.0], [0.05, 2.6], Some([0.2, 2.4]))]);
        let mut all = vec![w2, w1];
        settle_sleepers(&mut all);
        assert_eq!(ends(&all[0]).len(), 0);
        assert_eq!(ends(&all[1]).len(), 1);
    }
}
