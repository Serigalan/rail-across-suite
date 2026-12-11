// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Where a road crosses a track, a bridge (decision 0027): the road over the
//! railway (Straßenüberführung) or the railway over the road
//! (Eisenbahnüberführung), one or several tracks crossed or carried, all
//! lanes of the road with them. By default a half frame (Halbrahmen) of
//! reinforced concrete; its clear span follows from what passes under it,
//! its depth from the span and the load it carries, its clearance is checked
//! against the heights of the road's gradient and the tracks'.
//!
//! The sizes are a first design's, not a structural analysis: a reinforced
//! concrete frame's deck about L/15 deep under road traffic (load model 1 of
//! DIN EN 1991-2), about L/10 under rail traffic (load model 71), neither
//! thinner than its minimum; the walls as deep as the deck.

use rail_across_js::{get, js_string, number};
use rail_across_track::heights::{gradient_at, track_length};
use rail_across_track::platforms::point_at_station;
use serde_json::{Value, json};

use crate::record::{formation, lanes_width, road_height, road_length, road_point};

/// The clearance over the top of rail a road bridge leaves where nothing else is asked [m]: an electrified line.
pub const RAIL_CLEARANCE: f64 = 5.70;
/// The clearance for road traffic under a rail bridge where nothing else is asked [m]: 4.50 and 0.20 reserve.
pub const ROAD_CLEARANCE: f64 = 4.70;
/// From a track's axis to the face of the wall beside it, the escape way included [m].
pub const TRACK_SIDE: f64 = 3.50;
/// From a road's formation edge to the face of the wall beside it [m].
pub const ROAD_SIDE: f64 = 1.00;
/// The cap (Kappe) either side of a road bridge's lanes [m].
pub const CAP: f64 = 1.75;
/// From a track's axis to the edge of a rail bridge's deck [m].
pub const RAIL_EDGE: f64 = 2.50;
/// The road's surfacing and sealing on the deck [m].
pub const PAVEMENT: f64 = 0.10;
/// From the top of rail down to the deck: rail, sleeper and the ballast under it [m].
pub const TRACK_DEPTH: f64 = 0.75;
/// Crossings this close along the road are one bridge's [m].
pub const GROUP: f64 = 30.0;

/// How far apart the axes are sampled to find where they cross [m].
const SAMPLE: f64 = 1.0;

fn list<'a>(v: &'a Value, key: &str) -> &'a [Value] {
    get(v, key).and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn positive(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.is_finite() && *x > 0.0)
}

/// An axis sampled: (station, [E, N]) every metre and at its end.
fn samples(axis: &Value, length: f64) -> Vec<(f64, [f64; 2])> {
    let n = ((length / SAMPLE).ceil() as usize).max(1);
    (0..=n)
        .filter_map(|k| {
            let s = length * k as f64 / n as f64;
            point_at_station(axis, s).map(|(p, _)| (s, [p.e, p.n]))
        })
        .collect()
}

/// Where segment a0–a1 crosses b0–b1: the fractions along each.
fn cross(a0: [f64; 2], a1: [f64; 2], b0: [f64; 2], b1: [f64; 2]) -> Option<(f64, f64)> {
    let (r, s) = ([a1[0] - a0[0], a1[1] - a0[1]], [b1[0] - b0[0], b1[1] - b0[1]]);
    let den = r[0] * s[1] - r[1] * s[0];
    if den.abs() < 1e-12 {
        return None;
    }
    let q = [b0[0] - a0[0], b0[1] - a0[1]];
    let t = (q[0] * s[1] - q[1] * s[0]) / den;
    let u = (q[0] * r[1] - q[1] * r[0]) / den;
    ((0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u)).then_some((t, u))
}

/// The angle between two bearings as two lines cross, 0–90° [°].
fn crossing_angle(a: f64, b: f64) -> f64 {
    let d = (a - b).rem_euclid(180.0);
    d.min(180.0 - d)
}

