// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Gradients at track joints (decision 0019): the height and angle a track's
//! gradient is set by at both its ends, and what the tracks meeting at a node
//! say of each other there.
//!
//! - **The ends are set.** A track's first and last height point state their
//!   height and the angle of the gradient there (`angle`, degrees, positive
//!   rising with the stations); the next point inwards takes the height that
//!   follows from them (`settle_ends`). A file whose angle and heights disagree
//!   is found (`end_angle_misfits`) and put right one way or the other
//!   (`fit_end_angles`).
//! - **Every node is a joint.** Wherever track ends meet — end to end, through
//!   a link, at a turnout's or crossing's node — they are one height. The
//!   gradient runs straight across where a train runs straight through: end to
//!   end and through a link, at a turnout from the toe onto its main route
//!   (`through`), at a crossing along each of its two lines; a turnout's
//!   branch and a slip's curves take the height alone. A write carries both
//!   across (`joint_grade_updates`).
//! - **A gradient change at a joint.** On the joint itself it is marked
//!   (`kink` on the end points) and rounded with their `rv`; beside it, it is
//!   the next point of one of the tracks. Either way its vertical curve may
//!   reach over the joint into the other track: the heights a track is built
//!   at are read on its gradient run on into the track through (`joined_heights`).
//!
//! Directions: the gradient of a track runs with its stations; "outward" at an
//! end is the slope walking away from the joint along the track, so that a
//! gradient carried straight across has the outward slopes of the two ends add
//! up to nothing.

use std::collections::{HashSet, VecDeque};

use rail_across_js::{js_string, number, strict_eq};
use serde_json::{Value, json};

use crate::heights::{gradient_at, round_height, tangent_length};
use crate::switch_model::{is_link_switch, is_stage_link, port_end, port_track, ports_of, turnout_diverging_port, turnout_line_port};
use crate::util::{elements, epsg, list, num, obj, text, with};

/// How far two heights at a joint may differ and still be one [m]: what the heights' 0.1 mm leave.
pub const HEIGHT_TOL: f64 = 0.0005;
/// How far two gradients at a joint may differ and still be one (0.05 ‰): what heights to 0.1 mm leave over a few metres.
pub const GRADE_TOL: f64 = 0.000_05;
/// How far from a track's end its end point may lie [m] (as heights.rs has it).
const JOINT_TOL: f64 = 0.01;
/// Two stations are one point to this [m].
const SAME_STATION: f64 = 1e-6;

fn st(p: &Value) -> f64 {
    num(p, "station").unwrap_or(f64::NAN)
}

fn z(p: &Value) -> f64 {
    num(p, "z").unwrap_or(f64::NAN)
}

fn track_length(track: &Value) -> f64 {
    elements(track).iter().map(|el| num(el, "length").unwrap_or(0.0)).sum()
}

fn other_end(end: &str) -> &'static str {
    if end == "BEGIN" { "END" } else { "BEGIN" }
}

/// The index of the height point at a track's end, where one lies there.
fn end_index(track: &Value, end: &str) -> Option<usize> {
    let h = list(track, "heights");
    if h.len() < 2 {
        return None;
    }
    if end == "BEGIN" {
        (st(&h[0]) <= JOINT_TOL).then_some(0)
    } else {
        (track_length(track) - st(&h[h.len() - 1]) <= JOINT_TOL).then_some(h.len() - 1)
    }
}

/// The indices of an end's point and the next one inwards.
fn end_pair(n: usize, end: &str) -> (usize, usize) {
    if end == "BEGIN" { (0, 1) } else { (n - 1, n - 2) }
}

/// The gradient of a track's first (`BEGIN`) or last stretch, with its stations, from its heights.
pub fn end_grade(heights: &[Value], end: &str) -> Option<f64> {
    if heights.len() < 2 {
        return None;
    }
    let (a, b) = if end == "BEGIN" {
        (&heights[0], &heights[1])
    } else {
        (&heights[heights.len() - 2], &heights[heights.len() - 1])
    };
    let run = st(b) - st(a);
    let g = (z(b) - z(a)) / run;
    (run > 0.0 && g.is_finite()).then_some(g)
}

/// An angle kept to 10⁻⁹°, as bearings are.
fn round_angle(a: f64) -> f64 {
    (a * 1e9).round() / 1e9
}

fn angle_of(g: f64) -> f64 {
    round_angle(g.atan().to_degrees())
}

fn grade_of(angle: f64) -> f64 {
    angle.to_radians().tan()
}

/// The angle of a gradient against the horizontal at its start or end [°], from its heights,
/// positive rising with the stations, to 10⁻⁹°.
pub fn end_angle(heights: &[Value], end: &str) -> Option<f64> {
    end_grade(heights, end).map(angle_of)
}

/// The angle an end states (`angle` on its point), where it states one.
fn stated_angle(heights: &[Value], end: &str) -> Option<f64> {
    if heights.len() < 2 {
        return None;
    }
    let (e, _) = end_pair(heights.len(), end);
    num(&heights[e], "angle").filter(|a| a.is_finite())
}

/// The gradient an end is set by: its stated angle, else its heights'.
fn set_grade(heights: &[Value], end: &str) -> Option<f64> {
    stated_angle(heights, end).map(grade_of).or_else(|| end_grade(heights, end))
}

/// The slope walking away from the joint at an end, as the end is set.
fn outward(heights: &[Value], end: &str) -> Option<f64> {
    set_grade(heights, end).map(|g| if end == "BEGIN" { g } else { -g })
}

fn node_of(track: &Value, end: &str) -> Option<[f64; 2]> {
    let els = elements(track);
    let n = if end == "BEGIN" {
        els.first()?.get("startNode")?
    } else {
        els.last()?.get("endNode")?
    };
    Some([n.get(0)?.as_f64()?, n.get(1)?.as_f64()?])
}

/// The port of a switch a track's end is, where it is one.
fn port_at(sw: &Value, track: &Value, end: &str) -> Option<&'static str> {
    ports_of(sw)
        .into_iter()
        .map(|(p, _)| p)
        .find(|p| strict_eq(port_track(sw, p), track.get("id")) && port_end(sw, p) == Some(end))
}

