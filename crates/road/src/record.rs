// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A road axis as the record keeps it (decision 0027): `elements` by row as a
//! track's, in its plane `epsg`, stationed from 0 at its first point; its
//! gradient `heights` with the vertical curves; `lanes` — each on a side of
//! the axis with its width, listed from the axis outwards —; `edges`, the
//! width beyond the outer lane either side; `slope`, 1:n for fill and for
//! cut. The ground's heights are fetched by the page: it asks where
//! (`terrainRequest`), hands them back, and the earthwork is worked out from
//! them (`earthwork`).

use rail_across_js::{generate_id, get, js_number, number, truthy};
use rail_across_track::heights::gradient_at;
use rail_across_track::platforms::point_at_station;
use serde_json::{Map, Value, json};

use crate::section::{Ground, Kind, Section, Shape, average_end_volume, section};

/// A new road's lanes: one either side, 3.5 m wide (RAL, EKL 3).
pub const LANE_WIDTH: f64 = 3.5;
/// A new road's edge either side (Bankett) [m].
pub const EDGE_WIDTH: f64 = 1.5;
/// A new road's slopes, 1:n for fill and for cut.
pub const SLOPE: f64 = 1.5;
/// How far the sections lie apart where nothing else is asked [m].
pub const EVERY: f64 = 10.0;
/// How far beyond the formation's edge the ground is sampled, where nothing else is asked [m].
pub const REACH: f64 = 30.0;
/// How far apart the ground is sampled across the axis, where nothing else is asked [m].
pub const STEP: f64 = 1.0;

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    get(v, key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn positive(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.is_finite() && *x > 0.0)
}

fn opt(o: &Value, key: &str, otherwise: f64) -> f64 {
    positive(o.get(key)).unwrap_or(otherwise)
}

/// How long a road is [m]: its elements one after the other.
pub fn road_length(road: &Value) -> f64 {
    list(road, "elements")
        .iter()
        .map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0))
        .sum()
}

/// The road's axis point and bearing [°] at a station.
pub fn road_point(road: &Value, s: f64) -> Option<([f64; 2], f64)> {
    let (p, bearing) = point_at_station(road, s)?;
    Some(([p.e, p.n], bearing))
}

/// The point `offset` beside the axis at a station (positive to the right).
pub fn beside(road: &Value, s: f64, offset: f64) -> Option<[f64; 2]> {
    let ([e, n], bearing) = road_point(road, s)?;
    let rad = bearing.to_radians();
    Some([e + offset * rad.cos(), n - offset * rad.sin()])
}

/// The gradient's height at a station, with its vertical curves; none beyond the gradient.
pub fn road_height(road: &Value, s: f64) -> Option<f64> {
    let h = list(road, "heights");
    let station = |p: &Value| get(p, "station").and_then(Value::as_f64).unwrap_or(f64::NAN);
    if h.len() < 2 || s < station(&h[0]) - 1e-6 || s > station(&h[h.len() - 1]) + 1e-6 {
        return None;
    }
    gradient_at(h, s).filter(|z| z.is_finite())
}

/// The width of the lanes on a side ('left' | 'right') [m].
pub fn lanes_width(road: &Value, side: &str) -> f64 {
    list(road, "lanes")
        .iter()
        .filter(|l| l.get("side").and_then(Value::as_str) == Some(side))
        .filter_map(|l| positive(l.get("width")))
        .sum()
}

/// The edge's width on a side [m].
pub fn edge_width(road: &Value, side: &str) -> f64 {
    road.get("edges")
        .and_then(|e| e.get(side))
        .and_then(Value::as_f64)
        .filter(|x| x.is_finite() && *x >= 0.0)
        .unwrap_or(0.0)
}

/// The formation's width from the axis to its edge on a side: the lanes and the edge [m].
pub fn formation(road: &Value, side: &str) -> f64 {
    lanes_width(road, side) + edge_width(road, side)
}

/// The slopes 1:n, (fill, cut).
pub fn slopes(road: &Value) -> (f64, f64) {
    let s = road.get("slope").unwrap_or(&Value::Null);
    (opt(s, "fill", SLOPE), opt(s, "cut", SLOPE))
}

