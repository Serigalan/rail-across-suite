// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A turnout in the vertical alignment (`switchGradient.js`): its couplings —
//! the sleeper grid from WA to the ldS and the plane it spans, which a point
//! depending on another "as an ldS" reads (`plane_from`, `lds_lift`) —, the
//! stretches the Höhenplan treats as the turnout (HP.AR.06, HP.AR.07), and the
//! height a track is built at. The branch follows the main route from WA to the
//! ldS (decision 0021, `turnout_gradient_updates`): the main route — the track
//! it was laid on — keeps its own gradient, a change within the turnout
//! included, and the branch carries every point of it there, lifted by the
//! cant over the distance between the two; between the two ldS of a crossover
//! the heights are worked out anew in `turnout_area`.

use std::collections::HashSet;

use rail_across_js::{get, js_round, js_string, number, strict_eq};
use rail_across_track::cross_section::{RUNNING_CIRCLE_DISTANCE, section_at_station};
use rail_across_track::heights::gradient_at;
use rail_across_track::joints::{joined_height_at, joined_heights, node_ends};
use rail_across_track::platforms::point_at_station;
use rail_across_track::switch_model::{port_track, turnout_line_port};
use serde_json::{Value, json};

use crate::sleepers::{Frame, Sleeper, SleeperOptions, main_route_length, route_from, sleeper_offsets, sleeper_through, switch_lds, turnout_sleepers};

pub const STATION_TOL: f64 = 0.01;
pub const Z_TOL: f64 = 0.00005;

pub fn round_mm(x: f64) -> f64 {
    js_round(x * 1000.0) / 1000.0
}

fn heights(track: &Value) -> &[Value] {
    get(track, "heights").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

/// How far from WA the body reaches (`ldsFromToe`).
pub fn lds_from_toe(tracks: &[Value], sw: &Value, o: &SleeperOptions) -> Option<f64> {
    let main = route_from(tracks, sw, turnout_line_port(sw));
    let we = main.map(|m| main_route_length(&m.track, sw)).unwrap_or(0.0);
    if !(we > 0.0) {
        return None;
    }
    Some(we + switch_lds(sw, o.form_of).unwrap_or(0.0))
}

fn slope_at(heights: &[Value], station: f64) -> f64 {
    let h = 0.05;
    match (gradient_at(heights, station - h), gradient_at(heights, station + h)) {
        (Some(a), Some(b)) => (b - a) / (2.0 * h),
        _ => 0.0,
    }
}

fn cant_at(track: &Value, station: f64) -> f64 {
    section_at_station(track, station).get("cant").and_then(Value::as_f64).unwrap_or(0.0)
}

/// How a turnout couples its branch to its main route (`switchCoupling`).
pub struct Coupling {
    pub sw: Value,
    pub frame: Frame,
    pub lds_sleeper: Sleeper,
    pub offset: f64,
    pub cant: f64,
    pub reach: (f64, f64),
    pub end: (f64, f64),
}

impl Coupling {
    pub fn to_json(&self) -> Value {
        let mut o = self.frame.to_json();
        o["sw"] = self.sw.clone();
        // The JavaScript keeps the main route's cant on the ldS sleeper once read (cantOn).
        let mut lds = self.lds_sleeper.to_json();
        lds["cant"] = number(self.cant);
        if let Some(last) = o["sleepers"].as_array_mut().and_then(|s| s.last_mut()) {
            last["cant"] = number(self.cant);
        }
        o["ldsSleeper"] = lds;
        o["offset"] = number(self.offset);
        o["cant"] = number(self.cant);
        o["reach"] = json!({ "main": number(self.reach.0), "branch": number(self.reach.1) });
        o["end"] = json!({ "main": number(self.end.0), "branch": number(self.end.1) });
        o
    }
    fn side(&self, main: bool) -> &crate::sleepers::RouteFrom {
        if main { &self.frame.main } else { &self.frame.branch }
    }
}

pub fn switch_coupling(tracks: &[Value], sw: &Value, o: &SleeperOptions) -> Option<Coupling> {
    let opts = SleeperOptions {
        form_of: o.form_of,
        rail: o.rail.clone(),
        lds_unknown: Some(0.0),
    };
    let frame = turnout_sleepers(tracks, sw, &opts)?;
    let lds = *frame.sleepers.last()?;
    let cant = cant_at(&frame.main.track, lds.main);
    let reach = (frame.lds, frame.lds_branch_distance);
    Some(Coupling {
        sw: sw.clone(),
        offset: lds.y,
        cant,
        lds_sleeper: lds,
        reach,
        end: reach,
        frame,
    })
}

fn couplings_of(tracks: &[Value], switches: &[Value], o: &SleeperOptions) -> Vec<Coupling> {
    let mut cs: Vec<Coupling> = switches.iter().filter_map(|sw| switch_coupling(tracks, sw, o)).collect();
    // On each track, in the order first met: (coupling, main side?).
    let mut on_track: Vec<(String, Vec<(usize, bool)>)> = Vec::new();
    for (i, c) in cs.iter().enumerate() {
        for main in [true, false] {
            let id = js_string(c.side(main).track.get("id"));
            match on_track.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1.push((i, main)),
                None => on_track.push((id, vec![(i, main)])),
            }
        }
    }
    for (_, entries) in &on_track {
        for (i, &(c1, s1)) in entries.iter().enumerate() {
            for &(c2, s2) in &entries[i + 1..] {
                if cs[c1].side(s1).sense == cs[c2].side(s2).sense {
                    continue;
                }
                let l = cs[c1].side(s1).length;
                let r = |c: &Coupling, main: bool| if main { c.reach.0 } else { c.reach.1 };
                let (r1, r2) = (r(&cs[c1], s1), r(&cs[c2], s2));
                if r1 + r2 <= l {
                    continue;
                }
                let split = (r1 + l - r2) / 2.0;
                let set = |c: &mut Coupling, main: bool, v: f64| if main { c.end.0 = v } else { c.end.1 = v };
                set(&mut cs[c1], s1, split);
                set(&mut cs[c2], s2, l - split);
            }
        }
    }
    cs
}