/// Whether a track's end is a port of a turnout or crossing.
fn at_turnout(switches: &[Value], track: &Value, end: &str) -> bool {
    switches.iter().filter(|sw| !is_link_switch(sw)).any(|sw| port_at(sw, track, end).is_some())
}

/// Whether a track's end is the branch of a turnout (its diverging port): it
/// follows the main route there and leads nothing across (decision 0021).
pub fn is_branch_end(switches: &[Value], track: &Value, end: &str) -> bool {
    switches.iter().any(|sw| {
        !is_link_switch(sw)
            && !is_stage_link(sw)
            && !matches!(text(sw, "kind"), Some("crossing" | "single_slip" | "double_slip"))
            && port_at(sw, track, end) == Some(turnout_diverging_port(sw))
    })
}

/// Whether a train runs straight from port `a` of a switch to port `b`: through a
/// link; from a stage connector's A to either B; from a turnout's toe onto its main
/// route; along either line of a crossing or slip.
fn runs_through(sw: &Value, a: &str, b: &str) -> bool {
    if is_stage_link(sw) {
        return a == "A" || b == "A";
    }
    if is_link_switch(sw) {
        return true;
    }
    match text(sw, "kind") {
        Some("crossing" | "single_slip" | "double_slip") => matches!((a, b), ("A", "C") | ("C", "A") | ("B", "D") | ("D", "B")),
        _ => {
            let line = turnout_line_port(sw);
            (a == "A" && b == line) || (a == line && b == "A")
        }
    }
}

/// One track end met at a node: the track, its end, whether the gradient runs
/// straight through from the end asked about to it, and the switch or link
/// they meet at (none end to end).
#[derive(Clone, Debug)]
pub struct NodeEnd<'a> {
    pub track: &'a Value,
    pub end: String,
    pub through: bool,
    pub switch: Option<&'a Value>,
}

/// Every track end that meets `track`'s end `end`: the ports of a switch or link it is one of, and the ends lying
/// on the same node.
pub fn node_ends<'a>(tracks: &'a [Value], switches: &'a [Value], track: &Value, end: &str) -> Vec<NodeEnd<'a>> {
    let id = track.get("id");
    let mut found: Vec<NodeEnd<'a>> = Vec::new();
    let known = |found: &Vec<NodeEnd<'a>>, other: &Value, e: &str| found.iter().any(|f| strict_eq(f.track.get("id"), other.get("id")) && f.end == e);
    for sw in switches {
        let Some(here) = port_at(sw, track, end) else { continue };
        for (p, _) in ports_of(sw) {
            if p == here {
                continue;
            }
            let (Some(other_id), Some(e)) = (port_track(sw, p), port_end(sw, p)) else {
                continue;
            };
            if strict_eq(Some(other_id), id) {
                continue;
            }
            let Some(other) = tracks.iter().find(|t| strict_eq(t.get("id"), Some(other_id))) else {
                continue;
            };
            if known(&found, other, e) {
                continue;
            }
            found.push(NodeEnd {
                track: other,
                end: e.to_string(),
                through: runs_through(sw, here, p),
                switch: Some(sw),
            });
        }
    }
    let Some(at) = node_of(track, end) else { return found };
    let mine_at_turnout = at_turnout(switches, track, end);
    for other in tracks {
        if strict_eq(other.get("id"), id) || epsg(other) != epsg(track) {
            continue;
        }
        for e in ["BEGIN", "END"] {
            if !node_of(other, e).is_some_and(|p| (p[0] - at[0]).abs() < 1e-6 && (p[1] - at[1]).abs() < 1e-6) {
                continue;
            }
            if known(&found, other, e) {
                continue;
            }
            // End to end, the gradient runs on; beside a turnout's ports, only the height is one.
            let through = !mine_at_turnout && !at_turnout(switches, other, e);
            found.push(NodeEnd {
                track: other,
                end: e.to_string(),
                through,
                switch: None,
            });
        }
    }
    found
}

/// The ends joined to `track`'s end `end` that the gradient runs straight through to (`node_ends`, `through`).
pub fn through_ends<'a>(tracks: &'a [Value], switches: &'a [Value], track: &Value, end: &str) -> Vec<(&'a Value, String)> {
    node_ends(tracks, switches, track, end)
        .into_iter()
        .filter(|n| n.through)
        .map(|n| (n.track, n.end))
        .collect()
}

fn marked(p: Option<&Value>) -> bool {
    p.and_then(|p| p.get("kink")).and_then(Value::as_bool) == Some(true)
}

fn radius(p: Option<&Value>) -> Option<f64> {
    p.and_then(|p| num(p, "rv")).filter(|r| *r > 0.0)
}

fn held(p: &Value) -> bool {
    p.get("locked").and_then(Value::as_bool) == Some(true) || p.get("depId").is_some_and(|d| !d.is_null())
}

/// The point next to a joint on one side: how far from the joint it lies [m], its height, the gradient change
/// there (walking away from the joint: positive where it grows; none at a track's other end), the radius it is
/// rounded with and its curve's tangent length, and how far that curve reaches over the joint [m] (0 where it
/// stays this side).
#[derive(Clone, Debug)]
pub struct NearPoint {
    pub distance: f64,
    pub z: f64,
    pub change: Option<f64>,
    pub rv: Option<f64>,
    pub tangent: f64,
    pub over: f64,
}

/// The point next to `end` along `heights`, as `NearPoint` says it.
fn near_point(heights: &[Value], end: &str) -> Option<NearPoint> {
    if heights.len() < 2 {
        return None;
    }
    let (e, k) = end_pair(heights.len(), end);
    let distance = (st(&heights[k]) - st(&heights[e])).abs();
    let inner = heights.len() >= 3;
    let tangent = if inner { tangent_length(heights, k).unwrap_or(0.0) } else { 0.0 };
    let change = inner
        .then(|| {
            let far = if end == "BEGIN" { &heights[k + 1] } else { &heights[k - 1] };
            let slope = |a: &Value, b: &Value| (z(b) - z(a)) / (st(b) - st(a)).abs();
            let c = slope(&heights[k], far) - slope(&heights[e], &heights[k]);
            c.is_finite().then_some(c)
        })
        .flatten();
    Some(NearPoint {
        distance,
        z: z(&heights[k]),
        change,
        rv: if inner { radius(heights.get(k)) } else { None },
        tangent,
        over: (tangent - distance).max(0.0),
    })
}