/// The lines a road is drawn by across its axis (`laneLines`): each lane's outer edge and the formation's,
/// `{ offset, kind: 'lane' | 'edge', side }`, offsets signed, positive to the right.
pub fn lane_lines(road: &Value) -> Vec<Value> {
    let mut out = Vec::new();
    for (side, sign) in [("left", -1.0), ("right", 1.0)] {
        let mut at = 0.0;
        for l in list(road, "lanes").iter().filter(|l| l.get("side").and_then(Value::as_str) == Some(side)) {
            let Some(w) = positive(l.get("width")) else { continue };
            at += w;
            out.push(json!({ "offset": number(sign * at), "kind": "lane", "side": side }));
        }
        let edge = edge_width(road, side);
        if edge > 0.0 {
            out.push(json!({ "offset": number(sign * (at + edge)), "kind": "edge", "side": side }));
        }
    }
    out
}

/// The stations of the sections: every `every` metres from the start, and the end.
pub fn section_stations(road: &Value, every: f64) -> Vec<f64> {
    let length = road_length(road);
    let step = if every > 0.0 { every } else { EVERY };
    let mut out = Vec::new();
    let mut k = 0.0;
    while k * step < length - 1e-6 {
        out.push(k * step);
        k += 1.0;
    }
    if length > 0.0 {
        out.push(length);
    }
    out
}

struct Options {
    every: f64,
    reach: f64,
    step: f64,
    /// Stretches of the road on a bridge, (from, to): no earthwork there.
    gaps: Vec<(f64, f64)>,
}

fn options(o: &Value) -> Options {
    let gaps = list(o, "gaps")
        .iter()
        .filter_map(|g| Some((g.get(0)?.as_f64()?, g.get(1)?.as_f64()?)))
        .filter(|(a, b)| b > a)
        .collect();
    Options {
        every: opt(o, "every", EVERY),
        reach: opt(o, "reach", REACH),
        step: opt(o, "step", STEP),
        gaps,
    }
}

impl Options {
    fn in_gap(&self, s: f64) -> bool {
        self.gaps.iter().any(|(a, b)| s > *a + 1e-6 && s < *b - 1e-6)
    }
}

/// The stations of the sections with the bridges left out: every `every` metres, the end, and where each bridge
/// begins and ends; none on a bridge.
fn stations(road: &Value, o: &Options) -> Vec<f64> {
    let length = road_length(road);
    let mut out = section_stations(road, o.every);
    for (a, b) in &o.gaps {
        out.extend([*a, *b].into_iter().filter(|s| *s > 0.0 && *s < length));
    }
    out.retain(|s| !o.in_gap(*s));
    out.sort_by(f64::total_cmp);
    out.dedup_by(|x, y| (*x - *y).abs() < 1e-6);
    out
}

/// The offsets the ground is sampled at across the axis: every `step` from beyond the left formation's edge to
/// beyond the right one's.
fn ground_offsets(road: &Value, o: &Options) -> Vec<f64> {
    let left = ((formation(road, "left") + o.reach) / o.step).ceil() as i64;
    let right = ((formation(road, "right") + o.reach) / o.step).ceil() as i64;
    (-left..=right).map(|k| k as f64 * o.step).collect()
}

/// The axis along a road every `every` metres (`roadProfile`): `{ station, point, z }`, z the gradient's
/// height or null — what the longitudinal section draws the ground under.
pub fn road_profile(road: &Value, every: f64) -> Vec<Value> {
    section_stations(road, every)
        .into_iter()
        .filter_map(|s| {
            let (p, _) = road_point(road, s)?;
            let z = road_height(road, s).map(number).unwrap_or(Value::Null);
            Some(json!({ "station": number(s), "point": [number(p[0]), number(p[1])], "z": z }))
        })
        .collect()
}

/// Where the page is to fetch the ground's heights for the earthwork (`terrainRequest`): the offsets across the
/// axis, and per section its station and the points at those offsets, in the road's plane. Options `{ every,
/// reach, step, gaps }` — `gaps` the stretches [from, to] on a bridge, where no section is.
pub fn terrain_request(road: &Value, opts: &Value) -> Value {
    let o = options(opts);
    let offsets = ground_offsets(road, &o);
    let sections: Vec<Value> = stations(road, &o)
        .into_iter()
        .filter_map(|s| {
            let points: Option<Vec<Value>> = offsets
                .iter()
                .map(|off| beside(road, s, *off).map(|p| json!([number(p[0]), number(p[1])])))
                .collect();
            Some(json!({ "station": number(s), "points": points? }))
        })
        .collect();
    json!({ "offsets": offsets.iter().map(|x| number(*x)).collect::<Vec<_>>(), "sections": sections })
}

fn end_json(road: &Value, s: f64, end: &crate::section::SlopeEnd) -> Value {
    let point = beside(road, s, end.offset).map(|p| json!([number(p[0]), number(p[1])])).unwrap_or(Value::Null);
    json!({
        "offset": number(end.offset), "z": number(end.z), "kind": end.kind.word(), "reached": end.reached, "point": point,
    })
}

