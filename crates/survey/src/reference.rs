// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A reference axis (Bestandsachse, decision 0023): a survey's alignment kept
//! with its design elements — as a track's, by row in the record, chained from
//! the first start point — and its gradient with the vertical curves, both
//! stationed from 0 at the first point; `startStation` is that point's
//! station along the survey (its kilometrage), which the shift values and the
//! longitudinal section read the axis by.

use rail_across_js::{generate_id, get, js_number, number, truthy};
use rail_across_track::heights::{gradient_at, slice_heights};
use rail_across_track::platforms::point_at_station;
use serde_json::{Map, Value, json};

fn elements(axis: &Value) -> &[Value] {
    get(axis, "elements").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn heights(axis: &Value) -> &[Value] {
    get(axis, "heights").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[])
}

fn station(p: &Value) -> f64 {
    get(p, "station").and_then(Value::as_f64).unwrap_or(f64::NAN)
}

/// How long an axis is [m]: its elements one after the other.
pub fn axis_length(axis: &Value) -> f64 {
    elements(axis).iter().map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0)).sum()
}

/// The station of an axis' first point (its kilometrage along the survey).
pub fn start_station(axis: &Value) -> f64 {
    get(axis, "startStation").and_then(Value::as_f64).filter(|s| s.is_finite()).unwrap_or(0.0)
}

/// Whether an axis states its heights: a gradient of two points at the least.
pub fn has_heights(axis: &Value) -> bool {
    heights(axis).len() >= 2
}

/// The axis as the track functions read a plan: its elements in its plane.
fn plan(axis: &Value) -> Value {
    json!({ "elements": elements(axis), "epsg": axis.get("epsg") })
}

/// What a reference axis keeps of an element: its design — the members a plan states by column (core 6.0) but the
/// design speed. What a track's element carries beyond it (a speed, a switch's route, what is drawn of it) a
/// surveyed axis does not have, and the format holds none of it for one.
const DESIGN: &[&str] = &[
    "elementType",
    "startNode",
    "endNode",
    "bearing",
    "endBearing",
    "length",
    "radius",
    "r1",
    "r2",
    "transitionType",
    "cant",
    "cantStart",
    "cantEnd",
];

/// A reference axis from an alignment and its gradient (`buildReferenceAxis`): the alignment's elements kept with
/// their design ([`DESIGN`]), the gradient — stationed along the survey as `startStation` is —
/// brought to the axis' own stations and cut to its length, its vertical curves with it.
pub fn build_reference_axis(o: &Value) -> Result<Value, String> {
    let rows: Vec<Value> = o
        .get("elements")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|e| get(e, "length").and_then(Value::as_f64).is_some_and(|l| l > 0.0))
        .map(|e| {
            let el: Map<String, Value> = e
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(k, _)| DESIGN.contains(&k.as_str()))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            Value::Object(el)
        })
        .collect();
    let epsg = js_number(o.get("epsg"));
    if rows.is_empty() || !epsg.is_finite() {
        return Err("reference axis: no alignment".into());
    }
    let start = get(o, "startStation").and_then(Value::as_f64).filter(|s| s.is_finite()).unwrap_or(0.0);
    let length: f64 = rows.iter().map(|e| get(e, "length").and_then(Value::as_f64).unwrap_or(0.0)).sum();
    let gradient: Vec<Value> = o
        .get("gradient")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|p| station(p).is_finite() && get(p, "z").and_then(Value::as_f64).is_some_and(f64::is_finite))
        .map(|p| {
            let mut q = json!({ "station": number(station(p) - start), "z": p.get("z") });
            if let Some(rv) = get(p, "rv").and_then(Value::as_f64).filter(|r| *r > 0.0) {
                q["rv"] = number(rv);
            }
            q
        })
        .collect();
    let heights = slice_heights(Some(&gradient), 0.0, length).filter(|h| h.len() >= 2);
    let mut axis = json!({
        "id": get(o, "id").cloned().unwrap_or_else(|| json!(generate_id())),
        "name": o.get("name"), "epsg": number(epsg),
        "heightEpsg": if heights.is_some() && truthy(o.get("heightEpsg")) { number(js_number(o.get("heightEpsg"))) } else { Value::Null },
        "source": { "tra": o.get("tra"), "gra": if heights.is_some() { get(o, "gra").cloned().unwrap_or(Value::Null) } else { Value::Null }, "importedAt": o.get("importedAt") },
        "startStation": number(start),
        "elements": rows,
    });
    if let Some(h) = heights {
        axis["heights"] = Value::Array(h);
    }
    Ok(axis)
}

/// The stations an axis covers along the survey (`axisRange`).
pub fn axis_range(axis: &Value) -> (f64, f64) {
    let s0 = start_station(axis);
    (s0, s0 + axis_length(axis))
}

/// The axis' point and bearing at a station along the survey.
pub fn axis_point(axis: &Value, at: f64) -> Option<([f64; 2], f64)> {
    let (p, bearing) = point_at_station(&plan(axis), at - start_station(axis))?;
    Some(([p.e, p.n], bearing))
}

/// The axis' height at a station along the survey — with its vertical curves —, none beyond its gradient.
pub fn axis_height(axis: &Value, at: f64) -> Option<f64> {
    let h = heights(axis);
    let s = at - start_station(axis);
    if h.len() < 2 || s < station(&h[0]) - 1e-9 || s > station(&h[h.len() - 1]) + 1e-9 {
        return None;
    }
    gradient_at(h, s).filter(|z| z.is_finite())
}

