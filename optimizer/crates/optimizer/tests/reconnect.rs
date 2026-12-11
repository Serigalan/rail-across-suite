// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Reconnecting existing elements, held to what the Python service found for
//! the same round trips (tests/data/reconnect_python.json, the cases of its
//! verify_reconnect.py, recorded 2026-11-03): an ideal chain built forwards,
//! its axis taken every centimetre as the app takes it, the elements between
//! two neighbours handed over as the stretch to replace.

mod common;

use rail_across_optimizer::geometry::{Profile, Pt, arc_forward, transition_end};
use rail_across_optimizer::reconnect::{chain_polyline, reconnect_payload};
use rail_across_optimizer::rules::Rules;
use rail_across_optimizer::splice::{El, Role, arc, straight, transition};
use serde_json::{Value, json};

const P0: Pt = (500000.0, 5600000.0);

enum S {
    Straight(f64),
    Arc(f64, f64),
    Transition(f64, Option<f64>, Option<f64>),
}

/// An ideal chain from P0 heading east.
fn build(specs: &[S], profile: Profile) -> Vec<El> {
    let (mut p, mut b) = (P0, 90.0_f64);
    let mut els = Vec::new();
    for s in specs {
        match *s {
            S::Straight(l) => {
                let q = (p.0 + l * b.to_radians().sin(), p.1 + l * b.to_radians().cos());
                els.push(straight(p, q, Role::New));
                p = q;
            }
            S::Arc(l, r) => {
                let (q, nb) = arc_forward(p.0, p.1, b, r, l / r.abs());
                els.push(arc(p, q, r, Role::New).unwrap());
                (p, b) = (q, nb);
            }
            S::Transition(l, r1, r2) => {
                let (e, n, nb) = transition_end(p.0, p.1, b, l, r1, r2, profile);
                els.push(transition(p, b, l, r1, r2, profile, Some((e, n)), Some(nb)));
                (p, b) = ((e, n), nb);
            }
        }
    }
    els
}

/// An element as the app hands it over — or, `virtual_`, the point it ends in.
fn as_pick(el: &El, join_at: &str, virtual_: bool) -> Value {
    if virtual_ {
        let at = if join_at == "end" { el.end } else { el.start };
        let r = if el.kind == 2 {
            if join_at == "end" { el.r2 } else { el.r1 }
        } else {
            el.radius
        };
        let b = if join_at == "end" { el.end_bearing() } else { el.bearing };
        return json!({"start": [at.0, at.1], "end": [at.0, at.1], "bearing": b, "radius": r, "length": 0, "joinAt": join_at});
    }
    json!({"start": [el.start.0, el.start.1], "end": [el.end.0, el.end.1], "bearing": el.end_bearing(), "radius": el.radius, "length": el.length, "joinAt": join_at})
}

/// The axis every centimetre, packed as the app sends it.
fn points_of(els: &[El]) -> Value {
    let poly = chain_polyline(els);
    let mut st = vec![0.0];
    for w in poly.windows(2) {
        st.push(st.last().unwrap() + (w[1].0 - w[0].0).hypot(w[1].1 - w[0].1));
    }
    let total = *st.last().unwrap();
    let mut s: Vec<f64> = (0..).map(|i| f64::from(i) * 0.01).take_while(|s| *s < total).collect();
    s.push(total);
    let mut j = 0;
    let pts: Vec<Pt> = s
        .iter()
        .map(|&s| {
            while j + 2 < st.len() && st[j + 1] < s {
                j += 1;
            }
            let t = if st[j + 1] > st[j] {
                ((s - st[j]) / (st[j + 1] - st[j])).clamp(0.0, 1.0)
            } else {
                0.0
            };
            (poly[j].0 + t * (poly[j + 1].0 - poly[j].0), poly[j].1 + t * (poly[j + 1].1 - poly[j].1))
        })
        .collect();
    let (e0, n0) = pts[0];
    json!({
        "e0": e0, "n0": n0,
        "de": pts.iter().map(|p| ((p.0 - e0) * 1000.0).round_ties_even() as i64).collect::<Vec<_>>(),
        "dn": pts.iter().map(|p| ((p.1 - n0) * 1000.0).round_ties_even() as i64).collect::<Vec<_>>(),
    })
}

#[allow(clippy::too_many_arguments)]
fn ask(rules: &Rules, els: &[El], dep: usize, arr: usize, tol: f64, speed: f64, virtual_: (bool, bool), extra: Value) -> Value {
    let lo = dep + usize::from(virtual_.0);
    let hi = arr - usize::from(virtual_.1);
    let mut req = json!({
        "dep": as_pick(&els[dep], "end", virtual_.0), "arr": as_pick(&els[arr], "start", virtual_.1),
        "points": points_of(&els[lo..=hi]), "tolerance": tol, "speed": speed,
        "cantModel": {"coeff": 6.5, "defCoeff": 11.8, "defMin": 60, "max": 160, "step": 5},
        "lMin": 0.4 * speed,
    });
    for (k, v) in extra.as_object().unwrap() {
        req[k] = v.clone();
    }
    reconnect_payload(rules, &req).unwrap()
}