/// The earthwork of a road against the ground (`earthwork`): `terrain` the heights fetched for
/// `terrainRequest(road, opts)`, one list per section in its order, null where none was found. Per section its
/// areas of cut and fill, where its slopes end and the design and the ground across it; in all the volumes of
/// cut and fill by the average of the end areas, the sections that could not be worked out (no gradient there,
/// no ground) and the strips the slopes cover, for the map.
pub fn earthwork(road: &Value, terrain: &[Value], opts: &Value) -> Value {
    let o = options(opts);
    let offsets = ground_offsets(road, &o);
    let (fill, cut) = slopes(road);
    let (left, right) = (formation(road, "left"), formation(road, "right"));
    let mut rows: Vec<Value> = Vec::new();
    let mut worked: Vec<(f64, Section)> = Vec::new();
    let mut missing: Vec<Value> = Vec::new();
    for (i, s) in stations(road, &o).into_iter().enumerate() {
        let z: Vec<Option<f64>> = terrain
            .get(i)
            .and_then(Value::as_array)
            .map(|row| row.iter().map(|v| v.as_f64().filter(|x| x.is_finite())).collect())
            .unwrap_or_default();
        let Some(height) = road_height(road, s) else {
            missing.push(json!({ "station": number(s), "reason": "gradient" }));
            continue;
        };
        if z.len() != offsets.len() {
            missing.push(json!({ "station": number(s), "reason": "ground" }));
            continue;
        }
        let ground = Ground { offsets: offsets.clone(), z };
        let shape = Shape {
            height,
            left,
            right,
            fill,
            cut,
        };
        let Some(sec) = section(&shape, &ground) else {
            missing.push(json!({ "station": number(s), "reason": "ground" }));
            continue;
        };
        let pair = |v: &[f64; 2]| json!([number(v[0]), number(v[1])]);
        let ground_line: Vec<Value> = ground
            .offsets
            .iter()
            .zip(&ground.z)
            .filter_map(|(off, z)| z.map(|z| json!([number(*off), number(z)])))
            .collect();
        rows.push(json!({
            "station": number(s),
            "z": number(height),
            "cut": number(sec.cut),
            "fill": number(sec.fill),
            "left": end_json(road, s, &sec.left),
            "right": end_json(road, s, &sec.right),
            "design": sec.design.iter().map(pair).collect::<Vec<_>>(),
            "ground": ground_line,
        }));
        worked.push((s, sec));
    }
    // Volumes over the runs of sections worked out one after the other; a gap parts them.
    let stations = stations(road, &o);
    let mut runs: Vec<Vec<&(f64, Section)>> = Vec::new();
    let mut prev: Option<usize> = None;
    for w in &worked {
        let i = stations.iter().position(|s| *s == w.0).unwrap_or(0);
        // A section missing, or a bridge between, parts the runs.
        if prev.is_none_or(|p| p + 1 != i || o.in_gap((stations[p] + w.0) / 2.0)) {
            runs.push(Vec::new());
        }
        runs.last_mut().expect("a run").push(w);
        prev = Some(i);
    }
    let volume = |pick: fn(&Section) -> f64| -> f64 {
        runs.iter()
            .map(|r| average_end_volume(&r.iter().map(|(s, sec)| (*s, pick(sec))).collect::<Vec<_>>()))
            .sum()
    };
    let (cut_volume, fill_volume) = (volume(|s| s.cut), volume(|s| s.fill));
    // The strips the slopes cover, side by side, between two sections of a run.
    let mut strips: Vec<Value> = Vec::new();
    for r in &runs {
        for w in r.windows(2) {
            let ((s0, a), (s1, b)) = (w[0], w[1]);
            for (side, sign, ea, eb) in [("left", -1.0, &a.left, &b.left), ("right", 1.0, &a.right, &b.right)] {
                if ea.kind == Kind::Level && eb.kind == Kind::Level {
                    continue;
                }
                let edge = if sign < 0.0 { left } else { right } * sign;
                let ring: Option<Vec<[f64; 2]>> = [(*s0, edge), (*s1, edge), (*s1, eb.offset), (*s0, ea.offset)]
                    .iter()
                    .map(|(s, off)| beside(road, *s, *off))
                    .collect();
                let Some(ring) = ring else { continue };
                let kind = if ea.kind == Kind::Level { eb.kind } else { ea.kind };
                strips.push(json!({
                    "side": side, "kind": kind.word(),
                    "ring": ring.iter().map(|p| json!([number(p[0]), number(p[1])])).collect::<Vec<_>>(),
                }));
            }
        }
    }
    json!({
        "sections": rows,
        "cut": number(cut_volume),
        "fill": number(fill_volume),
        "missing": missing,
        "unreached": worked.iter().filter(|(_, s)| !s.left.reached || !s.right.reached).count(),
        "strips": strips,
    })
}