/// What one joined track says at a joint: its id and name, the end it meets,
/// whether the gradient runs straight through to it, the switch or link they
/// meet at, how much higher its end point lies [m], the gradient change
/// crossing into it where the gradient runs through (positive where it grows,
/// in this track's direction), whether the change is marked there and the
/// radius it is rounded with, and its point next to the joint.
#[derive(Clone, Debug)]
pub struct JointSide {
    pub track_id: Value,
    pub name: Option<String>,
    pub endpoint: String,
    pub through: bool,
    pub switch_id: Option<Value>,
    pub switch_name: Option<String>,
    pub dz: Option<f64>,
    pub change: Option<f64>,
    pub kink: bool,
    pub rv: Option<f64>,
    pub next: Option<NearPoint>,
}

/// A gradient's end: which, its station and height, the angle it states and the one its heights make, whether
/// its point marks a gradient change, the radius set there, its point next to the end, and the tracks joined
/// there.
#[derive(Clone, Debug)]
pub struct TrackEnd {
    pub end: &'static str,
    pub station: f64,
    pub z: f64,
    pub angle: Option<f64>,
    pub angle_of_heights: Option<f64>,
    pub kink: bool,
    pub rv: Option<f64>,
    pub next: Option<NearPoint>,
    pub joints: Vec<JointSide>,
}

/// Both ends of a track's gradient with what is joined there; none without a gradient.
pub fn track_ends(tracks: &[Value], switches: &[Value], track: &Value) -> Vec<TrackEnd> {
    let h = list(track, "heights");
    if h.len() < 2 {
        return vec![];
    }
    ["BEGIN", "END"]
        .into_iter()
        .map(|end| {
            let p = if end == "BEGIN" { &h[0] } else { &h[h.len() - 1] };
            let at_end = end_index(track, end).is_some();
            let mine = outward(h, end);
            let joints = if at_end {
                node_ends(tracks, switches, track, end)
                    .into_iter()
                    .map(|n| {
                        let oh = list(n.track, "heights");
                        let oi = end_index(n.track, &n.end);
                        let op = oi.map(|i| &oh[i]);
                        JointSide {
                            track_id: n.track.get("id").cloned().unwrap_or(Value::Null),
                            name: text(n.track, "name").map(str::to_string),
                            through: n.through,
                            switch_id: n.switch.and_then(|sw| sw.get("switchId").cloned()),
                            switch_name: n.switch.and_then(|sw| text(sw, "name")).map(str::to_string),
                            dz: op.map(|q| z(q) - z(p)),
                            change: match (n.through, mine, oi.and_then(|_| outward(oh, &n.end))) {
                                (true, Some(a), Some(b)) => Some(a + b),
                                _ => None,
                            },
                            kink: marked(Some(p)) || marked(op),
                            rv: radius(Some(p)).or(radius(op)),
                            next: oi.and_then(|_| near_point(oh, &n.end)),
                            endpoint: n.end,
                        }
                    })
                    .collect()
            } else {
                vec![]
            };
            TrackEnd {
                end,
                station: st(p),
                z: z(p),
                angle: stated_angle(h, end).or_else(|| end_angle(h, end)),
                angle_of_heights: end_angle(h, end),
                kink: marked(Some(p)),
                rv: radius(Some(p)),
                next: near_point(h, end),
                joints,
            }
        })
        .collect()
}

fn near_json(n: &Option<NearPoint>) -> Value {
    n.as_ref()
        .map(|n| {
            json!({
                "distance": number(n.distance), "z": number(n.z), "change": n.change.map(number), "rv": n.rv.map(number),
                "tangent": number(n.tangent), "over": number(n.over),
            })
        })
        .unwrap_or(Value::Null)
}

/// `track_ends` as the JavaScript takes it.
pub fn track_ends_json(ends: &[TrackEnd]) -> Value {
    let opt = |v: Option<f64>| v.map(number).unwrap_or(Value::Null);
    Value::Array(
        ends.iter()
            .map(|e| {
                json!({
                    "end": e.end, "station": number(e.station), "z": number(e.z), "angle": opt(e.angle),
                    "angleOfHeights": opt(e.angle_of_heights), "kink": e.kink, "rv": opt(e.rv), "next": near_json(&e.next),
                    "joints": e.joints.iter().map(|j| json!({
                        "trackId": j.track_id, "name": j.name, "endpoint": j.endpoint, "through": j.through,
                        "switchId": j.switch_id, "switchName": j.switch_name,
                        "dz": opt(j.dz), "change": opt(j.change), "kink": j.kink, "rv": opt(j.rv), "next": near_json(&j.next),
                    })).collect::<Vec<_>>(),
                })
            })
            .collect(),
    )
}

// ── The ends set: height and angle, the next point following ────────────────

fn set_z(p: &Value, v: f64) -> Value {
    with(p, "z", number(round_height(v)))
}

fn set_angle(p: &Value, a: f64) -> Value {
    with(p, "angle", number(round_angle(a)))
}

fn strip(p: &Value, keys: &[&str]) -> Value {
    let mut o = obj(p);
    for k in keys {
        o.shift_remove(*k);
    }
    Value::Object(o)
}

/// The point of `before` that `after`'s point at index `i` is: the same index where the count stayed, else the one
/// at the same station.
fn was<'a>(before: &'a [Value], after: &[Value], i: usize) -> Option<&'a Value> {
    if before.len() == after.len() {
        return before.get(i);
    }
    before.iter().find(|q| (st(q) - st(&after[i])).abs() < SAME_STATION)
}

fn moved(a: Option<&Value>, b: &Value, key: &str) -> bool {
    match a.and_then(|a| num(a, key)) {
        Some(x) => num(b, key).is_none_or(|y| (x - y).abs() > 1e-9),
        None => num(b, key).is_some(),
    }
}

/// How an end is to be made whole after a write.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Settle {
    /// The next point takes the height the end's height and angle give it.
    Follow,
    /// The angle is read from the heights.
    Read,
    /// Nothing to do.
    Keep,
}