/// Every coupling a project's turnouts make (`switchCouplings`).
pub fn switch_couplings(tracks: &[Value], switches: &[Value], o: &SleeperOptions) -> Vec<Coupling> {
    couplings_of(tracks, switches, o)
}

/// The coupling of one turnout, with the stretch it owns (`couplingOf`).
pub fn coupling_of(tracks: &[Value], switches: &[Value], sw: &Value, o: &SleeperOptions) -> Option<Coupling> {
    let own = switch_coupling(tracks, sw, o)?;
    let ids: HashSet<String> = [js_string(own.frame.main.track.get("id")), js_string(own.frame.branch.track.get("id"))]
        .into_iter()
        .collect();
    let near: Vec<Value> = switches
        .iter()
        .filter(|s| {
            strict_eq(s.get("switchId"), sw.get("switchId"))
                || ["B1", "B2"]
                    .iter()
                    .any(|p| port_track(s, p).is_some_and(|id| ids.contains(&js_string(Some(id)))))
        })
        .cloned()
        .collect();
    couplings_of(tracks, &near, o)
        .into_iter()
        .find(|c| strict_eq(c.sw.get("switchId"), sw.get("switchId")))
}

/// How far the branch lies above the main route on the ldS sleeper (`ldsLift`).
pub fn lds_lift(c: &Coupling, main_heights: &[Value]) -> f64 {
    let sl = &c.lds_sleeper;
    slope_at(main_heights, sl.main) * sl.a + (c.cant / RUNNING_CIRCLE_DISTANCE) * sl.y
}

/// `lds_lift` of a coupling as `Coupling::to_json` writes it — its ldS
/// sleeper's `main`, `a` and `y`, and its `cant` — on the main route's heights.
pub fn lds_lift_json(c: &Value, main_heights: &[Value]) -> Option<f64> {
    let sl = &c["ldsSleeper"];
    let (main, a, y, cant) = (sl["main"].as_f64()?, sl["a"].as_f64()?, sl["y"].as_f64()?, c["cant"].as_f64().unwrap_or(0.0));
    Some(slope_at(main_heights, main) * a + (cant / RUNNING_CIRCLE_DISTANCE) * y)
}