/// Where a road crosses the tracks (`roadCrossings`): per crossing the track, the station on the road and on the
/// track, the point and the angle between them, in the order of the road's stations. Tracks in another plane than
/// the road's are left out.
pub fn crossings(road: &Value, tracks: &[Value]) -> Vec<Value> {
    let length = road_length(road);
    if !(length > 0.0) {
        return Vec::new();
    }
    let a = samples(road, length);
    let (mut lo, mut hi) = ([f64::INFINITY; 2], [f64::NEG_INFINITY; 2]);
    for (_, p) in &a {
        for k in 0..2 {
            lo[k] = lo[k].min(p[k]);
            hi[k] = hi[k].max(p[k]);
        }
    }
    let inside = |p: &[f64; 2]| p[0] >= lo[0] - SAMPLE && p[0] <= hi[0] + SAMPLE && p[1] >= lo[1] - SAMPLE && p[1] <= hi[1] + SAMPLE;
    let mut out: Vec<(f64, Value)> = Vec::new();
    for track in tracks {
        if track.get("epsg") != road.get("epsg") {
            continue;
        }
        let tl = track_length(track);
        if !(tl > 0.0) {
            continue;
        }
        let b = samples(track, tl);
        for w in b.windows(2) {
            if !inside(&w[0].1) && !inside(&w[1].1) {
                continue;
            }
            for v in a.windows(2) {
                let Some((t, u)) = cross(v[0].1, v[1].1, w[0].1, w[1].1) else { continue };
                let rs = v[0].0 + t * (v[1].0 - v[0].0);
                let ts = w[0].0 + u * (w[1].0 - w[0].0);
                let (Some((p, rb)), Some((_, tb))) = (road_point(road, rs), point_at_station(track, ts)) else {
                    continue;
                };
                // A crossing found twice where it lies on a sample.
                if out.iter().any(|(s, c)| (s - rs).abs() < 1e-6 && c["trackId"] == track["id"]) {
                    continue;
                }
                out.push((
                    rs,
                    json!({
                        "trackId": track.get("id").cloned().unwrap_or(Value::Null),
                        "trackName": track.get("name").cloned().unwrap_or(Value::Null),
                        "roadStation": number(rs),
                        "trackStation": number(ts),
                        "point": [number(p[0]), number(p[1])],
                        "angle": number(crossing_angle(rb, tb)),
                    }),
                ));
            }
        }
    }
    out.sort_by(|x, y| x.0.total_cmp(&y.0));
    out.into_iter().map(|(_, c)| c).collect()
}

/// The crossings grouped into the bridges they want (`bridgeCandidates`): crossings within `GROUP` metres along
/// the road one bridge — `{ station, trackIds, crossings }`, the station the middle of its crossings.
pub fn candidates(road: &Value, tracks: &[Value]) -> Vec<Value> {
    let mut groups: Vec<Vec<Value>> = Vec::new();
    for c in crossings(road, tracks) {
        let s = c["roadStation"].as_f64().unwrap_or(0.0);
        match groups.last_mut() {
            Some(g) if s - g[g.len() - 1]["roadStation"].as_f64().unwrap_or(0.0) <= GROUP => g.push(c),
            _ => groups.push(vec![c]),
        }
    }
    groups
        .into_iter()
        .map(|g| {
            let st: Vec<f64> = g.iter().filter_map(|c| c["roadStation"].as_f64()).collect();
            let mid = (st[0] + st[st.len() - 1]) / 2.0;
            let mut ids: Vec<Value> = Vec::new();
            for c in &g {
                if !ids.contains(&c["trackId"]) {
                    ids.push(c["trackId"].clone());
                }
            }
            json!({ "station": number(mid), "trackIds": ids, "crossings": g })
        })
        .collect()
}

/// A frame's deck depth for a span and what it carries [m]: L/15 under road traffic (load model 1), at least 0.50;
/// L/10 under rail traffic (load model 71), at least 0.70; up to the next 5 cm, within 5 mm the step below.
pub fn deck_depth(span: f64, rail: bool) -> f64 {
    let raw = if rail { (span / 10.0).max(0.70) } else { (span / 15.0).max(0.50) };
    // Up to the next 5 cm — what lies within 5 mm above a step is that step.
    ((raw - 0.005) * 20.0).ceil() / 20.0
}