/// What a write did to one end (`after` against `before`, `None` for a track that had no heights).
fn settle_of(before: Option<&[Value]>, after: &[Value], end: &str) -> Settle {
    let n = after.len();
    let (e, k) = end_pair(n, end);
    if stated_angle(after, end).is_none() {
        return Settle::Read;
    }
    // A track new to the write, with an angle stated: as it came (a file brought in; end_angle_misfits asks).
    let Some(before) = before.filter(|b| b.len() >= 2) else {
        return if before.is_none() { Settle::Keep } else { Settle::Read };
    };
    let (be, _) = end_pair(before.len(), end);
    let (pe, pk) = (was(before, after, e), was(before, after, k));
    // The end is a point of its own now, or another than before: what it states comes from where it was made.
    let Some(pe) = pe else { return Settle::Read };
    if !std::ptr::eq(pe, &before[be]) {
        return Settle::Read;
    }
    if moved(Some(pe), &after[e], "angle") {
        return Settle::Follow;
    }
    match pk {
        None => Settle::Read,
        Some(pk) if moved(Some(pk), &after[k], "z") => Settle::Read,
        Some(pk) if moved(Some(pe), &after[e], "z") || moved(Some(pk), &after[k], "station") || moved(Some(pe), &after[e], "station") => Settle::Follow,
        _ => Settle::Keep,
    }
}

/// `heights` with the next point at `end` at the height its end's height and angle give it, or — where that
/// point is held (locked, depending on another) — the angle read from the heights.
fn follow(heights: &mut [Value], end: &str) {
    let n = heights.len();
    let (e, k) = end_pair(n, end);
    let Some(a) = stated_angle(heights, end) else { return read(heights, end) };
    if held(&heights[k]) {
        return read(heights, end);
    }
    let zk = z(&heights[e]) + grade_of(a) * (st(&heights[k]) - st(&heights[e]));
    if zk.is_finite() {
        heights[k] = set_z(&heights[k], zk);
    }
}

/// `heights` of two points with the angle `from` states at the other end too: one stretch, one gradient.
fn same_stretch(heights: &mut [Value], from: &str) {
    if heights.len() != 2 {
        return;
    }
    let (e, o) = end_pair(2, from);
    match num(&heights[e], "angle") {
        Some(a) => heights[o] = set_angle(&heights[o], a),
        None => read(heights, other_end(from)),
    }
}

/// `heights` with the angle at `end` read from them.
fn read(heights: &mut [Value], end: &str) {
    let (e, _) = end_pair(heights.len(), end);
    match end_angle(heights, end) {
        Some(a) => heights[e] = set_angle(&heights[e], a),
        None => heights[e] = strip(&heights[e], &["angle"]),
    }
}

/// A track's heights made whole after a write (decision 0019): the angle and the gradient change mark on its first
/// and last point only, and at each end the end's height and angle setting the next point's height — where the
/// write set the angle, or moved the end's height or a station; the angle read from the heights where the write set
/// the next point's height itself, made a new end, or the end states none. A track of two points has one gradient:
/// an angle written at one end sets the other end's height, a height written sets both angles. `before` the heights
/// before the write, or `None`.
pub fn settle_ends(before: Option<&[Value]>, after: &[Value]) -> Vec<Value> {
    let n = after.len();
    let mut h: Vec<Value> = after
        .iter()
        .enumerate()
        .map(|(i, p)| {
            if n >= 2 && (i == 0 || i == n - 1) {
                p.clone()
            } else {
                strip(p, &["angle", "kink"])
            }
        })
        .collect();
    if n < 2 {
        return h;
    }
    if n == 2 {
        let begin = settle_of(before, &h, "BEGIN");
        let end = settle_of(before, &h, "END");
        let stated = |h: &[Value], end: &str| stated_angle(h, end);
        let changed = |end: &str| {
            before.filter(|b| b.len() >= 2).is_some_and(|b| {
                let (be, _) = end_pair(b.len(), end);
                let (e, _) = end_pair(2, end);
                moved(Some(&b[be]), &h[e], "angle")
            })
        };
        let lead = if changed("BEGIN") && stated(&h, "BEGIN").is_some() {
            Some("BEGIN")
        } else if changed("END") && stated(&h, "END").is_some() {
            Some("END")
        } else {
            None
        };
        match lead {
            Some(l) if !held(&h[if l == "BEGIN" { 1 } else { 0 }]) => {
                follow(&mut h, l);
                same_stretch(&mut h, l);
            }
            _ if begin == Settle::Keep && end == Settle::Keep => {}
            _ => {
                read(&mut h, "BEGIN");
                read(&mut h, "END");
            }
        }
        return h;
    }
    for end in ["BEGIN", "END"] {
        match settle_of(before, &h, end) {
            Settle::Follow => follow(&mut h, end),
            Settle::Read => read(&mut h, end),
            Settle::Keep => {}
        }
    }
    h
}

/// An end whose stated angle and heights disagree: the track, the end, the angle it states and the one its heights
/// make, and how much higher the next point would lie at the angle stated [m].
#[derive(Clone, Debug)]
pub struct AngleMisfit {
    pub track_id: Value,
    pub name: Option<String>,
    pub end: &'static str,
    pub angle: f64,
    pub angle_of_heights: Option<f64>,
    pub dz: f64,
}

/// Every end of `tracks` whose stated angle would put the next point more than 0.5 mm off its height — what a file
/// brought in may say.
pub fn end_angle_misfits(tracks: &[Value]) -> Vec<AngleMisfit> {
    let mut out = Vec::new();
    for t in tracks {
        let h = list(t, "heights");
        if h.len() < 2 {
            continue;
        }
        for end in ["BEGIN", "END"] {
            let Some(a) = stated_angle(h, end) else { continue };
            let (e, k) = end_pair(h.len(), end);
            let zk = z(&h[e]) + grade_of(a) * (st(&h[k]) - st(&h[e]));
            let dz = zk - z(&h[k]);
            if dz.is_finite() && dz.abs() > HEIGHT_TOL {
                out.push(AngleMisfit {
                    track_id: t.get("id").cloned().unwrap_or(Value::Null),
                    name: text(t, "name").map(str::to_string),
                    end,
                    angle: a,
                    angle_of_heights: end_angle(h, end),
                    dz,
                });
            }
        }
    }
    out
}