#[test]
fn reconnecting_finds_what_the_service_found() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let curve = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(800.0)),
            S::Arc(300.0, 800.0),
            S::Transition(60.0, Some(800.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let long_bloss = build(
        &[
            S::Straight(435.0),
            S::Transition(188.0, None, Some(-1890.0)),
            S::Arc(659.0, -1890.0),
            S::Transition(188.0, Some(-1890.0), None),
            S::Straight(980.0),
        ],
        Profile::Bloss,
    );
    let plain = build(&[S::Straight(150.0), S::Arc(200.0, -1900.0), S::Straight(150.0)], c);
    let arcs = build(
        &[
            S::Arc(150.0, 600.0),
            S::Transition(40.0, Some(600.0), None),
            S::Straight(100.0),
            S::Transition(40.0, None, Some(900.0)),
            S::Arc(150.0, 900.0),
        ],
        c,
    );
    let s_curve = build(&[S::Straight(100.0), S::Arc(120.0, 500.0), S::Arc(120.0, -500.0), S::Straight(100.0)], c);
    let no = (false, false);
    let got: Vec<(&str, Value)> = vec![
        ("curve", ask(&rules, &curve, 0, 4, 0.10, 100.0, no, json!({}))),
        ("tight", ask(&rules, &curve, 0, 4, 0.0005, 160.0, no, json!({}))),
        ("fixed radius", ask(&rules, &curve, 0, 4, 0.50, 100.0, no, json!({"radius": 900}))),
        ("long bloss", ask(&rules, &long_bloss, 0, 4, 0.05, 160.0, no, json!({"transition": "bloss"}))),
        ("plain arc", ask(&rules, &plain, 0, 2, 0.05, 60.0, no, json!({}))),
        ("fixed neighbours", ask(&rules, &curve, 0, 4, 0.15, 100.0, (true, true), json!({}))),
        ("one circle", ask(&rules, &curve, 1, 3, 0.10, 100.0, (true, true), json!({}))),
        ("arc and straight", ask(&rules, &arcs, 0, 2, 0.10, 80.0, no, json!({}))),
        ("two arcs", ask(&rules, &arcs, 0, 4, 0.10, 80.0, no, json!({}))),
        ("reverse curve", ask(&rules, &s_curve, 0, 3, 0.05, 60.0, no, json!({}))),
    ];
    let want: Vec<Value> = serde_json::from_str(include_str!("data/reconnect_python.json")).unwrap();
    let mut failures = Vec::new();
    for ((name, got), want) in got.iter().zip(&want) {
        assert_eq!(*name, want["name"]);
        let want = &want["answer"];
        if want.get("error").is_some() {
            if got.get("error") != want.get("error") {
                failures.push(format!("{name}: {:?} want {}", got.get("error"), want["error"]));
            }
            continue;
        }
        let sols = got["solutions"].as_array().unwrap();
        let summary = |s: &Value| {
            let r = &s["reconnect"];
            format!(
                "{} R={} u={} within={} max={} worst={}",
                r["variant"], r["radius"], r["cant"], r["within"], r["max"], s["worst"]
            )
        };
        let wants = want.as_array().unwrap();
        // The transitions fitted to the old axis steer clear of what the rules do not allow (from
        // "Zustimmung erforderlich" on): where the service's fit was such, ours is held only to its variant.
        let forbidden = |worst: &Value| rules.catalogue.rank(worst.as_str().unwrap_or("ok")) >= rules.catalogue.rank("approval");
        // Each variant against the service's; the order may differ where a fit moved to what the rules allow.
        let same = |g: &Value, w: &Value| {
            g["reconnect"]["variant"]["lengths"] == w["variant"]["lengths"] && g["reconnect"]["variant"]["arcJoin"] == w["variant"]["arcJoin"]
        };
        let ok = sols.len() == wants.len()
            && wants.iter().all(|w| {
                let Some(g) = sols.iter().find(|g| same(g, w)) else { return false };
                let r = &g["reconnect"];
                if w["variant"]["lengths"] == "fitted" && forbidden(&w["worst"]) {
                    return true;
                }
                r["variant"]["lengths"] == w["variant"]["lengths"]
                    && r["variant"]["arcJoin"] == w["variant"]["arcJoin"]
                    && match (r["radius"].as_f64(), w["radius"].as_f64()) {
                        // Signed as the arc turns now (+ right); the service's radii have no sign.
                        (Some(a), Some(b)) => (a.abs() - b.abs()).abs() <= 1.0,
                        (None, None) => true,
                        _ => false,
                    }
                    && r["within"] == w["within"]
                    && (r["max"].as_f64().unwrap() - w["max"].as_f64().unwrap()).abs() <= 0.002
                    && g["worst"] == w["worst"]
            });
        if !ok {
            failures.push(format!(
                "{name}:\n  got  {}\n  want {}",
                sols.iter().map(summary).collect::<Vec<_>>().join("\n       "),
                wants
                    .iter()
                    .map(|w| format!(
                        "{} R={} u={} within={} max={} worst={}",
                        w["variant"], w["radius"], w["cant"], w["within"], w["max"], w["worst"]
                    ))
                    .collect::<Vec<_>>()
                    .join("\n       ")
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
    // Where the service's fit was not allowed, ours finds one that is.
    for name in ["curve", "plain arc", "two arcs"] {
        let (_, got) = got.iter().find(|(n, _)| *n == name).unwrap();
        let fitted = got["solutions"]
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["reconnect"]["variant"]["lengths"] == "fitted")
            .unwrap();
        assert!(!forbidden_worst(&rules, &fitted["worst"]), "{name}: {}", fitted["worst"]);
        assert_eq!(fitted["reconnect"]["within"], true, "{name}");
    }
}

fn forbidden_worst(rules: &Rules, worst: &Value) -> bool {
    rules.catalogue.rank(worst.as_str().unwrap_or("ok")) >= rules.catalogue.rank("approval")
}

// ── between two straights, one arc or several as asked (decision 0024) ──────

fn arcs_answer(rules: &Rules, els: &[El], tol: f64, speed: f64, arcs: Value, transitions: Value) -> Value {
    let last = els.len() - 1;
    ask(
        rules,
        els,
        0,
        last,
        tol,
        speed,
        (false, false),
        json!({"arcs": arcs, "transitions": transitions}),
    )
}

fn arcs_of(answer: &Value) -> &Vec<Value> {
    answer["solutions"][0]["reconnect"]["arcs"].as_array().unwrap_or_else(|| panic!("{answer}"))
}

#[test]
fn a_compound_curve_between_two_straights_is_found_again() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(&[S::Straight(200.0), S::Arc(150.0, 800.0), S::Arc(150.0, 500.0), S::Straight(200.0)], c);
    let a = arcs_answer(
        &rules,
        &old,
        0.05,
        60.0,
        json!([{"rMin": 600, "rMax": 1000, "cant": 0}, {"rMin": 400, "rMax": 700, "cant": 0}]),
        json!(["none", "none", "none"]),
    );
    let r = &a["solutions"][0]["reconnect"];
    let arcs = arcs_of(&a);
    assert!((arcs[0]["radius"].as_f64().unwrap() - 800.0).abs() <= 2.0, "{r}");
    assert!((arcs[1]["radius"].as_f64().unwrap() - 500.0).abs() <= 2.0, "{r}");
    assert!(r["max"].as_f64().unwrap() < 0.02 && r["within"] == true && r["placed"] == true, "{r}");
    // The chain: the departure's straight, two arcs, the arrival's straight — the straights kept as theirs.
    let roles: Vec<&str> = a["solutions"][0]["elements"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["role"].as_str().unwrap())
        .collect();
    assert_eq!(roles, ["dep", "new", "new", "arr"]);
}

#[test]
fn an_arc_keeps_to_its_radius_range_and_to_its_stretch() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(&[S::Straight(200.0), S::Arc(300.0, 800.0), S::Straight(200.0)], c);
    // A range above the old radius: the search ends at its lower bound, farther from the old axis.
    let a = arcs_answer(
        &rules,
        &old,
        1.0,
        60.0,
        json!([{"rMin": 900, "rMax": 1200, "cant": 0}]),
        json!(["none", "none"]),
    );
    let r = &a["solutions"][0]["reconnect"];
    assert_eq!(arcs_of(&a)[0]["radius"], 900.0, "{r}");
    assert!(r["max"].as_f64().unwrap() > 0.05, "{r}");
    // Two arcs, the first held to the first 300 m of the old axis.
    let a = arcs_answer(
        &rules,
        &old,
        1.0,
        60.0,
        json!([{"rMin": 500, "rMax": 2000, "cant": 0, "to": 300}, {"rMin": 500, "rMax": 2000, "cant": 0}]),
        json!(["none", "none", "none"]),
    );
    let arcs = arcs_of(&a);
    assert!(arcs[0]["to"].as_f64().unwrap() <= 300.05 && arcs[0]["kept"] == true, "{arcs:?}");
}

#[test]
fn the_transitions_take_the_length_asked_for_between_their_neighbours() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(800.0)),
            S::Arc(300.0, 800.0),
            S::Transition(60.0, Some(800.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let one = json!([{"rMin": 500, "rMax": 2000}]);
    let reg = arcs_answer(&rules, &old, 0.5, 100.0, one.clone(), json!(["regular", "regular"]));
    let min = arcs_answer(&rules, &old, 0.5, 100.0, one.clone(), json!(["minimum", "none"]));
    // Each transition at least its shortest — the Regellänge, the Mindestlänge — or none.
    let tr = |a: &Value, k: &str| -> Vec<f64> {
        a["solutions"][0]["reconnect"]["transitions"]
            .as_array()
            .unwrap_or_else(|| panic!("{a}"))
            .iter()
            .map(|t| t[k].as_f64().unwrap())
            .collect()
    };
    let (reg_l, reg_s, min_l, min_s) = (tr(&reg, "length"), tr(&reg, "shortest"), tr(&min, "length"), tr(&min, "shortest"));
    assert!(reg_s[0] > 0.0 && (reg_s[0] - reg_s[1]).abs() < 1e-6, "{reg_s:?}");
    assert!(reg_l.iter().zip(&reg_s).all(|(l, s)| l >= s), "{reg_l:?} {reg_s:?}");
    assert!(
        min_s[0] > 0.0 && min_s[0] <= reg_s[0] && min_l[0] >= min_s[0] && min_l[1] == 0.0,
        "{min_l:?} {reg_s:?}"
    );
}

#[test]
fn a_transition_is_lengthened_beyond_its_shortest_where_the_old_axis_asks() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    // Transitions of 150 m, far longer than the rules ask at 60 km/h.
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(150.0, None, Some(600.0)),
            S::Arc(200.0, 600.0),
            S::Transition(150.0, Some(600.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let a = arcs_answer(
        &rules,
        &old,
        0.05,
        60.0,
        json!([{"rMin": 400, "rMax": 900, "cant": 0}]),
        json!(["regular", "regular"]),
    );
    let r = &a["solutions"][0]["reconnect"];
    for t in r["transitions"].as_array().unwrap() {
        let (l, s) = (t["length"].as_f64().unwrap(), t["shortest"].as_f64().unwrap());
        // To the centimetre: rounded to it, not to the metre.
        assert!(s < 100.0 && (l - 150.0).abs() <= 2.0 && (l * 100.0 - (l * 100.0).round()).abs() < 1e-6, "{r}");
    }
    assert!((arcs_of(&a)[0]["radius"].as_f64().unwrap() - 600.0).abs() <= 3.0, "{r}");
    assert!(r["max"].as_f64().unwrap() < 0.05 && r["placed"] == true, "{r}");
}

#[test]
fn an_arc_with_its_own_speed_and_deficiency_permits_that_speed() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(&[S::Straight(200.0), S::Arc(150.0, 800.0), S::Arc(150.0, 500.0), S::Straight(200.0)], c);
    // The second arc at 100 km/h with 100 mm cant and 80 mm deficiency: 11.8 · 100² / 180 ≈ 656 m at least.
    let a = arcs_answer(
        &rules,
        &old,
        5.0,
        60.0,
        json!([{"rMin": 300, "rMax": 3000, "cant": 0}, {"rMin": 300, "rMax": 3000, "cant": 100, "speed": 100, "uf": 80}]),
        json!(["regular", "regular", "regular"]),
    );
    let r = &a["solutions"][0]["reconnect"];
    let arcs = arcs_of(&a);
    assert!(arcs[1]["radius"].as_f64().unwrap() >= 656.0, "{r}");
    assert_eq!(arcs[1]["speed"], 100.0);
    assert_eq!(arcs[0]["speed"], 60.0);
    assert!(arcs[1]["permitted"].as_f64().unwrap() >= 100.0 - 0.05, "{r}");
    // Each element at its speed: the second arc and the transitions beside it at 100 km/h.
    let speeds: Vec<f64> = a["solutions"][0]["elements"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["role"] == "new")
        .map(|e| e["speed"].as_f64().unwrap())
        .collect();
    assert_eq!(speeds, [60.0, 60.0, 100.0, 100.0, 100.0], "{speeds:?}");
    // A speed of 0 is no speed, a deficiency below 0 none.
    for arc in [json!({"rMin": 300, "rMax": 3000, "speed": 0}), json!({"rMin": 300, "rMax": 3000, "uf": -10})] {
        let req = json!({
            "dep": as_pick(&old[0], "end", false), "arr": as_pick(&old[3], "start", false),
            "points": points_of(&old[0..=3]), "tolerance": 5.0, "speed": 60.0,
            "arcs": [arc], "transitions": ["none", "none"],
        });
        assert!(reconnect_payload(&rules, &req).is_err());
    }
}

// ── optimized for speed (decision 0024) ─────────────────────────────────────

#[test]
fn optimized_for_speed_the_fastest_design_speed_that_fits_is_found() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let curve = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(800.0)),
            S::Arc(300.0, 800.0),
            S::Transition(60.0, Some(800.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let speed_of = |a: &Value| a["speed"].as_f64().unwrap_or_else(|| panic!("{a}"));
    let t0 = std::time::Instant::now();
    let tight = ask(&rules, &curve, 0, 4, 0.10, 250.0, (false, false), json!({"objective": "speed"}));
    let wide = ask(&rules, &curve, 0, 4, 1.00, 250.0, (false, false), json!({"objective": "speed"}));
    eprintln!("one arc: {:?}  tight {} wide {}", t0.elapsed(), speed_of(&tight), speed_of(&wide));
    // More room beside the old axis, no slower; the arc found permits the speed at the Regelwert.
    assert!(speed_of(&wide) >= speed_of(&tight), "{} {}", speed_of(&tight), speed_of(&wide));
    for a in [&tight, &wide] {
        let r = &a["solutions"][0]["reconnect"];
        let v = speed_of(a);
        assert_eq!(r["speed"], v);
        assert!(r["within"] == true, "{r}");
        assert!(
            rules.reg.speed(r["radius"].as_f64().unwrap(), r["cant"].as_f64().unwrap(), false) >= v - 1e-6,
            "{r}"
        );
    }
    // Capped below what fits: the cap.
    let capped = ask(&rules, &curve, 0, 4, 1.00, 60.0, (false, false), json!({"objective": "speed"}));
    assert_eq!(speed_of(&capped), 60.0);

    // Between two straights, two arcs with wide ranges: each permits the speed found.
    let old = build(&[S::Straight(200.0), S::Arc(150.0, 800.0), S::Arc(150.0, 500.0), S::Straight(200.0)], c);
    let t0 = std::time::Instant::now();
    let a = ask(
        &rules,
        &old,
        0,
        3,
        0.30,
        250.0,
        (false, false),
        json!({"objective": "speed", "arcs": [{"rMin": 300, "rMax": 3000}, {"rMin": 300, "rMax": 3000}], "transitions": ["regular", "regular", "regular"]}),
    );
    let v = speed_of(&a);
    eprintln!("two arcs: {:?}  {v}", t0.elapsed());
    let r = &a["solutions"][0]["reconnect"];
    assert!(r["within"] == true && r["placed"] == true, "{r}");
    for arc in r["arcs"].as_array().unwrap() {
        assert!(
            rules.reg.speed(arc["radius"].as_f64().unwrap(), arc["cant"].as_f64().unwrap(), false) >= v - 1e-6,
            "{arc}"
        );
    }
}

#[test]
fn each_transition_takes_the_form_asked_for() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(&[S::Straight(200.0), S::Arc(150.0, 800.0), S::Arc(150.0, 500.0), S::Straight(200.0)], c);
    let arcs = json!([{"rMin": 300, "rMax": 3000, "cant": 0}, {"rMin": 300, "rMax": 3000, "cant": 40}]);
    let a = ask(
        &rules,
        &old,
        0,
        3,
        5.0,
        60.0,
        (false, false),
        json!({"arcs": arcs, "transitions": ["regular", "regular", "regular"], "transitionForms": [null, "bloss", "clothoid"]}),
    );
    let r = &a["solutions"][0]["reconnect"];
    let forms: Vec<&str> = r["transitions"]
        .as_array()
        .unwrap_or_else(|| panic!("{a}"))
        .iter()
        .map(|t| t["form"].as_str().unwrap())
        .collect();
    assert_eq!(forms, ["clothoid", "bloss", "clothoid"]);
    let laid: Vec<&Value> = a["solutions"][0]["elements"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["elementType"] == "transition")
        .collect();
    let types: Vec<&str> = laid.iter().map(|e| e["transitionType"].as_str().unwrap()).collect();
    assert_eq!(types, ["clothoid", "bloss", "clothoid"]);
    // A form other than clothoid or Bloss is none.
    let req = json!({
        "dep": as_pick(&old[0], "end", false), "arr": as_pick(&old[3], "start", false),
        "points": points_of(&old[0..=3]), "tolerance": 5.0, "speed": 60.0,
        "arcs": [{"rMin": 300, "rMax": 3000}], "transitions": ["none", "none"], "transitionForms": ["sine", null],
    });
    assert!(reconnect_payload(&rules, &req).is_err());
}

/// A neighbour's `adjust` as the app sends it: the point that stays, the
/// transition between it and the arc, the arc's length, the radius range.
fn adjust_of(anchor: Pt, bearing: f64, ramp: f64, arc_length: f64, range: (f64, f64)) -> Value {
    json!({
        "anchor": [anchor.0, anchor.1], "anchorBearing": bearing, "anchorRadius": null,
        "transition": {"length": ramp, "form": "clothoid"}, "arcLength": arc_length, "rMin": range.0, "rMax": range.1,
    })
}

#[test]
fn the_neighbours_adjusted_take_the_radius_and_the_transition_the_old_axis_has() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    // Two curves with a straight between them; the stretch is the straight and its transitions.
    let old = build(
        &[
            S::Straight(100.0),
            S::Transition(50.0, None, Some(600.0)),
            S::Arc(200.0, 600.0),
            S::Transition(40.0, Some(600.0), None),
            S::Straight(100.0),
            S::Transition(40.0, None, Some(900.0)),
            S::Arc(200.0, 900.0),
            S::Transition(50.0, Some(900.0), None),
            S::Straight(100.0),
        ],
        c,
    );
    // The track as it is: the first curve's arc of 650 m — its transition from the same point.
    let now = build(&[S::Straight(100.0), S::Transition(50.0, None, Some(650.0)), S::Arc(200.0, 650.0)], c);
    let model = json!({"coeff": 6.5, "defCoeff": 11.8, "defMin": 60, "max": 160, "step": 5});
    let base = |dep: Value, arr: Value, points: Value| json!({"dep": dep, "arr": arr, "points": points, "tolerance": 0.05, "speed": 80.0, "cantModel": model, "lMin": 32.0});
    // As they are, the arc of 650 m does not follow the old axis.
    let kept = reconnect_payload(
        &rules,
        &base(as_pick(&now[2], "end", false), as_pick(&old[6], "start", false), points_of(&old[2..=6])),
    )
    .unwrap();
    assert!(
        kept["solutions"].as_array().is_none_or(|s| s.iter().all(|s| s["reconnect"]["within"] == false)),
        "{kept}"
    );

    let mut dep = as_pick(&now[2], "end", false);
    dep["adjust"] = adjust_of(now[1].start, now[1].bearing, 50.0, 200.0, (500.0, 800.0));
    let mut arr = as_pick(&old[6], "start", false);
    arr["adjust"] = adjust_of(old[7].end, old[7].end_bearing(), 50.0, 200.0, (700.0, 1100.0));
    let got = reconnect_payload(&rules, &base(dep, arr, points_of(&old[1..=7]))).unwrap();
    let best = &got["solutions"][0];
    let r = &best["reconnect"];
    assert_eq!(r["within"], true, "{r}");
    let adjusted = &r["adjusted"];
    assert!((adjusted[0]["radius"].as_f64().unwrap() - 600.0).abs() <= 3.0, "{adjusted}");
    assert!((adjusted[1]["radius"].as_f64().unwrap() - 900.0).abs() <= 5.0, "{adjusted}");
    assert!((adjusted[0]["transition"].as_f64().unwrap() - 50.0).abs() <= 2.0, "{adjusted}");
    // The chain begins with the departure's transition anew and ends with the arrival's, at the points that stay.
    let els = best["elements"].as_array().unwrap();
    assert_eq!(els[0]["role"], "depBefore");
    assert_eq!(els[els.len() - 1]["role"], "arrAfter");
    let at = |v: &Value| (v[0].as_f64().unwrap(), v[1].as_f64().unwrap());
    let (s, e) = (at(&els[0]["startNode"]), at(&els[els.len() - 1]["endNode"]));
    assert!((s.0 - old[1].start.0).hypot(s.1 - old[1].start.1) < 1e-6);
    assert!((e.0 - old[7].end.0).hypot(e.1 - old[7].end.1) < 1e-6);
    // A range that leaves out the radius the arc has is kept by every solution, the one as it is too.
    let mut dep = as_pick(&now[2], "end", false);
    dep["adjust"] = adjust_of(now[1].start, now[1].bearing, 50.0, 200.0, (680.0, 700.0));
    let narrow = reconnect_payload(&rules, &base(dep, as_pick(&old[6], "start", false), points_of(&old[1..=6]))).unwrap();
    for s in narrow["solutions"].as_array().unwrap() {
        let r = s["reconnect"]["adjusted"][0]["radius"].as_f64().unwrap();
        assert!((680.0..=700.0).contains(&r), "{r}");
    }
}