/// A road from a track built by the alignment's commands (`roadOf`): its elements in its plane — what is drawn
/// of them and a rail's speed and cant left out —, its id, and the rest from `keep` (a road it replaces or was
/// made from: name, gradient, lanes, edges, slopes) or a new road's: a lane either side, the edges, slopes
/// 1:1.5.
pub fn road_of(track: &Value, keep: Option<&Value>) -> Value {
    let mut o = Map::new();
    let id = get(track, "id").filter(|v| truthy(Some(v))).cloned().unwrap_or_else(|| json!(generate_id()));
    o.insert("id".into(), id);
    let keep = keep.filter(|k| k.is_object());
    let name = get(track, "name").or_else(|| keep.and_then(|k| get(k, "name")));
    if let Some(n) = name.filter(|n| n.as_str().is_some_and(|s| !s.trim().is_empty())) {
        o.insert("name".into(), n.clone());
    }
    o.insert("epsg".into(), track.get("epsg").cloned().unwrap_or(Value::Null));
    if let Some(h) = get(track, "heightEpsg").or_else(|| keep.and_then(|k| get(k, "heightEpsg"))) {
        o.insert("heightEpsg".into(), h.clone());
    }
    let elements: Vec<Value> = list(track, "elements")
        .iter()
        .map(|e| {
            let mut e = e.as_object().cloned().unwrap_or_default();
            for k in ["geometry", "renderCoords", "speed", "reasons"] {
                e.shift_remove(k);
            }
            e.insert("cant".into(), json!(0));
            Value::Object(e)
        })
        .collect();
    o.insert("elements".into(), Value::Array(elements));
    let heights = get(track, "heights").or_else(|| keep.and_then(|k| get(k, "heights")));
    if let Some(h) = heights.filter(|h| h.as_array().is_some_and(|a| a.len() >= 2)) {
        o.insert("heights".into(), h.clone());
    }
    let lanes = keep
        .and_then(|k| get(k, "lanes"))
        .cloned()
        .unwrap_or_else(|| json!([{ "side": "right", "width": LANE_WIDTH }, { "side": "left", "width": LANE_WIDTH }]));
    o.insert("lanes".into(), lanes);
    let edges = keep
        .and_then(|k| get(k, "edges"))
        .cloned()
        .unwrap_or_else(|| json!({ "left": EDGE_WIDTH, "right": EDGE_WIDTH }));
    o.insert("edges".into(), edges);
    let slope = keep
        .and_then(|k| get(k, "slope"))
        .cloned()
        .unwrap_or_else(|| json!({ "fill": SLOPE, "cut": SLOPE }));
    o.insert("slope".into(), slope);
    Value::Object(o)
}

