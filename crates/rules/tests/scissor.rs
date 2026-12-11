// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Two straight ramps in the inflection of a reverse curve (LP.UB.10): only
//! as a Gleisschere, stated with the lift of both rails at the joint.

use rail_across_rules::alignment_check::{Context, RampsMeet, boundary_scope, element_scope, ramps_meet};
use rail_across_rules::check::check_track;
use rail_across_rules::element::Element;
use serde_json::{Value, json};

/// R 300 / R −300 at 70 km/h, 90 mm each, two clothoids meeting with the cants `mid` at the joint.
fn reverse(mid: (f64, f64), form: &str, lengths: (f64, f64)) -> Vec<Element> {
    serde_json::from_value(json!([
        { "elementType": "arc", "length": 100, "speed": 70, "radius": 300, "cant": 90 },
        { "elementType": "transition", "length": lengths.0, "speed": 70, "r1": 300, "r2": null, "transitionType": form, "cantStart": 90, "cantEnd": mid.0 },
        { "elementType": "transition", "length": lengths.1, "speed": 70, "r1": null, "r2": -300, "transitionType": form, "cantStart": mid.1, "cantEnd": -90 },
        { "elementType": "arc", "length": 100, "speed": 70, "radius": -300, "cant": -90 },
    ]))
    .unwrap()
}

/// What the rules not ok say at the joint between the two clothoids.
fn at_joint(els: &[Element]) -> Vec<String> {
    let out = check_track(els, Context::default()).unwrap();
    let joint = out["boundaries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|b| b["index"] == 1)
        .cloned()
        .unwrap_or(Value::Null);
    joint["results"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|r| r["severity"] != "ok")
        .map(|r| format!("{}:{}", r["id"].as_str().unwrap(), r["severity"].as_str().unwrap()))
        .collect()
}

fn num(scope: &[(&str, rail_across_rules::expr::Value)], name: &str) -> f64 {
    scope.iter().find(|(n, _)| *n == name).and_then(|(_, v)| v.as_num()).unwrap()
}

#[test]
fn two_straight_ramps_may_not_simply_meet() {
    let els = reverse((0.0, 0.0), "clothoid", (90.0, 90.0));
    assert_eq!(
        ramps_meet(&els, 1),
        Some(RampsMeet {
            scissor: false,
            lift: 0.0,
            misfit: 0.0
        })
    );
    assert_eq!(at_joint(&els), ["LP.UB.10:error"]);
}

#[test]
fn they_meet_as_a_gleisschere() {
    let els = reverse((45.0, -45.0), "clothoid", (90.0, 90.0));
    assert_eq!(
        ramps_meet(&els, 1),
        Some(RampsMeet {
            scissor: true,
            lift: 45.0,
            misfit: 0.0
        })
    );
    assert!(at_joint(&els).is_empty(), "{:?}", at_joint(&els));
    let b = boundary_scope(&els, 1);
    assert_eq!((num(&b, "prev.cant_end"), num(&b, "next.cant_start")), (0.0, 0.0));
    let e = element_scope(&els, 1, Context::default());
    assert_eq!((num(&e, "physics.delta_u"), num(&e, "physics.ramp_slope")), (90.0, 2000.0));
}

#[test]
fn a_gleisschere_whose_rails_do_not_run_straight_through_is_none() {
    let els = reverse((40.0, -40.0), "clothoid", (90.0, 90.0));
    assert_eq!(ramps_meet(&els, 1).unwrap().misfit, 5.0);
    assert_eq!(at_joint(&els), ["LP.UB.10:error"]);
    let uneven = reverse((36.0, -36.0), "clothoid", (90.0, 60.0));
    assert!((ramps_meet(&uneven, 1).unwrap().misfit - 18.0).abs() < 1e-9);
    assert_eq!(at_joint(&uneven), ["LP.UB.10:error"]);
}

#[test]
fn curved_ramps_may_meet() {
    let els = reverse((0.0, 0.0), "bloss", (90.0, 90.0));
    assert_eq!(ramps_meet(&els, 1), None);
    assert!(!at_joint(&els).contains(&"LP.UB.10:error".to_string()));
}