/// `end_angle_misfits` as the JavaScript takes it.
pub fn end_angle_misfits_json(list: &[AngleMisfit]) -> Value {
    Value::Array(
        list.iter()
            .map(|m| {
                json!({
                    "trackId": m.track_id, "name": m.name, "end": m.end, "angle": number(m.angle),
                    "angleOfHeights": m.angle_of_heights.map(number), "dz": number(m.dz),
                })
            })
            .collect(),
    )
}

/// The heights of the tracks whose ends `which` names ([{ trackId, end }]) put right: `keep_angles` — the next
/// point takes the height the end's height and angle give it (where it is held, the angle is read instead) —, else
/// the angle read from the heights. trackId → heights, of the tracks that changed.
pub fn fit_end_angles(tracks: &[Value], which: &[Value], keep_angles: bool) -> Vec<(Value, Vec<Value>)> {
    let mut out: Vec<(Value, Vec<Value>)> = Vec::new();
    for t in tracks {
        let ends: Vec<&str> = ["BEGIN", "END"]
            .into_iter()
            .filter(|e| which.iter().any(|w| strict_eq(w.get("trackId"), t.get("id")) && text(w, "end") == Some(*e)))
            .collect();
        let h0 = list(t, "heights");
        if ends.is_empty() || h0.len() < 2 {
            continue;
        }
        let mut h = h0.to_vec();
        for end in &ends {
            if keep_angles {
                follow(&mut h, end);
                if h.len() == 2 {
                    same_stretch(&mut h, end);
                    break;
                }
            } else {
                read(&mut h, end);
            }
        }
        if h.as_slice() != h0 {
            out.push((t.get("id").cloned().unwrap_or(Value::Null), h));
        }
    }
    out
}

// ── Carrying a write across the joints ──────────────────────────────────────

/// Whether `a` says other than `b`: a height or station moved, or an angle stated otherwise — an angle only added
/// where none was stated, saying what the heights say, is no change.
fn differs(a: &[Value], b: &[Value]) -> bool {
    a.len() != b.len()
        || a.iter().zip(b).any(|(p, q)| {
            (z(p) - z(q)).abs() > 1e-9
                || (st(p) - st(q)).abs() > 1e-9
                || match (num(p, "angle"), num(q, "angle")) {
                    (Some(x), Some(y)) => (x - y).abs() > 1e-9,
                    (None, Some(_)) => true,
                    (Some(x), None) => {
                        let at = a.iter().position(|r| std::ptr::eq(r, p)).unwrap_or(0);
                        let end = if at == 0 { "BEGIN" } else { "END" };
                        end_angle(b, end).is_none_or(|y| (x - y).abs() > 1e-9)
                    }
                    (None, None) => false,
                }
        })
}