/// What is wrong with a road as kept, or None (`roadDefect`).
pub fn road_defect(road: &Value) -> Option<&'static str> {
    if !truthy(road.get("id")) {
        return Some("id");
    }
    if !js_number(road.get("epsg")).is_finite() {
        return Some("epsg");
    }
    let els = list(road, "elements");
    if els.is_empty() || els.iter().any(|e| !positive(get(e, "length")).is_some()) {
        return Some("elements");
    }
    if get(road, "heights").is_some() {
        let h = list(road, "heights");
        let st = |p: &Value| get(p, "station").and_then(Value::as_f64).unwrap_or(f64::NAN);
        if h.len() < 2 || h.windows(2).any(|w| !(st(&w[1]) > st(&w[0]))) {
            return Some("heights");
        }
    }
    if list(road, "lanes")
        .iter()
        .any(|l| !matches!(l.get("side").and_then(Value::as_str), Some("left" | "right")) || positive(l.get("width")).is_none())
    {
        return Some("lanes");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A straight road 100 m long running east, a level gradient 2 m above level ground.
    fn road() -> Value {
        json!({
            "id": "r1", "epsg": 25832,
            "elements": [{ "elementType": "straight", "startNode": [600000.0, 5600000.0], "endNode": [600100.0, 5600000.0],
                "bearing": 90.0, "length": 100.0, "cant": 0 }],
            "heights": [{ "station": 0.0, "z": 102.0 }, { "station": 100.0, "z": 102.0 }],
            "lanes": [{ "side": "right", "width": 3.5 }, { "side": "left", "width": 3.5 }],
            "edges": { "left": 1.5, "right": 1.5 },
            "slope": { "fill": 1.5, "cut": 1.5 },
        })
    }

    #[test]
    fn the_formation_is_the_lanes_and_the_edge() {
        let r = road();
        assert_eq!(formation(&r, "left"), 5.0);
        assert_eq!(formation(&r, "right"), 5.0);
        let lines = lane_lines(&r);
        assert_eq!(lines.len(), 4);
        assert_eq!(lines[0]["offset"], json!(-3.5));
        assert_eq!(lines[1]["offset"], json!(-5));
    }

    #[test]
    fn right_of_an_eastward_axis_is_south() {
        let p = beside(&road(), 50.0, 5.0).unwrap();
        assert!((p[0] - 600050.0).abs() < 1e-6 && (p[1] - 5599995.0).abs() < 1e-6, "{p:?}");
    }

    #[test]
    fn an_embankment_100_m_long_on_level_ground() {
        let r = road();
        let opts = json!({ "every": 10, "reach": 10, "step": 1 });
        let req = terrain_request(&r, &opts);
        let n = req["offsets"].as_array().unwrap().len();
        let sections = req["sections"].as_array().unwrap();
        assert_eq!(sections.len(), 11);
        let terrain: Vec<Value> = sections.iter().map(|_| json!(vec![100.0; n])).collect();
        let w = earthwork(&r, &terrain, &opts);
        // 26 m² over 100 m.
        assert!((w["fill"].as_f64().unwrap() - 2600.0).abs() < 1e-6, "{}", w["fill"]);
        assert_eq!(w["cut"].as_f64().unwrap(), 0.0);
        assert_eq!(w["missing"].as_array().unwrap().len(), 0);
        assert_eq!(w["strips"].as_array().unwrap().len(), 20);
    }

    #[test]
    fn beyond_the_gradient_a_section_is_missing() {
        let mut r = road();
        r["heights"] = json!([{ "station": 0.0, "z": 102.0 }, { "station": 45.0, "z": 102.0 }]);
        let opts = json!({ "every": 10, "reach": 10 });
        let n = terrain_request(&r, &opts)["offsets"].as_array().unwrap().len();
        let terrain: Vec<Value> = (0..11).map(|_| json!(vec![100.0; n])).collect();
        let w = earthwork(&r, &terrain, &opts);
        assert_eq!(w["missing"].as_array().unwrap().len(), 6);
        assert!((w["fill"].as_f64().unwrap() - 26.0 * 40.0).abs() < 1e-6);
    }

    #[test]
    fn on_a_bridge_there_is_no_earthwork() {
        let r = road();
        let opts = json!({ "every": 10, "reach": 10, "gaps": [[45.0, 65.0]] });
        let req = terrain_request(&r, &opts);
        let st: Vec<f64> = req["sections"].as_array().unwrap().iter().map(|s| s["station"].as_f64().unwrap()).collect();
        assert_eq!(st, vec![0.0, 10.0, 20.0, 30.0, 40.0, 45.0, 65.0, 70.0, 80.0, 90.0, 100.0]);
        let n = req["offsets"].as_array().unwrap().len();
        let terrain: Vec<Value> = st.iter().map(|_| json!(vec![100.0; n])).collect();
        let w = earthwork(&r, &terrain, &opts);
        assert!((w["fill"].as_f64().unwrap() - 26.0 * 80.0).abs() < 1e-6, "{}", w["fill"]);
    }

    #[test]
    fn a_road_of_a_track_keeps_what_it_replaces() {
        let track = json!({ "id": "t", "epsg": 25832, "coordinates": [],
            "elements": [{ "elementType": "straight", "length": 10.0, "speed": 80, "geometry": {} }] });
        let r = road_of(&track, None);
        assert_eq!(r["lanes"].as_array().unwrap().len(), 2);
        assert!(r["elements"][0].get("speed").is_none() && r["elements"][0].get("geometry").is_none());
        assert!(r.get("coordinates").is_none());
        let kept = road_of(&track, Some(&json!({ "name": "B 7", "lanes": [{ "side": "right", "width": 3.0 }] })));
        assert_eq!(kept["name"], json!("B 7"));
        assert_eq!(kept["lanes"], json!([{ "side": "right", "width": 3.0 }]));
        assert_eq!(road_defect(&r), None);
    }
}
