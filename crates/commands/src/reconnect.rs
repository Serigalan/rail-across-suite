// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Reconnecting existing elements: a stretch taken out and its neighbours
//! joined again by the splice construction (`reconnect.js`).

use rail_across_geom::element::{Utm, end_point_curved, end_point_straight, node_utm, resolve_end_bearing};
use rail_across_geom::kind::{is_arc, is_straight, is_transition};
use rail_across_geom::transition::{is_bloss, sample_transition};
use rail_across_js::{Object, get, js_number, js_round, number, truthy};
use rail_across_rules::cant::{auto_cant_model, cant_sign};
use rail_across_rules::element_length::min_element_length;
use rail_across_track::heights::height_at;
use rail_across_track::model::{rebuild_coords, track_label};
use serde_json::{Value, json};

use crate::splice::{pick_runs, picks_at_speed, splice_from_answer};

pub const AXIS_SPACING: f64 = 0.01;

fn f(v: &Value, k: &str) -> Option<f64> {
    get(v, k).and_then(Value::as_f64)
}

fn els(t: &Value) -> &[Value] {
    t.get("elements").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn length_of(es: &[Value]) -> f64 {
    es.iter().map(|e| f(e, "length").unwrap_or(0.0)).sum()
}

fn in_switch(el: &Value) -> bool {
    get(el, "switchId").is_some() || el.get("switchBranch") == Some(&json!(true))
}

/// The stretch two clicks choose (`reconnectRange`).
pub fn reconnect_range(track: &Value, a: usize, b: usize) -> Value {
    let es = els(track);
    if es.get(a).is_none() || es.get(b).is_none() {
        return json!({ "error": "reconnect_error_pick" });
    }
    let (mut from, mut to) = (a.min(b), a.max(b));
    // Two straights clicked: they stay, shortened or lengthened on their lines, and what lies between them is
    // replaced — by one arc or several (decision 0024).
    let plain = |i: usize| is_straight(&es[i]) && !in_switch(&es[i]);
    if to >= from + 2 && plain(from) && plain(to) {
        if es[from + 1..to].iter().any(in_switch) {
            return json!({ "error": "reconnect_error_switch" });
        }
        // The curve beyond each straight may be adjusted with it, so that the straight turns.
        let side = |idx: usize, away: isize| {
            let mut out = json!({ "idx": idx, "fixed": false });
            let can = line_adjustable(es, idx, away);
            if !can.is_null() {
                out["adjustable"] = can;
            }
            out
        };
        return json!({ "from": from + 1, "to": to - 1, "dep": side(from, -1), "arr": side(to, 1), "widened": [], "straights": true });
    }
    let mut widened = Vec::new();
    while from > 0 && is_transition(&es[from - 1]) && !in_switch(&es[from - 1]) {
        from -= 1;
        widened.push(from);
    }
    while to < es.len() - 1 && is_transition(&es[to + 1]) && !in_switch(&es[to + 1]) {
        to += 1;
        widened.push(to);
    }
    if es[from..=to].iter().any(in_switch) {
        return json!({ "error": "reconnect_error_switch" });
    }
    if from == 0 || to == es.len() - 1 {
        return json!({ "error": "reconnect_error_open_end" });
    }
    let side = |idx: usize, beyond: Option<usize>| {
        let fixed = in_switch(&es[idx]) || is_transition(&es[idx]);
        let mut out = json!({ "idx": idx, "fixed": fixed });
        let can = if fixed { Value::Null } else { adjustable(es, idx, beyond) };
        if !can.is_null() {
            out["adjustable"] = can;
        }
        out
    };
    widened.sort_unstable();
    json!({ "from": from, "to": to, "dep": side(from - 1, from.checked_sub(2)), "arr": side(to + 1, Some(to + 2)), "widened": widened })
}

/// Whether the neighbour at `idx` may be adjusted with the stretch ("Angrenzende
/// Elemente anpassen"): an arc of no switch, its radius free, its outer end
/// staying — or, where a transition of no switch leads into it from `beyond`,
/// that transition's far end, its length free. {transition: index | null,
/// radius} or null.
fn adjustable(es: &[Value], idx: usize, beyond: Option<usize>) -> Value {
    let el = &es[idx];
    if !is_arc(el) || in_switch(el) {
        return Value::Null;
    }
    let transition = match beyond.and_then(|i| es.get(i).map(|b| (i, b))) {
        Some((_, b)) if is_transition(b) && in_switch(b) => return Value::Null,
        Some((i, b)) if is_transition(b) => json!(i),
        _ => Value::Null,
    };
    json!({ "transition": transition, "radius": get(el, "radius").cloned().unwrap_or(Value::Null) })
}

/// Whether the curve beyond the straight at `idx` (`away` −1 before it, +1
/// after it) may be adjusted with the stretch, so that the straight turns:
/// an arc of no switch there, directly or after a transition of no switch,
/// and a transition of no switch leading into it from the far side, if any —
/// its far end (or the arc's) staying. {elements: indices in track order,
/// arc, transition: the far one | null, inner: the one at the straight | null,
/// radius} or null.
fn line_adjustable(es: &[Value], idx: usize, away: isize) -> Value {
    let at = |i: usize| i.checked_add_signed(away).filter(|j| *j < es.len());
    let plain = |i: usize, f: fn(&Value) -> bool| f(&es[i]) && !in_switch(&es[i]);
    let Some(mut i) = at(idx) else { return Value::Null };
    let mut inner = None;
    if is_transition(&es[i]) {
        if in_switch(&es[i]) {
            return Value::Null;
        }
        inner = Some(i);
        let Some(j) = at(i) else { return Value::Null };
        i = j;
    }
    if !plain(i, is_arc) {
        return Value::Null;
    }
    let arc = i;
    let far = match at(arc) {
        Some(j) if is_transition(&es[j]) && in_switch(&es[j]) => return Value::Null,
        Some(j) if is_transition(&es[j]) => Some(j),
        _ => None,
    };
    let mut elements: Vec<usize> = [far, Some(arc), inner].into_iter().flatten().collect();
    elements.sort_unstable();
    json!({
        "elements": elements, "arc": arc, "transition": far, "inner": inner,
        "radius": get(&es[arc], "radius").cloned().unwrap_or(Value::Null),
    })
}

/// What a neighbour adjusted with the stretch takes along beyond it, in track
/// order (`side.adjust`): the curve beyond a straight, or the transition beyond an arc.
fn adjusted_beyond(side: &Value) -> Vec<usize> {
    let Some(a) = side.get("adjust").filter(|a| a.is_object()) else {
        return Vec::new();
    };
    let idx = |v: &Value| v.as_u64().map(|t| t as usize);
    match a.get("elements").and_then(Value::as_array) {
        Some(list) => list.iter().filter_map(idx).collect(),
        None => a.get("transition").and_then(idx).into_iter().collect(),
    }
}

/// The elements the commit replaces (`replacedSpan`): (first, last).
pub fn replaced_span(range: &Value) -> (usize, usize) {
    let u = |v: &Value| v.as_u64().unwrap_or(0) as usize;
    // A neighbour adjusted takes the transition beyond it along.
    let first = if truthy(range["dep"].get("fixed")) {
        u(&range["from"])
    } else {
        adjusted_beyond(&range["dep"]).first().copied().unwrap_or_else(|| u(&range["dep"]["idx"]))
    };
    let last = if truthy(range["arr"].get("fixed")) {
        u(&range["to"])
    } else {
        adjusted_beyond(&range["arr"]).last().copied().unwrap_or_else(|| u(&range["arr"]["idx"]))
    };
    (first, last)
}

/// An element's two ends in the plane.
fn ends_of(el: &Value, epsg: i64) -> (Utm, Utm) {
    let c = el.get("geometry").and_then(|g| g.get("coordinates")).and_then(Value::as_array);
    let nan = Utm {
        e: f64::NAN,
        n: f64::NAN,
        zone: epsg,
    };
    (
        node_utm(el.get("startNode"), c.and_then(|c| c.first()), epsg).unwrap_or(nan),
        node_utm(el.get("endNode"), c.and_then(|c| c.last()), epsg).unwrap_or(nan),
    )
}

/// What the optimizer is told of a neighbour adjusted with the stretch: the
/// point that stays (the far end of the far transition, else of the arc) with
/// its bearing and radius, that transition's length and form, the arc's
/// length, the radius range of `adjust` ({transition, rMin, rMax}). Beyond a
/// straight (`adjust.arc` names the arc) also the arc's radius and cant and
/// the transition between it and the straight (`adjust.inner`).
fn adjust_of(es: &[Value], idx: usize, at_end: bool, adjust: &Value, epsg: i64) -> Value {
    let named = |k: &str| adjust.get(k).and_then(Value::as_u64).and_then(|t| es.get(t as usize));
    let el = named("arc").unwrap_or(&es[idx]);
    let t = named("transition");
    let outer = t.unwrap_or(el);
    let (start, end) = ends_of(outer, epsg);
    // The departure's curve stays at its start, the arrival's at its end.
    let (anchor, bearing, radius) = if at_end {
        (start, js_number(outer.get("bearing")), t.and_then(|t| get(t, "r1")))
    } else {
        (end, resolve_end_bearing(outer, epsg), t.and_then(|t| get(t, "r2")))
    };
    let ramp = |t: &Value| {
        json!({
            "length": get(t, "length").cloned().unwrap_or(json!(0)),
            "form": if t.get("transitionType").and_then(Value::as_str) == Some("bloss") { "bloss" } else { "clothoid" },
        })
    };
    let mut out = json!({
        "anchor": [number(anchor.e), number(anchor.n)], "anchorBearing": number(bearing),
        "anchorRadius": radius.cloned().unwrap_or(Value::Null),
        "transition": t.map(ramp),
        "arcLength": get(el, "length").cloned().unwrap_or(json!(0)),
        "rMin": adjust.get("rMin").cloned().unwrap_or(Value::Null), "rMax": adjust.get("rMax").cloned().unwrap_or(Value::Null),
    });
    if named("arc").is_some() {
        out["radius"] = get(el, "radius").cloned().unwrap_or(Value::Null);
        out["cant"] = number(f(el, "cant").unwrap_or(0.0).abs());
        out["inner"] = named("inner").map(ramp).unwrap_or(Value::Null);
    }
    out
}

/// A neighbour as the splice takes it (`reconnectPick`); `adjust`
/// ({transition, rMin, rMax}) where it is adjusted with the stretch.
pub fn reconnect_pick(track: &Value, idx: usize, join_at: &str, fixed: bool, adjust: Option<&Value>) -> Value {
    let es = els(track);
    let el = &es[idx];
    let c = el.get("geometry").and_then(|g| g.get("coordinates")).and_then(Value::as_array);
    let epsg = js_number(track.get("epsg")) as i64;
    let nan = Utm {
        e: f64::NAN,
        n: f64::NAN,
        zone: epsg,
    };
    let start = node_utm(el.get("startNode"), c.and_then(|c| c.first()), epsg).unwrap_or(nan);
    let end = node_utm(el.get("endNode"), c.and_then(|c| c.last()), epsg).unwrap_or(nan);
    let mut base = json!({
        "trackId": track.get("id"), "elIdx": idx, "epsg": track.get("epsg"), "label": track_label(Some(track)), "joinAt": join_at,
        "cant": get(el, "cant").cloned().unwrap_or(json!(0)), "speed": get(el, "speed").cloned().unwrap_or(json!(0)),
        "before": number(length_of(&es[..idx])), "after": number(length_of(&es[idx + 1..])),
    });
    if fixed {
        let at_end = join_at == "end";
        let r = if is_transition(el) {
            get(el, if at_end { "r2" } else { "r1" })
        } else {
            get(el, "radius")
        };
        let at = if at_end { end } else { start };
        for (k, v) in [
            ("virtual", json!(join_at)),
            ("startUtm", at.to_json()),
            ("endUtm", at.to_json()),
            ("length", json!(0)),
            (
                "bearing",
                number(if at_end {
                    resolve_end_bearing(el, epsg)
                } else {
                    js_number(el.get("bearing"))
                }),
            ),
            ("signedR", r.cloned().unwrap_or(Value::Null)),
        ] {
            base[k] = v;
        }
        return base;
    }
    let (rb, ra) = pick_runs(es, idx);
    for (k, v) in [
        ("startUtm", start.to_json()),
        ("endUtm", end.to_json()),
        ("length", get(el, "length").cloned().unwrap_or(json!(0))),
        ("bearing", number(resolve_end_bearing(el, epsg))),
        ("signedR", get(el, "radius").cloned().unwrap_or(Value::Null)),
        ("runBefore", number(rb)),
        ("runAfter", number(ra)),
    ] {
        base[k] = v;
    }
    if let Some(a) = adjust.filter(|a| a.is_object() && (is_arc(el) || a.get("arc").is_some_and(Value::is_u64))) {
        base["adjust"] = adjust_of(es, idx, join_at == "end", a, epsg);
    }
    base
}

/// Points along one element in equal steps of at most `step` (`elementPoints`).
pub fn element_points(el: &Value, epsg: i64, step: f64) -> Vec<[f64; 2]> {
    let len = f(el, "length").unwrap_or(0.0);
    let c = el.get("geometry").and_then(|g| g.get("coordinates")).and_then(|c| c.get(0));
    let start = node_utm(el.get("startNode"), c, epsg).unwrap_or(Utm {
        e: f64::NAN,
        n: f64::NAN,
        zone: epsg,
    });
    let n = 1usize.max((len / step - 1e-9).ceil() as usize);
    let bearing = js_number(el.get("bearing"));
    if is_transition(el) {
        return sample_transition(
            start.e,
            start.n,
            bearing,
            len,
            f(el, "r1"),
            f(el, "r2"),
            is_bloss(el.get("transitionType").and_then(Value::as_str)),
            n,
            1,
            len,
        );
    }
    (0..=n)
        .map(|i| {
            let s = len * i as f64 / n as f64;
            let p = match get(el, "radius").and_then(Value::as_f64) {
                Some(r) => end_point_curved(start, bearing, s, r),
                None => end_point_straight(start, bearing, s),
            };
            [p.e, p.n]
        })
        .collect()
}

/// The old axis of some elements every `step` (`axisPoints`).
pub fn axis_points(track: &Value, first: usize, last: usize, step: f64) -> Value {
    let epsg = js_number(track.get("epsg")) as i64;
    let mut coords: Vec<[f64; 2]> = Vec::new();
    for el in &els(track)[first..=last] {
        let pts = element_points(el, epsg, step);
        let skip = usize::from(!coords.is_empty());
        coords.extend(pts.into_iter().skip(skip));
    }
    let [e0, n0] = coords[0];
    json!({
        "e0": number(e0), "n0": number(n0),
        "de": coords.iter().map(|p| number(js_round((p[0] - e0) * 1000.0))).collect::<Vec<_>>(),
        "dn": coords.iter().map(|p| number(js_round((p[1] - n0) * 1000.0))).collect::<Vec<_>>(),
        "coords": coords.iter().map(|p| json!([number(p[0]), number(p[1])])).collect::<Vec<_>>(),
    })
}

/// How far an arc's radius range reaches below and above the old radius, to begin with.
const RANGE_BELOW: f64 = 0.8;
const RANGE_ABOVE: f64 = 1.25;

/// The arcs a stretch has, as the panel offers them to lay again (decision
/// 0024): consecutive arcs of one radius as one, each with its radius range
/// around the old radius — signed as the radius, + right, − left —, its cant, no speed or cant deficiency of its own
/// (decision 0024), and the old radius and length for the search to start
/// from; per joint — before the first arc, between two, after the last — a
/// transition at least its Regellänge where the stretch has one there, else
/// none, its form (the old one's, clothoid where none) and the old
/// transition's length (0 where none) to start from. Between two arcs that
/// turn opposite ways (Gegenbögen) the straight between them: held at 0 where
/// they had none — two transitions meeting —, else free, from its old length.
/// A stretch without an arc offers one.
fn stretch_arcs(es: &[Value]) -> StretchArcs {
    let mut arcs: Vec<(f64, f64, f64)> = Vec::new();
    // Per joint the old transition's form, None where it has none.
    let mut joints: Vec<Option<&str>> = vec![None];
    let mut lengths = vec![0.0];
    // Per joint the length of the straights in it.
    let mut straights = vec![0.0];
    let mut last_was_arc = false;
    for e in es {
        if is_arc(e) {
            let r = f(e, "radius").unwrap_or(0.0);
            let len = f(e, "length").unwrap_or(0.0);
            match arcs.last_mut() {
                Some(a) if last_was_arc && (a.0 - r).abs() < 1e-6 => a.1 += len,
                _ => {
                    arcs.push((r, len, f(e, "cant").unwrap_or(0.0).abs()));
                    joints.push(None);
                    lengths.push(0.0);
                    straights.push(0.0);
                }
            }
            last_was_arc = true;
        } else {
            if is_transition(e)
                && let (Some(j), Some(l)) = (joints.last_mut(), lengths.last_mut())
            {
                *j = Some(if e.get("transitionType").and_then(Value::as_str) == Some("bloss") {
                    "bloss"
                } else {
                    "clothoid"
                });
                *l += f(e, "length").unwrap_or(0.0);
            }
            if is_straight(e)
                && let Some(g) = straights.last_mut()
            {
                *g += f(e, "length").unwrap_or(0.0);
            }
            last_was_arc = false;
        }
    }
    if arcs.is_empty() {
        let list = vec![json!({ "rMin": 300, "rMax": 10000, "cant": null, "speed": null, "uf": null })];
        return StretchArcs {
            arcs: list,
            transitions: vec![json!("regular"); 2],
            lengths: vec![json!(0); 2],
            forms: vec![json!("clothoid"); 2],
            gaps: vec![Value::Null; 2],
            gap_lengths: vec![json!(0); 2],
        };
    }
    let list = arcs
        .iter()
        .map(|&(signed, len, cant)| {
            let (r, sign) = (signed.abs(), if signed < 0.0 { -1.0 } else { 1.0 });
            json!({
                "rMin": number(sign * (r * RANGE_BELOW).floor()), "rMax": number(sign * (r * RANGE_ABOVE).ceil()), "cant": number(cant),
                "speed": null, "uf": null, "from": null, "to": null, "r0": number(r), "l0": number(len),
            })
        })
        .collect();
    let n = arcs.len();
    let reverse = |j: usize| j > 0 && j < n && (arcs[j - 1].0 < 0.0) != (arcs[j].0 < 0.0);
    StretchArcs {
        arcs: list,
        transitions: joints.iter().map(|t| json!(if t.is_some() { "regular" } else { "none" })).collect(),
        lengths: lengths.into_iter().map(number).collect(),
        forms: joints.iter().map(|t| json!(t.unwrap_or("clothoid"))).collect(),
        gaps: (0..=n)
            .map(|j| if reverse(j) && straights[j] < 1e-6 { json!(0) } else { Value::Null })
            .collect(),
        gap_lengths: (0..=n).map(|j| number(if reverse(j) { straights[j] } else { 0.0 })).collect(),
    }
}

/// What [`stretch_arcs`] offers: the arcs, per joint the transition's mode,
/// its old length and its form, the straight between reverse arcs (its length,
/// null free) and its old length.
struct StretchArcs {
    arcs: Vec<Value>,
    transitions: Vec<Value>,
    lengths: Vec<Value>,
    forms: Vec<Value>,
    gaps: Vec<Value>,
    gap_lengths: Vec<Value>,
}

/// What the panel starts with (`stretchDefaults`); between two straights also
/// the arcs and transitions to lay again, each transition's form, the old
/// transitions' lengths, and the straights between reverse arcs and their old
/// lengths.
pub fn stretch_defaults(track: &Value, range: &Value) -> Value {
    let u = |v: &Value| v.as_u64().unwrap_or(0) as usize;
    let es = &els(track)[u(&range["from"])..=u(&range["to"])];
    let tr = es.iter().find(|e| is_transition(e));
    let mut out = json!({
        "speed": number(es.iter().map(|e| f(e, "speed").unwrap_or(0.0)).fold(0.0, f64::max)),
        "transitionType": if tr.and_then(|t| t.get("transitionType")).and_then(Value::as_str) == Some("bloss") { "bloss" } else { "clothoid" },
    });
    if truthy(range.get("straights")) {
        let found = stretch_arcs(es);
        out["arcs"] = Value::Array(found.arcs);
        out["transitions"] = Value::Array(found.transitions);
        out["transitionLengths"] = Value::Array(found.lengths);
        out["transitionForms"] = Value::Array(found.forms);
        out["gaps"] = Value::Array(found.gaps);
        out["gapLengths"] = Value::Array(found.gap_lengths);
    }
    out
}

fn num_or_zero(v: Option<&Value>) -> f64 {
    let x = js_number(v);
    if x.is_nan() { 0.0 } else { x }
}

/// The request for `POST /reconnect` (`reconnectRequest`).
pub fn reconnect_request(picks: &[Value], points: &Value, s: &Value, clearance: Option<&Value>) -> Value {
    let at = picks_at_speed(picks, s.get("speed"));
    let pick = |p: &Value| -> Value {
        let mut o = json!({
            "start": [p["startUtm"].get("easting"), p["startUtm"].get("northing")],
            "end": [p["endUtm"].get("easting"), p["endUtm"].get("northing")],
            "bearing": p.get("bearing"), "radius": p.get("signedR"),
            "cant": number(f(p, "cant").unwrap_or(0.0).abs()), "speed": get(p, "speed").cloned().unwrap_or(json!(0)),
            "length": get(p, "length").cloned().unwrap_or(json!(0)), "before": get(p, "before").cloned().unwrap_or(json!(0)), "after": get(p, "after").cloned().unwrap_or(json!(0)),
        });
        if f(p, "runBefore").is_some_and(|r| r > 0.0) {
            o["runBefore"] = p["runBefore"].clone();
        }
        if f(p, "runAfter").is_some_and(|r| r > 0.0) {
            o["runAfter"] = p["runAfter"].clone();
        }
        o["joinAt"] = p.get("joinAt").cloned().unwrap_or(Value::Null);
        if let Some(a) = p.get("adjust").filter(|a| a.is_object()) {
            o["adjust"] = a.clone();
        }
        o
    };
    let speed = num_or_zero(s.get("speed"));
    let mut out = json!({
        "dep": pick(&at[0]), "arr": pick(&at[1]),
        "points": { "e0": points.get("e0"), "n0": points.get("n0"), "de": points.get("de"), "dn": points.get("dn") },
        "tolerance": number(num_or_zero(s.get("tolerance"))),
        "speed": number(speed),
        "transition": get(s, "transitionType").cloned().unwrap_or(json!("clothoid")),
        "radius": number(num_or_zero(s.get("radius")).abs()),
        "cantModel": auto_cant_model(),
        "lMin": number(min_element_length(js_number(s.get("speed"))).unwrap_or(0.0)),
    });
    if let Some(c) = clearance.filter(|c| truthy(Some(c))) {
        out["clearance"] = c.clone();
    }
    // The deviation allowed to the left and to the right, where the panel holds one side closer.
    for k in ["toleranceLeft", "toleranceRight"] {
        let x = js_number(s.get(k));
        if s.get(k).is_some_and(|v| !v.is_null() && v != "") && x.is_finite() && x >= 0.0 {
            out[k] = number(x);
        }
    }
    // Optimized for the highest speed (decision 0024): `speed` is then the most asked for.
    if s.get("objective").and_then(Value::as_str) == Some("speed") {
        out["objective"] = json!("speed");
    }
    // One arc or several between two straights (decision 0024): each with its
    // range, cant, speed and cant deficiency (decision 0024), stretch; the old
    // transitions' lengths for the search to start from.
    if let Some(arcs) = s.get("arcs").and_then(Value::as_array).filter(|a| !a.is_empty()) {
        let opt = |a: &Value, k: &str| {
            let x = js_number(a.get(k));
            if a.get(k).is_none_or(|v| v.is_null() || v == "") || x.is_nan() {
                Value::Null
            } else {
                number(x)
            }
        };
        out["arcs"] = arcs
            .iter()
            .map(|a| {
                json!({
                    "rMin": opt(a, "rMin"), "rMax": opt(a, "rMax"), "cant": opt(a, "cant"),
                    "speed": opt(a, "speed"), "uf": opt(a, "uf"),
                    "from": opt(a, "from"), "to": opt(a, "to"), "r0": opt(a, "r0"), "l0": opt(a, "l0"),
                })
            })
            .collect();
        out["transitions"] = s.get("transitions").cloned().unwrap_or(Value::Null);
        if let Some(t0) = s.get("transitionLengths").filter(|t| t.is_array()) {
            out["t0"] = t0.clone();
        }
        // Each transition's form, clothoid or Bloss.
        if let Some(forms) = s.get("transitionForms").filter(|t| t.is_array()) {
            out["transitionForms"] = forms.clone();
        }
        // Between reverse arcs the straight: its length (0 too), null free; and the old ones' to start from.
        let per_joint = |k: &str| {
            s.get(k).and_then(Value::as_array).filter(|g| g.len() == arcs.len() + 1).map(|g| {
                g.iter()
                    .map(|v| {
                        let x = js_number(Some(v));
                        if v.is_null() || v == "" || x.is_nan() || x < 0.0 {
                            Value::Null
                        } else {
                            number(x)
                        }
                    })
                    .collect::<Vec<_>>()
            })
        };
        if let Some(g) = per_joint("gaps") {
            out["gaps"] = Value::Array(g);
        }
        if let Some(g) = per_joint("gapLengths") {
            out["g0"] = Value::Array(g);
        }
    }
    out
}

/// The optimizer module's answer as the panel reads it (`reconnectFromAnswer`).
pub fn reconnect_from_answer(answer: &Value, picks: &[Value], request: Option<&Value>) -> Value {
    if answer.get("solutions").and_then(Value::as_array).is_none_or(Vec::is_empty) {
        return json!({ "error": get(answer, "error").cloned().unwrap_or(json!("reconnect_error_no_fit")) });
    }
    let read = splice_from_answer(answer, picks, request);
    let solutions: Vec<Value> = read["solutions"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(i, sol)| {
            let mut s = sol.clone();
            s["reconnect"] = answer["solutions"][i].get("reconnect").cloned().unwrap_or(Value::Null);
            s
        })
        .collect();
    json!({ "tolerance": answer.get("tolerance"), "solutions": solutions })
}

/// Where a station of the old track lies on the new one (`stationMap`).
pub fn station_map(s0: f64, old_length: f64, new_length: f64, s: f64) -> f64 {
    if s <= s0 {
        return s;
    }
    if s >= s0 + old_length {
        return s + new_length - old_length;
    }
    s0 + (s - s0) * new_length / old_length
}

fn restationed_heights(heights: Option<&Value>, map: &dyn Fn(f64) -> f64, length: f64) -> Option<Vec<Value>> {
    let hs = heights.and_then(Value::as_array).filter(|h| !h.is_empty())?;
    let out: Vec<Value> = hs
        .iter()
        .map(|p| {
            let mut q = p.clone();
            q["station"] = number(map(js_number(p.get("station"))));
            q
        })
        .collect();
    let mut inside: Vec<Value> = out.iter().filter(|p| js_number(p.get("station")) <= length + 1e-6).cloned().collect();
    if inside.len() < out.len() && !inside.is_empty() && js_number(inside[inside.len() - 1].get("station")) < length - 1e-6 {
        inside.push(json!({ "station": number(length), "z": height_at(&out, length).map(number) }));
    }
    (inside.len() >= 2).then_some(inside)
}

fn plane(el: &Value) -> Object {
    let mut o = el.as_object().cloned().unwrap_or_default();
    for k in ["role", "speed", "cant"] {
        o.remove(k);
    }
    o
}

/// The track as it is after reconnecting (`buildReconnect`): { track, s0, oldLength, newLength } or None.
pub fn build_reconnect(track: &Value, range: &Value, solution: &Value, speed: Option<&Value>) -> Option<Value> {
    let chain = solution["result"]["elements"].as_array().filter(|c| !c.is_empty())?;
    if truthy(solution["result"].get("reverseDep")) || truthy(solution["result"].get("reverseArr")) {
        return None;
    }
    let es = els(track);
    let (first, last) = replaced_span(range);
    let u = |v: &Value| v.as_u64().unwrap_or(0) as usize;
    let dep_orig = &es[u(&range["dep"]["idx"])];
    let arr_orig = &es[u(&range["arr"]["idx"])];
    let cant = solution.get("reconnect").and_then(|r| f(r, "cant")).unwrap_or(0.0).abs();
    let v = num_or_zero(speed);
    // Arcs laid between two straights carry their own speeds (decision 0024).
    let own_speeds = solution.get("reconnect").and_then(|r| r.get("arcs")).is_some_and(Value::is_array);
    let keep_cant = |el: &Value, orig: &Value, o: &mut Object| {
        if let (Some(c), Some(r)) = (get(orig, "cant").and_then(Value::as_f64), get(el, "radius").and_then(Value::as_f64)) {
            o.insert("cant".into(), number(cant_sign(r) * c.abs()));
        }
    };
    let slowed = |orig: &Value, o: &mut Object| {
        if v > 0.0 && f(orig, "speed").unwrap_or(0.0) > v {
            o.insert("speed".into(), number(v));
        }
    };
    let built_on = |el: &Value, orig: &Value| -> Value {
        let mut o = plane(el);
        o.insert("speed".into(), orig.get("speed").cloned().unwrap_or(Value::Null));
        slowed(orig, &mut o);
        if is_arc(el) {
            o.insert(
                "cant".into(),
                number(cant_sign(js_number(el.get("radius"))) * f(orig, "cant").unwrap_or(0.0).abs()),
            );
        }
        Value::Object(o)
    };
    let own = |el: &Value| -> Object {
        let mut o = el.as_object().cloned().unwrap_or_default();
        for k in ["switchId", "switchBranch", "switchRoute"] {
            o.remove(k);
        }
        o
    };
    let reshaped = |el: &Value, orig: &Value| -> Value {
        let mut o = own(orig);
        for (k, val) in plane(el) {
            o.insert(k, val);
        }
        keep_cant(el, orig, &mut o);
        slowed(orig, &mut o);
        Value::Object(o)
    };
    // What lies beyond neighbours adjusted with the stretch, laid anew: each in turn the old one's.
    let dep_before = adjusted_beyond(&range["dep"]);
    let arr_after = adjusted_beyond(&range["arr"]);
    let count = |role: &str| chain.iter().filter(|el| el.get("role").and_then(Value::as_str) == Some(role)).count();
    if count("depBefore") != dep_before.len() || count("arrAfter") != arr_after.len() {
        return None;
    }
    let (mut nth_before, mut nth_after) = (dep_before.iter(), arr_after.iter());
    let mid: Vec<Value> = chain
        .iter()
        .map(|el| match el.get("role").and_then(Value::as_str) {
            Some("depBefore") => reshaped(el, nth_before.next().map_or(dep_orig, |&i| &es[i])),
            Some("arrAfter") => reshaped(el, nth_after.next().map_or(arr_orig, |&i| &es[i])),
            Some("dep") if truthy(range["dep"].get("fixed")) => built_on(el, dep_orig),
            Some("dep") => reshaped(el, dep_orig),
            Some("arr") if truthy(range["arr"].get("fixed")) => built_on(el, arr_orig),
            Some("arr") => reshaped(el, arr_orig),
            _ => {
                let mut o = plane(el);
                let speed = f(el, "speed").filter(|s| own_speeds && *s > 0.0).unwrap_or(v);
                o.insert("speed".into(), number(speed));
                if is_arc(el) {
                    // Several arcs each carry their own cant (decision 0024).
                    let own = f(el, "cant").map(f64::abs).unwrap_or(cant);
                    o.insert("cant".into(), number(cant_sign(js_number(el.get("radius"))) * own));
                }
                Value::Object(o)
            }
        })
        .collect();
    let mut elements: Vec<Value> = es[..first].to_vec();
    elements.extend(mid.iter().cloned());
    elements.extend(es[last + 1..].iter().cloned());
    let s0 = length_of(&es[..first]);
    let (old_length, new_length) = (length_of(&es[first..=last]), length_of(&mid));
    let map = |s: f64| station_map(s0, old_length, new_length, s);
    let length = length_of(&elements);
    let heights = restationed_heights(track.get("heights"), &map, length);
    let mut meta = track.as_object().cloned().unwrap_or_default();
    meta.remove("heights");
    meta.insert("coordinates".into(), Value::Array(rebuild_coords(&elements)));
    meta.insert("elements".into(), Value::Array(elements));
    if let Some(h) = heights {
        meta.insert("heights".into(), Value::Array(h));
    }
    Some(json!({ "track": Value::Object(meta), "s0": number(s0), "oldLength": number(old_length), "newLength": number(new_length) }))
}