/// A bridge worked out (`bridgeDesign`): `bridge` as kept — `{ roadId, station, over: 'road' | 'rail', trackIds,
/// clearance?, span?, thickness?, kind?, material? }` — on `road` and the project's `tracks`. What passes under it
/// and its clear span (square to what passes under, and skew along the bridge), its depth, walls, length and
/// width, the load it is sized for, the clearance asked and the one the heights leave — and the height the road's
/// gradient (road over) or the tracks (rail over) would need —, and its outline in the road's plane.
pub fn design(bridge: &Value, road: &Value, tracks: &[Value]) -> Value {
    let rail = bridge.get("over").and_then(Value::as_str) == Some("rail");
    let ids: Vec<String> = list(bridge, "trackIds").iter().map(|v| js_string(Some(v))).collect();
    let station = bridge.get("station").and_then(Value::as_f64).unwrap_or(0.0);
    let chosen: Vec<&Value> = tracks.iter().filter(|t| ids.contains(&js_string(t.get("id")))).collect();
    // Each track's crossing nearest the station.
    let mut found: Vec<(Value, &Value)> = Vec::new();
    for t in &chosen {
        let near = crossings(road, std::slice::from_ref(*t)).into_iter().min_by(|a, b| {
            let d = |c: &Value| (c["roadStation"].as_f64().unwrap_or(f64::INFINITY) - station).abs();
            d(a).total_cmp(&d(b))
        });
        if let Some(c) = near {
            found.push((c, *t));
        }
    }
    if found.is_empty() {
        return json!({ "error": "no_crossing" });
    }
    found.sort_by(|a, b| {
        a.0["roadStation"]
            .as_f64()
            .unwrap_or(0.0)
            .total_cmp(&b.0["roadStation"].as_f64().unwrap_or(0.0))
    });
    let rs: Vec<f64> = found.iter().map(|(c, _)| c["roadStation"].as_f64().unwrap_or(0.0)).collect();
    let angle = found.iter().map(|(c, _)| c["angle"].as_f64().unwrap_or(90.0)).sum::<f64>() / found.len() as f64;
    let sin = angle.to_radians().sin().max(0.2);
    // The tracks' spread square to them: their distance along the road, turned.
    let spread = (rs[rs.len() - 1] - rs[0]) * sin;
    let road_width = formation(road, "left") + formation(road, "right");
    // What passes under: the tracks (road over) or the road (rail over), square to it, and its walls' faces.
    let square = if rail { road_width + 2.0 * ROAD_SIDE } else { spread + 2.0 * TRACK_SIDE };
    let span = positive(bridge.get("span")).unwrap_or(square / sin);
    let depth = positive(bridge.get("thickness")).unwrap_or_else(|| deck_depth(span, rail));
    let wall = depth;
    let length = span + 2.0 * wall;
    let width = if rail {
        spread + 2.0 * RAIL_EDGE
    } else {
        lanes_width(road, "left") + lanes_width(road, "right") + 2.0 * CAP
    };
    let clearance = positive(bridge.get("clearance")).unwrap_or(if rail { ROAD_CLEARANCE } else { RAIL_CLEARANCE });
    // The clearance the heights leave, at each crossing; the least counts.
    let mut available: Option<f64> = None;
    let mut need: Option<f64> = None;
    let mut heights: Vec<Value> = Vec::new();
    for (c, t) in &found {
        let zr = road_height(road, c["roadStation"].as_f64().unwrap_or(0.0));
        let zt = gradient_at(list(t, "heights"), c["trackStation"].as_f64().unwrap_or(0.0)).filter(|z| z.is_finite());
        heights.push(json!({
            "trackId": c["trackId"], "road": zr.map(number).unwrap_or(Value::Null), "track": zt.map(number).unwrap_or(Value::Null),
        }));
        let (Some(zr), Some(zt)) = (zr, zt) else { continue };
        let (free, needed) = if rail {
            (zt - TRACK_DEPTH - depth - zr, zr + clearance + depth + TRACK_DEPTH)
        } else {
            (zr - PAVEMENT - depth - zt, zt + clearance + depth + PAVEMENT)
        };
        available = Some(available.map_or(free, |a: f64| a.min(free)));
        need = Some(need.map_or(needed, |n: f64| n.max(needed)));
    }
    // The outline: a rectangle round the crossings' middle, along what the bridge carries.
    let (mut cx, mut cy) = (0.0, 0.0);
    for (c, _) in &found {
        cx += c["point"][0].as_f64().unwrap_or(0.0);
        cy += c["point"][1].as_f64().unwrap_or(0.0);
    }
    let n = found.len() as f64;
    let (cx, cy) = (cx / n, cy / n);
    let mid = (rs[0] + rs[rs.len() - 1]) / 2.0;
    let bearing = if rail {
        let (c, t) = &found[found.len() / 2];
        point_at_station(t, c["trackStation"].as_f64().unwrap_or(0.0)).map(|(_, b)| b)
    } else {
        road_point(road, mid).map(|(_, b)| b)
    }
    .unwrap_or(0.0)
    .to_radians();
    let (along, across) = ([bearing.sin(), bearing.cos()], [bearing.cos(), -bearing.sin()]);
    let corner = |a: f64, b: f64| json!([number(cx + a * along[0] + b * across[0]), number(cy + a * along[1] + b * across[1])]);
    let (hl, hw) = (length / 2.0, width / 2.0);
    let outline = vec![corner(-hl, -hw), corner(hl, -hw), corner(hl, hw), corner(-hl, hw)];
    json!({
        "over": if rail { "rail" } else { "road" },
        "station": number(mid),
        "crossings": found.iter().map(|(c, _)| c.clone()).collect::<Vec<_>>(),
        "angle": number(angle),
        "spanSquare": number(square),
        "span": number(span),
        "thickness": number(depth),
        "wall": number(wall),
        "length": number(length),
        "width": number(width),
        "load": if rail { "LM71" } else { "LM1" },
        "kind": bridge.get("kind").cloned().unwrap_or(json!("halfFrame")),
        "material": bridge.get("material").cloned().unwrap_or(json!("concrete")),
        "clearance": number(clearance),
        "available": available.map(number).unwrap_or(Value::Null),
        "ok": available.map(|a| json!(a >= clearance - 1e-6)).unwrap_or(Value::Null),
        "needed": need.map(number).unwrap_or(Value::Null),
        "heights": heights,
        "outline": outline,
    })
}

