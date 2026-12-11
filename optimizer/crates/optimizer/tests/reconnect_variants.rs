// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! Reconnecting by variants (decision 0029): the four stages run as the app
//! runs them — the variants shared out in parts, as among several workers.

mod common;

use rail_across_optimizer::geometry::{Profile, Pt, arc_forward, transition_end};
use rail_across_optimizer::reconnect::chain_polyline;
use rail_across_optimizer::reconnect_arcs::variants::variants_payload;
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

/// The request between the chain's first and last element (two straights), its arcs as the panel offers them.
fn request(els: &[El], speed: f64, tol: f64, arcs: Value, transitions: Value, variants: Value) -> Value {
    let last = els.len() - 1;
    json!({
        "dep": as_pick(&els[0], "end", false), "arr": as_pick(&els[last], "start", false),
        "points": points_of(els), "tolerance": tol, "speed": speed,
        "cantModel": {"coeff": 6.5, "defCoeff": 11.8, "defMin": 60, "max": 160, "step": 5},
        "lMin": 0.4 * speed, "arcs": arcs, "transitions": transitions, "variants": variants,
    })
}

/// The four stages, the variants in `parts` parts and the chosen refined one by one.
fn run(rules: &Rules, req: &Value, count: usize, parts: usize) -> (Value, usize) {
    let stage = |v: Value| -> Value {
        let mut r = req.clone();
        for (k, x) in v.as_object().unwrap() {
            r["variants"][k] = x.clone();
        }
        variants_payload(rules, &r).unwrap()
    };
    let t0 = std::time::Instant::now();
    let mut found = Vec::new();
    for p in 0..parts {
        let (from, to) = (p * count / parts, (p + 1) * count / parts);
        let a = stage(json!({"stage": "sample", "seed": 7, "from": from, "to": to}));
        found.extend(a["found"].as_array().unwrap().iter().cloned());
        eprintln!("part {p}: laid {} rejected {}", a["laid"], a["rejected"]);
    }
    let kept = found.len();
    eprintln!("sample {:?}", t0.elapsed());
    let t0 = std::time::Instant::now();
    let chosen = stage(json!({"stage": "select", "found": found}))["chosen"].as_array().unwrap().clone();
    let mut refined = Vec::new();
    for c in chosen {
        let a = stage(json!({"stage": "refine", "chosen": [c]}));
        refined.extend(a["refined"].as_array().unwrap().iter().cloned());
    }
    eprintln!("refine {:?}", t0.elapsed());
    let t0 = std::time::Instant::now();
    let a = stage(json!({"stage": "pick", "refined": refined}));
    eprintln!("pick {:?}", t0.elapsed());
    (a, kept)
}

#[test]
fn of_many_variants_the_fastest_the_closest_and_a_compromise_are_answered() {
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
    let req = request(
        &old,
        80.0,
        0.10,
        json!([{"rMin": 640, "rMax": 1000, "r0": 800, "l0": 300}]),
        json!(["regular", "regular"]),
        json!({"speedCap": 160}),
    );
    let mut req = req;
    req["t0"] = json!([60, 60]);
    let t0 = std::time::Instant::now();
    let (a, kept) = run(&rules, &req, 120, 4);
    eprintln!("variants: {:?}, {kept} of 120 kept", t0.elapsed());
    let sols = a["solutions"].as_array().unwrap_or_else(|| panic!("{a}"));
    assert!(kept > 0 && !sols.is_empty(), "{a}");
    for s in sols {
        let r = &s["reconnect"];
        eprintln!(
            "{}: v={} max={} arcs={} transitions={}",
            r["role"],
            r["speed"],
            r["max"],
            r["arcs"],
            r["transitions"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| format!("{}/{}", t["form"], t["length"]))
                .collect::<Vec<_>>()
                .join(" ")
        );
        assert!(r["within"] == true && r["placed"] == true, "{r}");
        assert!(
            rules.catalogue.rank(s["worst"].as_str().unwrap_or("ok")) < rules.catalogue.rank("approval"),
            "{}",
            s["worst"]
        );
        let v = r["speed"].as_f64().unwrap();
        assert!(v >= 80.0);
        for arc in r["arcs"].as_array().unwrap() {
            assert!(
                rules.reg.speed(arc["radius"].as_f64().unwrap().abs(), arc["cant"].as_f64().unwrap(), false) >= v - 1e-6,
                "{arc}"
            );
        }
    }
    assert_eq!(sols[0]["reconnect"]["role"], "fastest");
    if sols.len() > 1 {
        assert_eq!(sols[1]["reconnect"]["role"], "closest");
        assert!(sols[0]["reconnect"]["speed"].as_f64() >= sols[1]["reconnect"]["speed"].as_f64());
        assert!(sols[1]["reconnect"]["max"].as_f64() <= sols[0]["reconnect"]["max"].as_f64());
    }
}

/// The old curve of two arcs turning one way, as the panel offers it.
fn two_arcs() -> (Vec<El>, Value) {
    let old = build(
        &[
            S::Straight(200.0),
            S::Transition(60.0, None, Some(900.0)),
            S::Arc(200.0, 900.0),
            S::Transition(40.0, Some(900.0), Some(600.0)),
            S::Arc(200.0, 600.0),
            S::Transition(60.0, Some(600.0), None),
            S::Straight(200.0),
        ],
        Profile::Clothoid,
    );
    let arcs = json!([{"rMin": 700, "rMax": 1100, "r0": 900, "l0": 200}, {"rMin": 480, "rMax": 750, "r0": 600, "l0": 200}]);
    (old, arcs)
}

/// The genomes the first stage lays with `variants` asked for.
fn sampled(variants: Value) -> Vec<Value> {
    let catalogue = common::catalogue();
    let rules = Rules::new(&catalogue).unwrap();
    let (old, arcs) = two_arcs();
    let mut req = request(&old, 80.0, 0.5, arcs, json!(["regular", "regular", "regular"]), variants);
    req["variants"]["stage"] = json!("sample");
    req["variants"]["seed"] = json!(3);
    req["variants"]["from"] = json!(0);
    req["variants"]["to"] = json!(60);
    let a = variants_payload(&rules, &req).unwrap();
    a["found"]
        .as_array()
        .unwrap_or_else(|| panic!("{a}"))
        .iter()
        .map(|f| f["genome"].clone())
        .collect()
}

#[test]
fn no_variant_has_more_arcs_than_the_old_curve_where_none_may_be_added() {
    let counts = |v: Value| sampled(v).iter().map(|g| g["arcs"].as_array().unwrap().len()).collect::<Vec<_>>();
    let free = counts(json!({"speedCap": 120}));
    assert!(free.iter().any(|n| *n > 2), "with arcs added some variant has more than two: {free:?}");
    let held = counts(json!({"speedCap": 120, "moreArcs": false}));
    assert!(!held.is_empty());
    assert!(held.iter().all(|n| *n <= 2), "{held:?}");
}

#[test]
fn no_variant_has_more_cant_than_asked() {
    let cants = |v: Value| -> Vec<f64> {
        sampled(v)
            .iter()
            .flat_map(|g| g["arcs"].as_array().unwrap().iter().filter_map(|a| a["u"].as_f64()).collect::<Vec<_>>())
            .collect()
    };
    let free = cants(json!({"speedCap": 160}));
    assert!(free.iter().any(|u| *u > 40.0), "{free:?}");
    let held = cants(json!({"speedCap": 160, "maxCant": 40}));
    assert!(!held.is_empty());
    assert!(held.iter().all(|u| *u <= 40.0 + 1e-9), "{held:?}");
}