#[test]
fn between_two_straights_the_curves_beyond_them_adjusted_turn_the_straights() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    // Three curves; the middle one between two straights is laid again.
    let old = build(
        &[
            S::Straight(150.0),
            S::Transition(50.0, None, Some(600.0)),
            S::Arc(200.0, 600.0),
            S::Transition(50.0, Some(600.0), None),
            S::Straight(200.0),
            S::Transition(60.0, None, Some(-800.0)),
            S::Arc(150.0, -800.0),
            S::Transition(60.0, Some(-800.0), None),
            S::Straight(200.0),
            S::Transition(50.0, None, Some(700.0)),
            S::Arc(200.0, 700.0),
            S::Transition(50.0, Some(700.0), None),
            S::Straight(150.0),
        ],
        c,
    );
    // The track as it is: the first curve of 650 m from the same point — its straight turned.
    let now = build(
        &[
            S::Straight(150.0),
            S::Transition(50.0, None, Some(650.0)),
            S::Arc(200.0, 650.0),
            S::Transition(50.0, Some(650.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let model = json!({"coeff": 6.5, "defCoeff": 11.8, "defMin": 60, "max": 160, "step": 5});
    let line = |anchor: Pt, bearing: f64, r: f64, range: (f64, f64)| {
        json!({
            "anchor": [anchor.0, anchor.1], "anchorBearing": bearing, "anchorRadius": null, "radius": r, "cant": 0,
            "transition": {"length": 50, "form": "clothoid"}, "arcLength": 200, "inner": {"length": 50, "form": "clothoid"},
            "rMin": range.0, "rMax": range.1,
        })
    };
    let req = |dep: Value, arr: Value, points: Value| {
        json!({
            "dep": dep, "arr": arr, "points": points, "tolerance": 0.05, "speed": 80.0, "cantModel": model, "lMin": 32.0,
            "arcs": [{"rMin": 640, "rMax": 1000, "cant": null, "r0": 800, "l0": 150}],
            "transitions": ["regular", "regular"], "t0": [60, 60],
        })
    };
    let (dep0, arr0) = (as_pick(&now[4], "end", false), as_pick(&old[8], "start", false));
    // As it is, the straight turned does not lead along the old axis.
    let kept = reconnect_payload(&rules, &req(dep0.clone(), arr0.clone(), points_of(&old[4..=8]))).unwrap();
    assert!(
        kept["solutions"].as_array().is_none_or(|s| s.iter().all(|s| s["reconnect"]["within"] == false)),
        "{kept}"
    );

    let (mut dep, mut arr) = (dep0, arr0);
    dep["adjust"] = line(now[1].start, now[1].bearing, 650.0, (500.0, 800.0));
    arr["adjust"] = line(old[11].end, old[11].end_bearing(), 700.0, (560.0, 880.0));
    let got = reconnect_payload(&rules, &req(dep.clone(), arr.clone(), points_of(&old[1..=11]))).unwrap();
    let best = &got["solutions"][0];
    let r = &best["reconnect"];
    assert_eq!(r["within"], true, "{r}");
    let adjusted = &r["adjusted"];
    assert!((adjusted[0]["radius"].as_f64().unwrap() - 600.0).abs() <= 3.0, "{adjusted}");
    assert!((adjusted[0]["length"].as_f64().unwrap() - 200.0).abs() <= 3.0, "{adjusted}");
    assert!(adjusted[0]["inner"].as_f64().is_some(), "{adjusted}");
    // The chain: the curve beyond the departure's straight laid anew, the straight, the curve, the straight, the curve beyond.
    let roles: Vec<&str> = best["elements"].as_array().unwrap().iter().map(|e| e["role"].as_str().unwrap()).collect();
    assert_eq!(&roles[..4], ["depBefore", "depBefore", "depBefore", "dep"], "{roles:?}");
    assert_eq!(&roles[roles.len() - 4..], ["arr", "arrAfter", "arrAfter", "arrAfter"], "{roles:?}");

    // Only the transition: the radius held, the far transition as it is — the arc runs on or stops short on its circle.
    dep["adjust"]["rMin"] = json!(650);
    dep["adjust"]["rMax"] = json!(650);
    let held = reconnect_payload(&rules, &req(dep, arr, points_of(&old[1..=11]))).unwrap();
    let a = &held["solutions"][0]["reconnect"]["adjusted"][0];
    assert_eq!(a["radius"].as_f64().unwrap(), 650.0, "{a}");
    assert_eq!(a["transition"].as_f64().unwrap(), 50.0, "{a}");
}

#[test]
fn the_deviation_keeps_to_the_side_allowed() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    // A compound curve laid again as one arc: it cannot follow both radii, it lies to one side or crosses.
    let old = build(&[S::Straight(200.0), S::Arc(150.0, 800.0), S::Arc(150.0, 500.0), S::Straight(200.0)], c);
    let one = |extra: Value| {
        let mut e = json!({"arcs": [{"rMin": 300, "rMax": 2000, "cant": 0}], "transitions": ["none", "none"]});
        for (k, v) in extra.as_object().unwrap() {
            e[k] = v.clone();
        }
        ask(&rules, &old, 0, 3, 4.0, 60.0, (false, false), e)
    };
    let both = &one(json!({}))["solutions"][0]["reconnect"];
    assert!(both["left"].as_f64().unwrap() > 0.01 && both["right"].as_f64().unwrap() > 0.01, "{both}");
    for (side, other) in [("left", "right"), ("right", "left")] {
        let got = one(json!({ format!("tolerance{}", if side == "left" { "Right" } else { "Left" }): 0 }));
        let r = &got["solutions"][0]["reconnect"];
        // Only to the one side: the other held to the floor of five millimetres.
        assert_eq!(r["within"], true, "{side}: {r}");
        assert!(r[other].as_f64().unwrap() <= 0.005, "{side}: {r}");
        assert!(r[side].as_f64().unwrap() > 0.01, "{side}: {r}");
    }
}

// ── reverse curves, each arc turning the way its sign says ───────────────────

/// The new elements of the solution: (elementType, radius, length).
fn new_pieces(a: &Value) -> Vec<(String, Option<f64>, f64)> {
    a["solutions"][0]["elements"]
        .as_array()
        .unwrap_or_else(|| panic!("{a}"))
        .iter()
        .filter(|e| e["role"] == "new")
        .map(|e| {
            (
                e["elementType"].as_str().unwrap().to_string(),
                e["radius"].as_f64(),
                e["length"].as_f64().unwrap(),
            )
        })
        .collect()
}

#[test]
fn reverse_curves_with_a_straight_between_are_found_again_between_parallel_straights() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    // A Verschwenkung: right, a straight of 30 m, left — the two straights parallel.
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(600.0)),
            S::Arc(100.0, 600.0),
            S::Transition(60.0, Some(600.0), None),
            S::Straight(30.0),
            S::Transition(60.0, None, Some(-600.0)),
            S::Arc(100.0, -600.0),
            S::Transition(60.0, Some(-600.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let last = old.len() - 1;
    let a = ask(
        &rules,
        &old,
        0,
        last,
        0.05,
        60.0,
        (false, false),
        json!({
            "arcs": [{"rMin": 450, "rMax": 800, "cant": 0, "r0": 600, "l0": 100}, {"rMin": -450, "rMax": -800, "cant": 0, "r0": 600, "l0": 100}],
            "transitions": ["regular", "regular", "regular"], "t0": [60, 120, 60], "g0": [0, 30, 0],
        }),
    );
    let r = &a["solutions"][0]["reconnect"];
    let arcs = arcs_of(&a);
    assert!((arcs[0]["radius"].as_f64().unwrap() - 600.0).abs() <= 5.0, "{r}");
    assert!((arcs[1]["radius"].as_f64().unwrap() + 600.0).abs() <= 5.0, "{r}");
    assert!(r["within"] == true && r["placed"] == true, "{r}");
    // At the reverse joint: a transition out, the straight, a transition in.
    let joint = &r["transitions"][1];
    assert!((joint["gap"].as_f64().unwrap() - 30.0).abs() < 1.0, "{joint}");
    assert!(joint["length"].as_f64().unwrap() > 0.0 && joint["lengthIn"].as_f64().unwrap() > 0.0, "{joint}");
    let kinds: Vec<String> = new_pieces(&a).into_iter().map(|p| p.0).collect();
    assert_eq!(kinds, ["transition", "arc", "transition", "straight", "transition", "arc", "transition"], "{r}");
}

#[test]
fn two_bloss_transitions_meet_where_the_straight_between_is_asked_at_nothing() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let b = Profile::Bloss;
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(50.0, None, Some(500.0)),
            S::Arc(150.0, 500.0),
            S::Transition(50.0, Some(500.0), None),
            S::Transition(50.0, None, Some(-700.0)),
            S::Arc(80.0, -700.0),
            S::Transition(50.0, Some(-700.0), None),
            S::Straight(200.0),
        ],
        b,
    );
    let last = old.len() - 1;
    let a = ask(
        &rules,
        &old,
        0,
        last,
        0.05,
        60.0,
        (false, false),
        json!({
            "arcs": [{"rMin": 400, "rMax": 700, "cant": 0, "r0": 500, "l0": 150}, {"rMin": -500, "rMax": -900, "cant": 0, "r0": 700, "l0": 80}],
            "transitions": ["regular", "regular", "regular"], "transitionForms": ["bloss", "bloss", "bloss"],
            "t0": [50, 100, 50], "gaps": [null, 0, null],
        }),
    );
    let r = &a["solutions"][0]["reconnect"];
    let arcs = arcs_of(&a);
    assert!(arcs[0]["radius"].as_f64().unwrap() > 0.0 && arcs[1]["radius"].as_f64().unwrap() < 0.0, "{r}");
    assert!(r["within"] == true, "{r}");
    assert_eq!(r["transitions"][1]["gap"], 0.0, "{r}");
    // No straight between: the transition out of the first arc runs straight into the one into the second.
    let kinds: Vec<String> = new_pieces(&a).into_iter().map(|p| p.0).collect();
    assert_eq!(kinds, ["transition", "arc", "transition", "transition", "arc", "transition"], "{r}");
}