/// The stretch of the road a bridge spans where the road runs over it, (from, to) along the road — what the
/// earthwork leaves out; none where the railway runs over the road.
pub fn road_gap(design: &Value) -> Option<(f64, f64)> {
    if design.get("over").and_then(Value::as_str) != Some("road") {
        return None;
    }
    let s = design.get("station")?.as_f64()?;
    let half = design.get("length")?.as_f64()? / 2.0;
    Some((s - half, s + half))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn straight(id: &str, a: [f64; 2], b: [f64; 2], bearing: f64, z: f64) -> Value {
        let length = ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt();
        json!({
            "id": id, "epsg": 25832,
            "elements": [{ "elementType": "straight", "startNode": a, "endNode": b, "bearing": bearing, "length": length, "cant": 0 }],
            "heights": [{ "station": 0.0, "z": z }, { "station": length, "z": z }],
            "lanes": [{ "side": "right", "width": 3.5 }, { "side": "left", "width": 3.5 }],
            "edges": { "left": 1.5, "right": 1.5 },
        })
    }

    /// A road running east 200 m, 9 m above two tracks running north 4 m apart that it crosses square.
    fn scene() -> (Value, Vec<Value>) {
        let road = straight("r", [600000.0, 5600000.0], [600200.0, 5600000.0], 90.0, 109.0);
        let t1 = straight("t1", [600098.0, 5599900.0], [600098.0, 5600100.0], 0.0, 100.0);
        let t2 = straight("t2", [600102.0, 5599900.0], [600102.0, 5600100.0], 0.0, 100.0);
        (road, vec![t1, t2])
    }

    #[test]
    fn a_road_crossing_two_tracks_finds_one_bridge() {
        let (road, tracks) = scene();
        let c = crossings(&road, &tracks);
        assert_eq!(c.len(), 2);
        assert!((c[0]["roadStation"].as_f64().unwrap() - 98.0).abs() < 1e-6);
        assert!((c[0]["angle"].as_f64().unwrap() - 90.0).abs() < 1e-6);
        let g = candidates(&road, &tracks);
        assert_eq!(g.len(), 1);
        assert_eq!(g[0]["trackIds"], json!(["t1", "t2"]));
        assert!((g[0]["station"].as_f64().unwrap() - 100.0).abs() < 1e-6);
    }

    #[test]
    fn the_road_over_two_tracks() {
        let (road, tracks) = scene();
        let d = design(&json!({ "station": 100.0, "over": "road", "trackIds": ["t1", "t2"] }), &road, &tracks);
        // 4 m between the tracks and 3.5 m either side to the walls: 11 m; L/15 → 0.75 m.
        assert!((d["span"].as_f64().unwrap() - 11.0).abs() < 1e-6, "{}", d["span"]);
        assert!((d["thickness"].as_f64().unwrap() - 0.75).abs() < 1e-9);
        assert!((d["length"].as_f64().unwrap() - 12.5).abs() < 1e-9);
        assert!((d["width"].as_f64().unwrap() - 10.5).abs() < 1e-9);
        // 9 m − 0.10 − 0.75 = 8.15 m over the top of rail.
        assert!((d["available"].as_f64().unwrap() - 8.15).abs() < 1e-9);
        assert_eq!(d["ok"], json!(true));
        assert!((d["needed"].as_f64().unwrap() - (100.0 + 5.7 + 0.75 + 0.1)).abs() < 1e-9);
        assert_eq!(road_gap(&d), Some((93.75, 106.25)));
    }

    #[test]
    fn the_railway_over_the_road() {
        let (mut road, tracks) = scene();
        road["heights"] = json!([{ "station": 0.0, "z": 94.0 }, { "station": 200.0, "z": 94.0 }]);
        let d = design(
            &json!({ "station": 100.0, "over": "rail", "trackIds": ["t1", "t2"], "clearance": 4.5 }),
            &road,
            &tracks,
        );
        // The road's formation 10 m and 1 m either side: 12 m; L/10 → 1.20 m.
        assert!((d["span"].as_f64().unwrap() - 12.0).abs() < 1e-6);
        assert!((d["thickness"].as_f64().unwrap() - 1.2).abs() < 1e-9);
        assert_eq!(d["load"], json!("LM71"));
        // 100 − 0.75 − 1.20 − 94 = 4.05 m: less than the 4.50 asked.
        assert!((d["available"].as_f64().unwrap() - 4.05).abs() < 1e-9);
        assert_eq!(d["ok"], json!(false));
        assert_eq!(road_gap(&d), None);
    }

    #[test]
    fn a_skew_crossing_spans_further() {
        let road = straight("r", [600000.0, 5600000.0], [600200.0, 5600000.0], 90.0, 109.0);
        // A track running north-east crosses at 45°.
        let t = straight("t", [600000.0, 5599900.0], [600200.0, 5600100.0], 45.0, 100.0);
        let d = design(&json!({ "station": 100.0, "over": "road", "trackIds": ["t"] }), &road, &[t]);
        assert!((d["angle"].as_f64().unwrap() - 45.0).abs() < 1e-6);
        assert!((d["span"].as_f64().unwrap() - 7.0 / 45f64.to_radians().sin()).abs() < 1e-6);
    }

    #[test]
    fn depths_by_span_and_load() {
        assert_eq!(deck_depth(5.0, false), 0.5);
        assert_eq!(deck_depth(20.0, false), 1.35);
        assert_eq!(deck_depth(5.0, true), 0.7);
        assert_eq!(deck_depth(12.0, true), 1.2);
        assert_eq!(deck_depth(12.002, true), 1.2);
        assert_eq!(deck_depth(12.1, true), 1.25);
    }
}