/// The height a point takes from one it depends on "as an ldS" (`planeFrom`).
pub fn plane_from(src: &Value, src_station: f64, z_src: Option<f64>, dst: &Value, dst_station: f64) -> Option<f64> {
    let (p, pb) = point_at_station(src, src_station)?;
    let (q, _) = point_at_station(dst, dst_station)?;
    let z_src = z_src?;
    let b = pb * std::f64::consts::PI / 180.0;
    let y = b.sin() * (q.n - p.n) - b.cos() * (q.e - p.e);
    Some(z_src + (cant_at(src, src_station) / RUNNING_CIRCLE_DISTANCE) * y)
}

/// Height of a coupled branch at one of its stations (`branchPlaneHeight`).
pub fn branch_plane_height(c: &Coupling, station: f64) -> Option<f64> {
    let (p, main_st, branch_st) = sleeper_through(&c.frame, "branch", station)?;
    let main = &c.frame.main.track;
    let z_p = gradient_at(heights(main), main_st)?;
    let _ = p;
    let (a, y) = sleeper_offsets(&c.frame.main, &c.frame.branch, main_st, branch_st)?;
    Some(z_p + slope_at(heights(main), main_st) * a + (cant_at(main, main_st) / RUNNING_CIRCLE_DISTANCE) * y)
}

/// The height a track is built at (`trackHeightAt`): its gradient with the vertical curves, those reaching over a
/// joint from the track the gradient runs on into included (decision 0019). A turnout's branch is built at its
/// gradient too, which the turnout holds in the main route's sleeper plane from WA to the ldS (decision 0021).
pub fn track_height_at(tracks: &[Value], switches: &[Value], track: &Value, station: f64, _o: &SleeperOptions) -> Option<f64> {
    joined_height_at(&joined_heights(tracks, switches, track), station)
}

/// The stretches `(from, to)` of a track where it is a turnout's branch,
/// toe to the ldS sleeper: the main route's sleepers carry it there.
pub fn branch_spans(couplings: &[Coupling], track: &Value) -> Vec<(f64, f64)> {
    couplings
        .iter()
        .filter(|c| strict_eq(c.frame.branch.track.get("id"), track.get("id")))
        .map(|c| {
            let (a, b) = (c.frame.branch.station(0.0), c.frame.lds_branch);
            (a.min(b), a.max(b))
        })
        .collect()
}

/// What trackHeightAt needs of a project for one track (`heightContext`): the track, the tracks its gradient runs
/// on into at its ends, and the switches and links it meets them at.
pub fn height_context(tracks: &[Value], switches: &[Value], track: &Value, _o: &SleeperOptions) -> Value {
    let mut out = vec![track.clone()];
    let mut via: Vec<Value> = Vec::new();
    for end in ["BEGIN", "END"] {
        for n in node_ends(tracks, switches, track, end).into_iter().filter(|n| n.through) {
            if !out.iter().any(|t| strict_eq(t.get("id"), n.track.get("id"))) {
                out.push(n.track.clone());
            }
            if let Some(sw) = n.switch.filter(|sw| !via.iter().any(|v| strict_eq(v.get("switchId"), sw.get("switchId")))) {
                via.push(sw.clone());
            }
        }
    }
    json!({ "tracks": out, "switches": via })
}

fn ordered(a: f64, b: f64) -> Value {
    json!({ "from": number(a.min(b)), "to": number(a.max(b)) })
}

/// The stretches of a track the Höhenplan treats as the turnout (`switchBodySpans`).
pub fn switch_body_spans(tracks: &[Value], switches: &[Value], track: &Value, o: &SleeperOptions) -> Vec<Value> {
    let mut spans = Vec::new();
    let mut covered: HashSet<String> = HashSet::new();
    let tid = track.get("id");
    for sw in switches {
        let Some(c) = switch_coupling(tracks, sw, o) else { continue };
        if strict_eq(c.frame.main.track.get("id"), tid) {
            spans.push(ordered(c.frame.main.station(0.0), c.frame.lds_main));
            covered.insert(js_string(sw.get("switchId")));
        } else if strict_eq(c.frame.branch.track.get("id"), tid) {
            spans.push(ordered(c.frame.branch.station(0.0), c.frame.lds_branch));
            covered.insert(js_string(sw.get("switchId")));
        }
    }
    let mut start = 0.0;
    let mut open: Option<(String, f64, f64)> = None;
    for el in track.get("elements").and_then(Value::as_array).into_iter().flatten() {
        let end = start + get(el, "length").and_then(Value::as_f64).unwrap_or(0.0);
        let id = get(el, "switchId").map(|v| js_string(Some(v))).filter(|id| !covered.contains(id));
        match (&mut open, id) {
            (Some(o), Some(id)) if o.0 == id => o.2 = end,
            (_, id) => {
                if let Some(o) = open.take() {
                    spans.push(json!({ "from": number(o.1), "to": number(o.2) }));
                }
                open = id.map(|id| (id, start, end));
            }
        }
        start = end;
    }
    if let Some(o) = open {
        spans.push(json!({ "from": number(o.1), "to": number(o.2) }));
    }
    spans
}