/// What the joints of the tracks `leaders` carry to the tracks joined to them
/// (decision 0019): every end met takes the leader's height; where the gradient
/// runs straight through and no change is marked on the joint, it takes the
/// leader's angle too. Its next point then takes the height its end's height and
/// angle give it — its station stays —, and where that next point is the other
/// end of a track of two points, the joints there are carried on in turn. A point
/// that is locked or depends on another stays (an end whose next point is held
/// has its angle read from the heights instead), and so does every track already
/// carried to or leading: the check says what is left apart. `given`
/// (trackId → heights) the heights just written, over the tracks' own.
/// trackId → heights, of the tracks that changed.
pub fn joint_grade_updates(tracks: &[Value], switches: &[Value], leaders: &[Value], given: &Value) -> Vec<(Value, Vec<Value>)> {
    let mut heights: Vec<(Value, Vec<Value>)> = Vec::new();
    let current = |heights: &Vec<(Value, Vec<Value>)>, t: &Value| -> Vec<Value> {
        heights
            .iter()
            .find(|(id, _)| strict_eq(Some(id), t.get("id")))
            .map(|(_, h)| h.clone())
            .or_else(|| given.get(js_string(t.get("id"))).and_then(Value::as_array).cloned())
            .unwrap_or_else(|| list(t, "heights").to_vec())
    };
    let mut fixed: HashSet<String> = leaders.iter().map(|l| js_string(Some(l))).collect();
    let mut queue: VecDeque<(&Value, &'static str)> = VecDeque::new();
    for l in leaders {
        if let Some(t) = tracks.iter().find(|t| strict_eq(t.get("id"), Some(l))) {
            queue.push_back((t, "BEGIN"));
            queue.push_back((t, "END"));
        }
    }
    while let Some((t, end)) = queue.pop_front() {
        let ht = current(&heights, t);
        let with_t = with(t, "heights", Value::Array(ht));
        let Some(it) = end_index(&with_t, end) else { continue };
        let ht = list(&with_t, "heights");
        let zt = z(&ht[it]);
        let u = outward(ht, end);
        // A turnout's branch leads nothing across its turnout: it follows the main route (decision 0021).
        let t_branch = is_branch_end(switches, t, end);
        for n in node_ends(tracks, switches, t, end) {
            let nid = js_string(n.track.get("id"));
            if fixed.contains(&nid) || (t_branch && n.switch.is_some() && !is_branch_end(switches, n.track, &n.end)) {
                continue;
            }
            let hn = current(&heights, n.track);
            let with_n = with(n.track, "heights", Value::Array(hn.clone()));
            let Some(i) = end_index(&with_n, &n.end) else { continue };
            if held(&hn[i]) {
                continue;
            }
            let kink = marked(ht.get(it)) || marked(hn.get(i));
            let mut next = hn.clone();
            next[i] = set_z(&next[i], zt);
            match (n.through && !kink, u) {
                // Running straight through: the leader's angle, stated, the next point following.
                (true, Some(u)) => {
                    next[i] = set_angle(&next[i], angle_of(if n.end == "BEGIN" { -u } else { u }));
                    follow(&mut next, &n.end);
                }
                // The height alone: the end keeps the angle it is set by, its next point going with it.
                _ => {
                    if let (Some(g), true) = (set_grade(&hn, &n.end), next.len() >= 2) {
                        let (e, k) = end_pair(next.len(), &n.end);
                        if held(&next[k]) {
                            read(&mut next, &n.end);
                        } else {
                            next[k] = set_z(&next[k], z(&next[e]) + g * (st(&next[k]) - st(&next[e])));
                        }
                    }
                }
            }
            if !differs(&next, &hn) {
                continue;
            }
            fixed.insert(nid);
            let two = next.len() == 2;
            if two {
                same_stretch(&mut next, &n.end);
            }
            match heights.iter_mut().find(|(id, _)| strict_eq(Some(id), n.track.get("id"))) {
                Some(slot) => slot.1 = next,
                None => heights.push((n.track.get("id").cloned().unwrap_or(Value::Null), next)),
            }
            // A track of two points carries the change on to what is joined at its other end.
            if two {
                queue.push_back((n.track, other_end(&n.end)));
            }
        }
    }
    heights
}

// ── The gradient run on over a joint ────────────────────────────────────────

/// A track's gradient run on into the tracks the gradient runs straight through to at its ends: the points of
/// each such track next to the joint (two at the most) put before or after its own, at the stations they lie at
/// from the joint; `before` and `after` how many, `through` whether each end has such a track.
#[derive(Clone, Debug)]
pub struct Joined {
    pub heights: Vec<Value>,
    pub before: usize,
    pub after: usize,
    pub through: [bool; 2],
}

/// `track`'s gradient run on over its joints, so that a vertical curve reaching over a joint — of a gradient change
/// marked on it, or of the next point beyond — is read on both tracks.
pub fn joined_heights(tracks: &[Value], switches: &[Value], track: &Value) -> Joined {
    let own = list(track, "heights").to_vec();
    let mut out = Joined {
        heights: own.clone(),
        before: 0,
        after: 0,
        through: [false, false],
    };
    if own.len() < 2 {
        return out;
    }
    let beyond = |end: &str| -> Vec<(f64, Value)> {
        if end_index(track, end).is_none() {
            return vec![];
        }
        let Some((other, oe)) = through_ends(tracks, switches, track, end).into_iter().next() else {
            return vec![];
        };
        let oh = list(other, "heights");
        let Some(oi) = end_index(other, &oe) else { return vec![] };
        let s0 = st(&oh[oi]);
        let picks: Vec<&Value> = if oe == "BEGIN" {
            oh.iter().skip(1).take(2).collect()
        } else {
            oh.iter().rev().skip(1).take(2).collect()
        };
        picks.into_iter().map(|p| ((st(p) - s0).abs(), p.clone())).collect()
    };
    let at = |p: &Value, s: f64| {
        let mut o = obj(p);
        for k in ["angle", "kink", "id", "depId", "depMode", "locked", "free"] {
            o.shift_remove(k);
        }
        o.insert("station".into(), number(s));
        Value::Object(o)
    };
    let s_begin = st(&own[0]);
    let s_end = st(&own[own.len() - 1]);
    let before: Vec<Value> = beyond("BEGIN").into_iter().rev().map(|(d, p)| at(&p, s_begin - d)).collect();
    let after: Vec<Value> = beyond("END").into_iter().map(|(d, p)| at(&p, s_end + d)).collect();
    out.through = [!before.is_empty(), !after.is_empty()];
    out.before = before.len();
    out.after = after.len();
    out.heights = before.into_iter().chain(own).chain(after).collect();
    out
}

/// `joined_heights` as the JavaScript takes it.
pub fn joined_json(j: &Joined) -> Value {
    json!({ "heights": j.heights, "before": j.before, "after": j.after, "through": { "BEGIN": j.through[0], "END": j.through[1] } })
}

/// The height a track is built at, at one of its stations: its gradient with the vertical curves, those reaching
/// over a joint from the track beyond included.
pub fn joined_height_at(joined: &Joined, station: f64) -> Option<f64> {
    gradient_at(&joined.heights, station)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn straight(id: &str, e0: f64, e1: f64, heights: Value) -> Value {
        json!({
            "id": id, "epsg": 25832,
            "elements": [{ "elementType": "straight", "length": e1 - e0, "bearing": 90.0, "startNode": [e0, 0.0], "endNode": [e1, 0.0] }],
            "heights": heights,
        })
    }

    fn of(up: &[(Value, Vec<Value>)], id: &str) -> Vec<Value> {
        up.iter().find(|(t, _)| *t == json!(id)).map(|(_, h)| h.clone()).unwrap()
    }

    #[test]
    fn the_angle_at_both_ends_rises_with_the_stations() {
        let t = straight(
            "a",
            0.0,
            100.0,
            json!([{ "station": 0, "z": 100 }, { "station": 50, "z": 100.5 }, { "station": 100, "z": 100.3 }]),
        );
        let h = list(&t, "heights");
        assert!((end_angle(h, "BEGIN").unwrap() - 0.01_f64.atan().to_degrees()).abs() < 1e-9);
        assert!((end_angle(h, "END").unwrap() + 0.004_f64.atan().to_degrees()).abs() < 1e-9);
    }

    #[test]
    fn a_joined_track_takes_the_height_and_the_angle_across_the_joint() {
        // a rises 10 ‰ to its end at 100 m; b goes on from there level, its next point 40 m on.
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let b = straight(
            "b",
            100.0,
            200.0,
            json!([{ "station": 0, "z": 101.2 }, { "station": 40, "z": 101.2 }, { "station": 100, "z": 101.2 }]),
        );
        let tracks = vec![a.clone(), b.clone()];
        let ends = track_ends(&tracks, &[], &a);
        let j = &ends[1].joints[0];
        assert_eq!(j.track_id, json!("b"));
        assert!(j.through);
        assert!((j.dz.unwrap() - 0.2).abs() < 1e-9);
        assert!((j.change.unwrap() + 0.01).abs() < 1e-12, "level after 10 ‰ up: −10 ‰");
        let up = joint_grade_updates(&tracks, &[], &[json!("a")], &Value::Null);
        let hb = of(&up, "b");
        assert_eq!(z(&hb[0]), 101.0);
        assert!((z(&hb[1]) - 101.4).abs() < 1e-9, "10 ‰ over 40 m");
        assert_eq!(st(&hb[1]), 40.0, "its station stays");
        assert!((num(&hb[0], "angle").unwrap() - 0.01_f64.atan().to_degrees()).abs() < 1e-9, "the angle stated");
        let after = vec![a.clone(), with(&b, "heights", Value::Array(hb.clone()))];
        let j = &track_ends(&after, &[], &a)[1].joints[0];
        assert!(j.dz.unwrap().abs() < HEIGHT_TOL && j.change.unwrap().abs() < GRADE_TOL);
    }

    #[test]
    fn a_track_facing_the_other_way_takes_the_gradient_turned_round() {
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let b = json!({
            "id": "b", "epsg": 25832,
            "elements": [{ "elementType": "straight", "length": 100.0, "bearing": 270.0, "startNode": [200.0, 0.0], "endNode": [100.0, 0.0] }],
            "heights": [{ "station": 0, "z": 99 }, { "station": 70, "z": 99 }, { "station": 100, "z": 99 }],
        });
        let up = joint_grade_updates(&[a.clone(), b.clone()], &[], &[json!("a")], &Value::Null);
        let hb = of(&up, "b");
        assert_eq!(z(&hb[2]), 101.0);
        assert!((z(&hb[1]) - 101.3).abs() < 1e-9, "{}", z(&hb[1]));
        assert!(num(&hb[2], "angle").unwrap() < 0.0, "falling with b's stations");
    }

    #[test]
    fn a_marked_change_takes_the_height_alone_and_a_locked_point_stays() {
        let a = straight(
            "a",
            0.0,
            100.0,
            json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101, "kink": true, "rv": 4000 }]),
        );
        let b = straight("b", 100.0, 200.0, json!([{ "station": 0, "z": 101.5 }, { "station": 100, "z": 101.5 }]));
        let up = joint_grade_updates(&[a.clone(), b.clone()], &[], &[json!("a")], &Value::Null);
        let hb = of(&up, "b");
        assert_eq!(z(&hb[0]), 101.0);
        assert_eq!(z(&hb[1]), 101.0, "level as it was: its next point follows by its own angle");
        let ends = track_ends(&[a.clone(), b.clone()], &[], &b);
        assert!(ends[0].joints[0].kink && ends[0].joints[0].rv == Some(4000.0));

        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let locked = straight(
            "b",
            100.0,
            200.0,
            json!([{ "station": 0, "z": 101, "locked": true }, { "station": 100, "z": 101 }]),
        );
        assert!(joint_grade_updates(&[a, locked], &[], &[json!("a")], &Value::Null).is_empty());
    }

    #[test]
    fn at_a_turnout_the_main_route_takes_the_angle_and_the_branch_the_height() {
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let m = straight(
            "m",
            100.0,
            200.0,
            json!([{ "station": 0, "z": 100 }, { "station": 50, "z": 100 }, { "station": 100, "z": 100 }]),
        );
        let b = json!({
            "id": "b", "epsg": 25832,
            "elements": [{ "elementType": "straight", "length": 100.0, "bearing": 80.0, "startNode": [100.0, 0.0], "endNode": [198.0, 17.0] }],
            "heights": [{ "station": 0, "z": 100 }, { "station": 50, "z": 100.25 }, { "station": 100, "z": 100.5 }],
        });
        let w = json!({ "switchId": "w", "kind": "switch", "ports": {
            "A": { "trackId": "a", "endpoint": "END" }, "B1": { "trackId": "b", "endpoint": "BEGIN" },
            "B2": { "trackId": "m", "endpoint": "BEGIN" } } });
        let tracks = vec![a.clone(), m, b];
        let switches = vec![w];
        let ends = node_ends(&tracks, &switches, &a, "END");
        assert_eq!(ends.len(), 2);
        assert!(ends.iter().find(|n| n.track["id"] == "m").unwrap().through);
        assert!(!ends.iter().find(|n| n.track["id"] == "b").unwrap().through);
        let up = joint_grade_updates(&tracks, &switches, &[json!("a")], &Value::Null);
        let hm = of(&up, "m");
        assert_eq!(z(&hm[0]), 101.0);
        assert!((z(&hm[1]) - 101.5).abs() < 1e-9, "10 ‰ on over the main route");
        let hb = of(&up, "b");
        assert_eq!(z(&hb[0]), 101.0);
        assert!((z(&hb[1]) - 101.25).abs() < 1e-9, "the branch keeps its own 5 ‰");
    }

    #[test]
    fn a_track_of_two_points_carries_the_gradient_on() {
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let b = straight("b", 100.0, 150.0, json!([{ "station": 0, "z": 101 }, { "station": 50, "z": 101 }]));
        let c = straight(
            "c",
            150.0,
            250.0,
            json!([{ "station": 0, "z": 101 }, { "station": 20, "z": 101 }, { "station": 100, "z": 101 }]),
        );
        let up = joint_grade_updates(&[a, b, c], &[], &[json!("a")], &Value::Null);
        assert!((z(&of(&up, "b")[1]) - 101.5).abs() < 1e-9);
        assert!((z(&of(&up, "c")[0]) - 101.5).abs() < 1e-9 && (z(&of(&up, "c")[1]) - 101.7).abs() < 1e-9);
    }

    #[test]
    fn the_heights_just_written_lead() {
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 101 }]));
        let b = straight(
            "b",
            100.0,
            200.0,
            json!([{ "station": 0, "z": 101 }, { "station": 50, "z": 101.5 }, { "station": 100, "z": 101.5 }]),
        );
        let given = json!({ "a": [{ "station": 0, "z": 100 }, { "station": 100, "z": 99 }] });
        let up = joint_grade_updates(&[a, b], &[], &[json!("a")], &given);
        let hb = of(&up, "b");
        assert_eq!(z(&hb[0]), 99.0);
        assert!((z(&hb[1]) - 98.5).abs() < 1e-9);
    }

    fn pts(v: Value) -> Vec<Value> {
        v.as_array().unwrap().clone()
    }

    #[test]
    fn the_end_sets_the_next_point_and_the_next_point_written_sets_the_angle() {
        let before = pts(json!([
            { "station": 0, "z": 100, "angle": 0.0 }, { "station": 40, "z": 100 }, { "station": 100, "z": 100, "angle": 0.0 }
        ]));
        // The angle written: the next point follows.
        let mut after = before.clone();
        after[0] = set_angle(&after[0], 0.01_f64.atan().to_degrees());
        let h = settle_ends(Some(&before), &after);
        assert!((z(&h[1]) - 100.4).abs() < 1e-9);
        // The end's height written: the next point goes with it.
        let mut after = before.clone();
        after[2] = set_z(&after[2], 100.2);
        let h = settle_ends(Some(&before), &after);
        assert!((z(&h[1]) - 100.2).abs() < 1e-9 && num(&h[2], "angle") == Some(0.0));
        // The next point's height written: the angles follow.
        let mut after = before.clone();
        after[1] = set_z(&after[1], 100.4);
        let h = settle_ends(Some(&before), &after);
        assert!((num(&h[0], "angle").unwrap() - 0.01_f64.atan().to_degrees()).abs() < 1e-9);
        assert!((num(&h[2], "angle").unwrap() + (0.4_f64 / 60.0).atan().to_degrees()).abs() < 1e-9);
        // A point added behind the end: the end is a new one, the old one inner — the angle is read, the old one's goes.
        let mut after = before.clone();
        after.push(json!({ "station": 120, "z": 101 }));
        let h = settle_ends(Some(&before), &after);
        assert!(h[2].get("angle").is_none() && (num(&h[3], "angle").unwrap() - 0.05_f64.atan().to_degrees()).abs() < 1e-9);
        // Without angles, they are read.
        let h = settle_ends(None, &pts(json!([{ "station": 0, "z": 100 }, { "station": 50, "z": 100.5 }])));
        assert!((num(&h[0], "angle").unwrap() - num(&h[1], "angle").unwrap()).abs() < 1e-12);
    }

    #[test]
    fn a_track_of_two_points_has_one_gradient() {
        let before = pts(json!([{ "station": 0, "z": 100, "angle": 0.0 }, { "station": 50, "z": 100, "angle": 0.0 }]));
        let mut after = before.clone();
        after[1] = set_angle(&after[1], 0.01_f64.atan().to_degrees());
        let h = settle_ends(Some(&before), &after);
        assert!((z(&h[0]) - 99.5).abs() < 1e-9, "the angle at the end sets the start's height");
        assert_eq!(num(&h[0], "angle"), num(&after[1], "angle"), "the angle typed, at both ends");
        // Settled again — as the store's pass after the write does —, it stays.
        assert_eq!(settle_ends(Some(&before), &h), h);
        // An angle that rounds the start's height stays as typed all the same.
        let mut odd = before.clone();
        odd[1] = set_angle(&odd[1], 0.3);
        let h = settle_ends(Some(&before), &odd);
        assert_eq!(num(&h[1], "angle"), Some(0.3));
        assert_eq!(settle_ends(Some(&before), &h), h);
        let mut after = before.clone();
        after[1] = set_z(&after[1], 100.5);
        let h = settle_ends(Some(&before), &after);
        assert_eq!(z(&h[0]), 100.0);
        assert!((num(&h[0], "angle").unwrap() - 0.01_f64.atan().to_degrees()).abs() < 1e-9);
    }

    #[test]
    fn an_angle_off_the_heights_is_found_and_put_right_either_way() {
        let t = straight(
            "a",
            0.0,
            100.0,
            json!([{ "station": 0, "z": 100, "angle": 0.5 }, { "station": 50, "z": 100 }, { "station": 100, "z": 100, "angle": 0.0 }]),
        );
        let found = end_angle_misfits(std::slice::from_ref(&t));
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].end, "BEGIN");
        assert!((found[0].dz - 50.0 * 0.5_f64.to_radians().tan()).abs() < 1e-9);
        let which = vec![json!({ "trackId": "a", "end": "BEGIN" })];
        let kept = fit_end_angles(std::slice::from_ref(&t), &which, true);
        assert!((z(&kept[0].1[1]) - round_height(100.0 + 50.0 * 0.5_f64.to_radians().tan())).abs() < 1e-9);
        let read = fit_end_angles(std::slice::from_ref(&t), &which, false);
        assert_eq!(num(&read[0].1[0], "angle"), Some(0.0));
        assert!(end_angle_misfits(&[with(&t, "heights", Value::Array(read[0].1.clone()))]).is_empty());
    }

    #[test]
    fn a_curve_beside_the_joint_reaches_over_it() {
        // a level to its end; b rises 10 ‰ from 19.54 m on, the change rounded with 5000 m: tangent 25 m.
        let a = straight("a", 0.0, 100.0, json!([{ "station": 0, "z": 100 }, { "station": 100, "z": 100 }]));
        let b = straight(
            "b",
            100.0,
            200.0,
            json!([{ "station": 0, "z": 100 }, { "station": 19.54, "z": 100, "rv": 5000 }, { "station": 100, "z": 100.8046 }]),
        );
        let tracks = vec![a.clone(), b.clone()];
        let j = joined_heights(&tracks, &[], &a);
        assert_eq!((j.before, j.after), (0, 2));
        assert!((st(&j.heights[2]) - 119.54).abs() < 1e-9);
        // 5.46 m before a's end the curve starts: at its end a lies (x+t)²·Δg/4t = 19.54…
        let t = 5000.0 * 0.01 / 2.0;
        let x: f64 = 100.0 - 119.54;
        let want = 100.0 + (x + t).powi(2) * 0.01 / (4.0 * t);
        assert!((joined_height_at(&j, 100.0).unwrap() - want).abs() < 1e-9);
        assert_eq!(joined_height_at(&j, 90.0), Some(100.0));
        let jb = joined_heights(&tracks, &[], &b);
        assert!((joined_height_at(&jb, 0.0).unwrap() - want).abs() < 1e-9, "the same height from b");
        let ends = track_ends(&tracks, &[], &a);
        let next = ends[1].joints[0].next.as_ref().unwrap();
        assert!((next.distance - 19.54).abs() < 1e-9 && next.rv == Some(5000.0));
        assert!((next.over - (t - 19.54)).abs() < 1e-9);
        assert!((next.change.unwrap() - 0.01).abs() < 1e-9, "10 ‰ more, walking away from the joint");
    }
}