/// The axis as a polyline every `every` metres, its end included (`axisOutline`).
pub fn axis_outline(axis: &Value, every: f64) -> Vec<Value> {
    let (from, to) = axis_range(axis);
    let step = if every > 0.0 { every } else { 1.0 };
    let mut out = Vec::new();
    let mut s = from;
    while s < to - 1e-9 {
        if let Some((p, _)) = axis_point(axis, s) {
            out.push(json!([number(p[0]), number(p[1])]));
        }
        s += step;
    }
    if let Some((p, _)) = axis_point(axis, to) {
        out.push(json!([number(p[0]), number(p[1])]));
    }
    out
}

/// What is wrong with a reference axis as kept, or None (`referenceAxisDefect`).
pub fn reference_axis_defect(axis: &Value) -> Option<&'static str> {
    if !truthy(axis.get("id")) {
        return Some("id");
    }
    if !js_number(axis.get("epsg")).is_finite() {
        return Some("epsg");
    }
    let els = elements(axis);
    if els.is_empty()
        || els
            .iter()
            .any(|e| !get(e, "length").and_then(Value::as_f64).is_some_and(|l| l.is_finite() && l > 0.0))
    {
        return Some("elements");
    }
    if get(axis, "heights").is_some_and(|h| !h.is_null()) {
        let h = heights(axis);
        if h.len() < 2
            || h.windows(2).any(|w| !(station(&w[1]) >= station(&w[0])))
            || h.iter().any(|p| !get(p, "z").and_then(Value::as_f64).is_some_and(f64::is_finite))
        {
            return Some("heights");
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A straight 100 m east from (1000, 2000), then an arc of R 500 to the right, 50 m.
    fn alignment() -> Vec<Value> {
        vec![
            json!({ "elementType": "straight", "startNode": [1000.0, 2000.0], "endNode": [1100.0, 2000.0], "bearing": 90.0, "length": 100.0, "geometry": { "coordinates": [] } }),
            json!({ "elementType": "arc", "startNode": [1100.0, 2000.0], "endNode": [1149.9167, 1997.5004], "bearing": 90.0, "radius": 500.0, "length": 50.0 }),
        ]
    }

    #[test]
    fn keeps_the_elements_and_the_gradient_on_its_own_stations() {
        let a = build_reference_axis(&json!({
            "name": "Bestand", "epsg": 25832, "elements": alignment(), "startStation": 1200.0, "heightEpsg": 7837,
            "gradient": [{ "station": 1150.0, "z": 99.0 }, { "station": 1250.0, "z": 100.0, "rv": 5000.0 }, { "station": 1400.0, "z": 101.5 }],
        }))
        .unwrap();
        assert_eq!(a["elements"].as_array().unwrap().len(), 2);
        assert!(a["elements"][0].get("geometry").is_none());
        // Cut to the axis: from its first point (1200 → 0) to its end (150 m), the curve at 50 m kept.
        let h = a["heights"].as_array().unwrap();
        assert_eq!(station(&h[0]), 0.0);
        assert!((h[0]["z"].as_f64().unwrap() - 99.5).abs() < 1e-9);
        assert_eq!(h[1]["rv"], 5000.0);
        assert_eq!(station(&h[h.len() - 1]), 150.0);
        assert_eq!(a["heightEpsg"], 7837.0);
        assert_eq!(axis_range(&a), (1200.0, 1350.0));
        assert_eq!(reference_axis_defect(&a), None);
    }

    #[test]
    fn keeps_of_an_element_its_design_only() {
        // As Verm.ESN's elements come: each with a speed of 0, which a reference axis has no room for.
        let els: Vec<Value> = alignment()
            .into_iter()
            .map(|mut e| {
                e["speed"] = json!(0);
                e["renderCoords"] = json!([]);
                e
            })
            .collect();
        let a = build_reference_axis(&json!({ "epsg": 25832, "elements": els })).unwrap();
        let kept: Vec<Vec<&str>> = a["elements"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e.as_object().unwrap().keys().map(String::as_str).collect())
            .collect();
        assert_eq!(kept[0], ["elementType", "startNode", "endNode", "bearing", "length"]);
        assert_eq!(kept[1], ["elementType", "startNode", "endNode", "bearing", "radius", "length"]);
    }

    #[test]
    fn reads_point_and_height_by_the_survey_stations() {
        let a = build_reference_axis(&json!({
            "epsg": 25832, "elements": alignment(), "startStation": 1200.0,
            "gradient": [{ "station": 1200.0, "z": 100.0 }, { "station": 1350.0, "z": 101.5 }],
        }))
        .unwrap();
        let (p, b) = axis_point(&a, 1250.0).unwrap();
        assert!((p[0] - 1050.0).abs() < 1e-6 && (p[1] - 2000.0).abs() < 1e-6 && (b - 90.0).abs() < 1e-9);
        assert!((axis_height(&a, 1250.0).unwrap() - 100.5).abs() < 1e-9);
        assert_eq!(axis_height(&a, 1360.0), None);
        let line = axis_outline(&a, 10.0);
        assert_eq!(line.len(), 16);
    }

    #[test]
    fn says_what_is_wrong() {
        assert_eq!(reference_axis_defect(&json!({ "id": "a", "epsg": 25832, "elements": [] })), Some("elements"));
        assert_eq!(
            reference_axis_defect(&json!({ "id": "a", "epsg": 25832, "elements": alignment(), "heights": [{ "station": 0, "z": 1 }] })),
            Some("heights")
        );
        assert!(build_reference_axis(&json!({ "epsg": 25832, "elements": [] })).is_err());
    }
}