// ── What a turnout holds of its branch (decision 0021) ───────────────────────

fn round_height(z: f64) -> f64 {
    js_round(z * 10000.0) / 10000.0
}

fn point_station(p: &Value) -> f64 {
    get(p, "station").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn point_held(p: &Value) -> bool {
    get(p, "locked").and_then(Value::as_bool).unwrap_or(false) || get(p, "depId").is_some_and(|v| !v.is_null())
}

/// The stretch of a turnout's branch it holds: its stations at WA and at the
/// ldS (where two turnouts hold one track from both ends and their ldS would
/// overlap, where their stretches meet), and the heights there in the plane the
/// main route's sleepers span; between them every point of the main route,
/// mirrored onto the branch (`Mirrored`).
struct Held {
    wa: f64,
    lds: f64,
    z_wa: f64,
    z_lds: f64,
    inner: Vec<Mirrored>,
}

/// A point of the main route between WA and the ldS as the branch carries it:
/// where the main route's normal through it meets the branch, its height
/// lifted by the cant over the distance between the two (`plane_from`: the
/// same height without cant), its vertical curve's radius the same.
struct Mirrored {
    station: f64,
    z: f64,
    rv: Option<f64>,
}

/// The main route's points between WA and its ldS (`reach`, from WA) mirrored onto the branch.
fn mirrored(c: &Coupling, reach: f64) -> Vec<Mirrored> {
    let (m, b) = (&c.frame.main, &c.frame.branch);
    let mut out = Vec::new();
    for p in heights(&m.track) {
        let s = point_station(p);
        let d = m.distance(s);
        let Some(z) = get(p, "z").and_then(Value::as_f64) else { continue };
        if !(d > STATION_TOL && d <= reach + STATION_TOL) {
            continue;
        }
        let Some(pose) = m.pose(d) else { continue };
        let Some(db) = crate::sleepers::route_cut(b, pose.p, pose.t, d) else {
            continue;
        };
        let station = b.station(db);
        let Some(zb) = plane_from(&m.track, s, Some(z), &b.track, station) else {
            continue;
        };
        let rv = get(p, "rv").and_then(Value::as_f64).filter(|r| *r > 0.0);
        out.push(Mirrored {
            station,
            z: round_height(zb),
            rv,
        });
    }
    out
}

fn held_of(c: &Coupling) -> Option<Held> {
    let main = &c.frame.main.track;
    if heights(main).len() < 2 {
        return None;
    }
    let b = &c.frame.branch;
    let (wa, lds) = (b.station(0.0), b.station(c.end.1.min(c.frame.lds_branch_distance)));
    let main_wa = gradient_at(heights(main), c.frame.main.station(0.0))?;
    let z_wa = branch_plane_height(c, wa).unwrap_or(main_wa);
    let z_lds = branch_plane_height(c, lds)?;
    let inner = mirrored(c, c.end.0.min(c.frame.lds));
    (z_wa.is_finite() && z_lds.is_finite() && (lds - wa).abs() > STATION_TOL).then_some(Held {
        wa,
        lds,
        z_wa: round_height(z_wa),
        z_lds: round_height(z_lds),
        inner,
    })
}

/// A branch's heights with the stretch `h` holds put in: the points between WA
/// and the ldS gone — but one that is locked or depends on another —, a point
/// at each of the two in the plane and one for each point of the main route
/// between them (`Mirrored`, keeping the id of the one it replaces); the angle
/// at an end read again.
fn put_held(own: &[Value], h: &Held) -> Vec<Value> {
    let (lo, hi) = (h.wa.min(h.lds), h.wa.max(h.lds));
    let at_end = |s: f64| (s - h.wa).abs() <= STATION_TOL || (s - h.lds).abs() <= STATION_TOL;
    let keep = |p: &Value| {
        let s = point_station(p);
        point_held(p) || s < lo - STATION_TOL || s > hi + STATION_TOL || at_end(s)
    };
    let gone: Vec<&Value> = own.iter().filter(|p| !keep(p)).collect();
    let mut out: Vec<Value> = own.iter().filter(|p| keep(p)).cloned().collect();
    for (s, z) in [(h.wa, h.z_wa), (h.lds, h.z_lds)] {
        match out.iter_mut().find(|p| (point_station(p) - s).abs() <= STATION_TOL) {
            Some(p) if point_held(p) => {}
            Some(p) => p["z"] = number(z),
            None => out.push(json!({ "station": number(js_round(s * 1e6) / 1e6), "z": number(z) })),
        }
    }
    for m in &h.inner {
        if m.station < lo - STATION_TOL || m.station > hi + STATION_TOL || (m.station - h.wa).abs() <= STATION_TOL {
            continue;
        }
        let near = |p: &Value| (point_station(p) - m.station).abs() <= STATION_TOL;
        if (m.station - h.lds).abs() <= STATION_TOL {
            // On the ldS the plane gives the height; the curve is the main route's.
            if let Some(p) = out.iter_mut().find(|p| near(p) && !point_held(p)) {
                set_rv(p, m.rv);
            }
            continue;
        }
        if out.iter().any(near) {
            continue; // a point locked or depending on another stays
        }
        let mut p = json!({ "station": number(js_round(m.station * 1e6) / 1e6), "z": number(m.z) });
        set_rv(&mut p, m.rv);
        if let Some(id) = gone.iter().find(|q| near(q)).and_then(|q| q.get("id")) {
            p["id"] = id.clone();
        }
        out.push(p);
    }
    out.sort_by(|a, b| point_station(a).total_cmp(&point_station(b)));
    // An end's angle as its heights now give it.
    let n = out.len();
    if n >= 2 {
        for (i, end) in [(0usize, "BEGIN"), (n - 1, "END")] {
            if out[i].get("angle").is_some()
                && let Some(a) = rail_across_track::joints::end_angle(&out, end)
            {
                out[i]["angle"] = number(a);
            }
        }
    }
    out
}

fn set_rv(p: &mut Value, rv: Option<f64>) {
    let Some(o) = p.as_object_mut() else { return };
    o.remove("la");
    match rv {
        Some(r) => {
            o.insert("rv".into(), number(r));
        }
        None => {
            o.remove("rv");
        }
    }
}

/// What the turnouts hold of their branches (decision 0021): the branch
/// follows the main route — the track the turnout was laid on — from WA to the
/// ldS: its points there go, a point at WA and one on the ldS take the heights
/// of the plane the main route's sleepers span, and every point of the main
/// route between them stands on the branch too — the same height and vertical
/// curve without cant, lifted by the cant over the distance between the two
/// tracks with it. A gradient change in a turnout is one in both its routes. A branch without a gradient gets one only where turnouts hold it
/// at both ends (the track between the two turnouts of a crossover). `only`
/// (track ids) limits it to the turnouts on those tracks, where given. trackId
/// → heights, of the branches that change.
pub fn turnout_gradient_updates(tracks: &[Value], switches: &[Value], only: Option<&[String]>, o: &SleeperOptions) -> Vec<(Value, Vec<Value>)> {
    let touches = |sw: &Value| {
        only.is_none_or(|ids| {
            ["A", "B1", "B2"]
                .iter()
                .any(|p| port_track(sw, p).is_some_and(|id| ids.contains(&js_string(Some(id)))))
        })
    };
    let near: Vec<Value> = switches.iter().filter(|sw| touches(sw)).cloned().collect();
    if near.is_empty() {
        return Vec::new();
    }
    let mut by_branch: Vec<(String, Vec<Held>)> = Vec::new();
    for c in couplings_of(tracks, &near, o) {
        let Some(h) = held_of(&c) else { continue };
        let id = js_string(c.frame.branch.track.get("id"));
        match by_branch.iter_mut().find(|(b, _)| *b == id) {
            Some(e) => e.1.push(h),
            None => by_branch.push((id, vec![h])),
        }
    }
    let mut out = Vec::new();
    for (id, held) in by_branch {
        let Some(track) = tracks.iter().find(|t| js_string(t.get("id")) == id) else {
            continue;
        };
        let own = heights(track);
        if own.len() < 2 && held.len() < 2 {
            continue;
        }
        let mut next = own.to_vec();
        for h in &held {
            next = put_held(&next, h);
        }
        let same = next.len() == own.len()
            && next.iter().zip(own).all(|(a, b)| {
                (point_station(a) - point_station(b)).abs() < 1e-9
                    && (get(a, "z").and_then(Value::as_f64).unwrap_or(f64::NAN) - get(b, "z").and_then(Value::as_f64).unwrap_or(f64::NAN)).abs() < 1e-9
                    && get(a, "angle").and_then(Value::as_f64).map(|x| (x * 1e9).round()) == get(b, "angle").and_then(Value::as_f64).map(|x| (x * 1e9).round())
                    && get(a, "rv").and_then(Value::as_f64) == get(b, "rv").and_then(Value::as_f64)
                    && get(a, "id") == get(b, "id")
            });
        if !same {
            out.push((track.get("id").cloned().unwrap_or(Value::Null), next));
        }
    }
    out
}

/// The stretches of a track its turnouts hold (decision 0021): `(from, to)`, WA to the ldS of each turnout whose
/// branch it is.
pub fn turnout_held_spans(tracks: &[Value], switches: &[Value], track: &Value, o: &SleeperOptions) -> Vec<(f64, f64)> {
    let tid = track.get("id");
    let near: Vec<Value> = switches
        .iter()
        .filter(|sw| ["B1", "B2"].iter().any(|p| port_track(sw, p).is_some_and(|id| strict_eq(Some(id), tid))))
        .cloned()
        .collect();
    couplings_of(tracks, &near, o)
        .iter()
        .filter(|c| strict_eq(c.frame.branch.track.get("id"), tid))
        .filter_map(|c| {
            let b = &c.frame.branch;
            let (a, l) = (b.station(0.0), b.station(c.end.1.min(c.frame.lds_branch_distance)));
            (a.is_finite() && l.is_finite()).then_some((a.min(l), a.max(l)))
        })
        .collect()
}

/// What lies between the two ldS of a track two turnouts hold from both ends
/// (decision 0021): its stations, the gradient between them as the heights
/// give it [‰], and the gradient change at each ldS [‰] — said, as it may be
/// steep where the two main routes lie apart in height.
pub fn lds_stretch(tracks: &[Value], switches: &[Value], track: &Value, o: &SleeperOptions) -> Option<Value> {
    let spans = turnout_held_spans(tracks, switches, track, o);
    if spans.len() != 2 {
        return None;
    }
    let hs = heights(track);
    let len: f64 = track
        .get("elements")
        .and_then(Value::as_array)
        .map(|es| es.iter().map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0)).sum())
        .unwrap_or(0.0);
    // The span at the track's beginning ends at its ldS, the other starts at its own.
    let (first, second) = if spans[0].0 <= spans[1].0 {
        (spans[0], spans[1])
    } else {
        (spans[1], spans[0])
    };
    let (a, b) = (first.1, second.0);
    if !(b > a + STATION_TOL) || hs.len() < 2 || len <= 0.0 {
        return None;
    }
    let slope = |s0: f64, s1: f64| -> Option<f64> { Some((gradient_at(hs, s1)? - gradient_at(hs, s0)?) / (s1 - s0) * 1000.0) };
    let h: f64 = 0.05;
    let g = slope(a, b)?;
    let before = slope(a - h.min(a), a)?;
    let after = slope(b, (b + h).min(len))?;
    Some(json!({
        "from": number(a), "to": number(b), "grade": number(g),
        "changeAtFrom": number(g - before), "changeAtTo": number(after - g),
    }))
}