#[test]
fn radii_of_two_signs_in_one_arc_are_refused() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let old = build(&[S::Straight(200.0), S::Arc(300.0, 800.0), S::Straight(200.0)], Profile::Clothoid);
    let last = old.len() - 1;
    let req = json!({
        "dep": as_pick(&old[0], "end", false), "arr": as_pick(&old[last], "start", false),
        "points": points_of(&old[1..last]), "tolerance": 0.1, "speed": 60,
        "arcs": [{"rMin": -500, "rMax": 900}], "transitions": ["none", "none"],
    });
    assert!(reconnect_payload(&rules, &req).is_err());
}

#[test]
fn two_clothoids_meeting_between_reverse_arcs_are_laid_as_a_gleisschere() {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let c = Profile::Clothoid;
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(500.0)),
            S::Arc(150.0, 500.0),
            S::Transition(60.0, Some(500.0), None),
            S::Transition(60.0, None, Some(-500.0)),
            S::Arc(150.0, -500.0),
            S::Transition(60.0, Some(-500.0), None),
            S::Straight(200.0),
        ],
        c,
    );
    let last = old.len() - 1;
    let a = ask(
        &rules,
        &old,
        0,
        last,
        0.1,
        60.0,
        (false, false),
        json!({
            "arcs": [{"rMin": 400, "rMax": 700, "cant": 60, "r0": 500, "l0": 150}, {"rMin": -400, "rMax": -700, "cant": 60, "r0": 500, "l0": 150}],
            "transitions": ["regular", "regular", "regular"], "t0": [60, 120, 60], "gaps": [null, 0, null],
        }),
    );
    let sol = &a["solutions"][0];
    let r = &sol["reconnect"];
    let joint = &r["transitions"][1];
    // The same cant either side: both ramps of one length, both rails lifted by half the cant at the joint.
    let (l1, l2) = (joint["length"].as_f64().unwrap(), joint["lengthIn"].as_f64().unwrap());
    assert!((l1 - l2).abs() < 0.01, "{joint}");
    assert_eq!(joint["scissor"], 30.0, "{joint}");
    let ramps: Vec<&Value> = sol["elements"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|e| e["elementType"] == "transition" && e.get("cantStart").is_some())
        .collect();
    assert_eq!(ramps.len(), 2, "{sol}");
    assert_eq!(
        (ramps[0]["cantStart"].as_f64(), ramps[0]["cantEnd"].as_f64()),
        (Some(60.0), Some(30.0)),
        "{sol}"
    );
    assert_eq!(
        (ramps[1]["cantStart"].as_f64(), ramps[1]["cantEnd"].as_f64()),
        (Some(-30.0), Some(-60.0)),
        "{sol}"
    );
    // The rules take it as one: no error, LP.UB.10 kept.
    assert!(!forbidden_worst(&rules, &sol["worst"]), "{sol}");
    assert!(r["within"] == true, "{r}");
}
