// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! A crossover's turnout area worked out anew (decision 0021): two tracks 4.5 m apart, joined by two 500 – 1:12
//! (tests/data/crossover.json, as the Layout-Tool's turnoutArea.test.js builds it; the second track 0.5 m higher
//! there, here as each test sets it).

use rail_across_switch::sleepers::{SleeperOptions, catalogue_form};
use rail_across_switch::turnout_area::{Ask, SHOWN, SUBS, VARIANTS, next_variants, turnout_area, turnout_area_planes, turnout_area_variant};
use rail_across_track::heights::gradient_at;
use serde_json::{Value, json};

fn fixture() -> (Vec<Value>, Vec<Value>) {
    let p: Value = serde_json::from_str(include_str!("data/crossover.json")).unwrap();
    (p["tracks"].as_array().unwrap().clone(), p["switches"].as_array().unwrap().clone())
}

/// The fixture with the second track `dz` higher than the first, not 0.5 m.
fn apart(dz: f64) -> (Vec<Value>, Vec<Value>) {
    let (mut tracks, switches) = fixture();
    for t in tracks.iter_mut().filter(|t| t["id"] == "a2" || t["id"] == "l2") {
        for p in t["heights"].as_array_mut().unwrap() {
            p["z"] = json!(100.0 + dz);
        }
    }
    (tracks, switches)
}

fn opts() -> SleeperOptions<'static> {
    SleeperOptions {
        form_of: &catalogue_form,
        rail: None,
        lds_unknown: None,
    }
}

/// Asked with the boundaries 20 m before WA and 280 m behind it, 12 points, 20 ‰, a lift of `lift`, R 5000.
fn ask_with<'a>(bounds: &'a Value, lift: &'a Value, default_lift: f64, spans: &'a Value, empty: &'a Value) -> Ask<'a> {
    Ask {
        connection: "c",
        bounds,
        max_points: 12,
        max_change: 0.02,
        lift,
        default_lift,
        plane_back: 11.0,
        radius: empty,
        default_radius: 5000.0,
        radius_spans: spans,
        references: empty,
        bend: false,
        together: false,
    }
}

fn s(p: &Value) -> f64 {
    p["station"].as_f64().unwrap()
}
fn z(p: &Value) -> f64 {
    p["z"].as_f64().unwrap()
}
fn z_at(h: &[Value], st: f64) -> f64 {
    let i = h.iter().position(|p| s(p) >= st).unwrap().max(1);
    let (a, b) = (&h[i - 1], &h[i]);
    z(a) + (z(b) - z(a)) * (st - s(a)) / (s(b) - s(a))
}

#[test]
fn the_turnouts_lie_straight_and_the_connection_runs_on_at_each_lds() {
    let (tracks, switches) = apart(0.05);
    let (bounds, empty) = (json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.4, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let h = &r["heights"];
    // Before the boundary as it was, the boundary on the gradient as it was; WA one height on all three tracks.
    assert_eq!(h["a1"][0], json!({ "station": 0, "z": 100 }));
    assert_eq!(h["a1"][1], json!({ "station": 20, "z": 100 }));
    let (a1, l1, c) = (h["a1"].as_array().unwrap(), h["l1"].as_array().unwrap(), h["c"].as_array().unwrap());
    assert_eq!(z(a1.last().unwrap()), z(&l1[0]));
    assert_eq!(z(&c[0]), z(&l1[0]));
    // No point on the main route from WA to the ldS: the turnout lies straight there.
    let lds = r["report"]["connections"][0]["from"].as_f64().unwrap();
    assert!(l1.iter().skip(1).all(|p| s(p) > 30.0), "{l1:?}");
    // Each turnout within its lift.
    for t in r["report"]["turnouts"].as_array().unwrap() {
        assert!(t["maxLift"].as_f64().unwrap() <= 0.4 + 1e-6, "{t}");
    }
    // One plane: the connection runs through both ldS, no change anywhere on it.
    let conn = &r["report"]["connections"][0];
    assert_eq!(conn["mode"], "plane", "{conn}");
    assert!((s(&c[1]) - lds).abs() < 1e-6);
    let grade = |a: &Value, b: &Value| (z(b) - z(a)) / (s(b) - s(a));
    for w in c.windows(3) {
        assert!((grade(&w[0], &w[1]) - grade(&w[1], &w[2])).abs() < 1e-4, "{c:?}");
    }
}

#[test]
fn where_one_plane_asks_too_much_the_connection_changes_between_the_lds() {
    // The first line rises at 2 ‰, the second lies level: one plane would lift each turnout some 5 cm, 1 cm is
    // allowed. The ldS 32 m apart: a change between them, its curve (R 5000) within them.
    let (mut tracks, switches) = apart(0.1);
    for t in tracks.iter_mut() {
        match t["id"].as_str().unwrap() {
            "a1" => t["heights"] = json!([{ "station": 0, "z": 99.6 }, { "station": 200, "z": 100 }]),
            "l1" => t["heights"] = json!([{ "station": 0, "z": 100 }, { "station": 300, "z": 100.6 }]),
            _ => {}
        }
    }
    let (bounds, empty) = (json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.01, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let conn = &r["report"]["connections"][0];
    assert_eq!(conn["mode"], "curve", "{conn}");
    let (apart, change) = (conn["apart"].as_f64().unwrap(), conn["change"].as_f64().unwrap() / 1000.0);
    assert!(change.abs() >= 0.001 && change.abs() * 5100.0 <= apart + 1e-6, "{conn}");
    for t in r["report"]["turnouts"].as_array().unwrap() {
        assert!(t["maxLift"].as_f64().unwrap() <= 0.01 + 1e-6, "{t}");
    }
    // WA, ldS, the change halfway with its curve, ldS, WA — no change at either ldS.
    let c = r["heights"]["c"].as_array().unwrap();
    assert_eq!(c.len(), 5, "{c:?}");
    assert!(c[2]["rv"].as_f64().unwrap() >= 5000.0, "{c:?}");
    let grade = |a: &Value, b: &Value| (z(b) - z(a)) / (s(b) - s(a));
    assert!((grade(&c[0], &c[1]) - grade(&c[1], &c[2])).abs() < 1e-4, "{c:?}");
    assert!((grade(&c[2], &c[3]) - grade(&c[3], &c[4])).abs() < 1e-4, "{c:?}");
}

#[test]
fn an_approach_with_little_room_is_met_in_the_planes() {
    // a1 rises at 5 ‰ to WA, its boundary 12 m before it — room for no curve there, one change below 1 ‰ at most
    // (HP.AR.01): the turnouts' plane is made to meet a1's line halfway, the rest level.
    let (mut tracks, switches) = apart(0.0);
    for t in tracks.iter_mut().filter(|t| t["id"] == "a1") {
        t["heights"] = json!([{ "station": 0, "z": 99.0 }, { "station": 200, "z": 100.0 }]);
    }
    let (bounds, empty) = (json!({ "a1": 188, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.4, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let a1 = r["heights"]["a1"].as_array().unwrap();
    assert!(a1.iter().filter(|p| s(p) > 188.0 + 1e-6 && s(p) < 200.0 - 1e-6).count() <= 1, "{a1:?}");
    let grade = |a: &Value, b: &Value| (z(b) - z(a)) / (s(b) - s(a));
    for w in a1.windows(3).filter(|w| s(&w[1]) >= 188.0 - 1e-6) {
        assert!((grade(&w[1], &w[2]) - grade(&w[0], &w[1])).abs() < 0.001, "{a1:?}");
    }
}

#[test]
fn where_no_variant_keeps_the_lifts_what_the_nearest_needed_is_said() {
    // 15 cm between the two main routes, 2 cm allowed per turnout.
    let (tracks, switches) = apart(0.15);
    let (bounds, empty) = (json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.02, &empty, &empty), &opts());
    assert_eq!(
        (r["error"].as_str(), r["tried"].as_u64(), r["kept"].as_u64()),
        (Some("lifts"), Some(VARIANTS as u64), Some(0)),
        "{r}"
    );
    // Each turnout's need as [up, down].
    let need = r["detail"]["need"].as_array().unwrap();
    assert_eq!(need.len(), 2);
    let both = |n: &Value| n[0].as_f64().unwrap().max(n[1].as_f64().unwrap());
    assert!(need.iter().any(|n| both(n) > 0.02), "{r}");
    assert_eq!(r["detail"]["lift"][0], json!([0.02, 0.02]), "{r}");
    // As much as the nearest needed is enough.
    let most = need.iter().map(both).fold(0.0, f64::max) + 0.001;
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, most, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
}

#[test]
fn the_points_between_boundary_and_turnout_go_and_new_ones_join_the_plane() {
    // l1 has a crest at 200 m inside the area: it goes, the new gradient joins the boundary to the plane.
    let (mut tracks, switches) = apart(0.05);
    let l1 = tracks.iter_mut().find(|t| t["id"] == "l1").unwrap();
    l1["heights"] = json!([{ "station": 0, "z": 100 }, { "station": 200, "z": 100.3, "rv": 3000 }, { "station": 300, "z": 100.2 }]);
    let (bounds, empty) = (json!({ "a1": 20, "l1": 290, "a2": 20, "l2": 280 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.4, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let h = r["heights"]["l1"].as_array().unwrap();
    assert!(!h.iter().any(|p| s(p) == 200.0), "{h:?}");
    // Beyond the boundary as it was, the boundary on its gradient.
    assert_eq!(h.last().unwrap(), &json!({ "station": 300, "z": 100.2 }));
    assert!((z_at(h, 290.0) - 100.21).abs() < 1e-4, "{h:?}");
    // Every new point within 20 ‰ and its curve clear of the next, of the boundary and of the turnout.
    for w in h.windows(3) {
        let change = (z(&w[2]) - z(&w[1])) / (s(&w[2]) - s(&w[1])) - (z(&w[1]) - z(&w[0])) / (s(&w[1]) - s(&w[0]));
        assert!(change.abs() <= 0.02 + 1e-4, "{change} at {}", s(&w[1]));
        if let Some(rv) = w[1]["rv"].as_f64() {
            let t = rv * change.abs() / 2.0;
            assert!(s(&w[1]) - t >= 30.0, "{h:?}");
            assert!(s(&w[1]) + t <= 290.0, "{h:?}");
        }
    }
}

#[test]
fn a_new_points_curve_takes_the_regelwert_where_it_lies() {
    // On l1 the first 150 m are slow (Regelwert 3000), the rest fast (20000): a new point there takes 20000, one
    // in the slow stretch keeps its curve out of the fast one.
    let (mut tracks, switches) = apart(0.05);
    let l1 = tracks.iter_mut().find(|t| t["id"] == "l1").unwrap();
    l1["heights"] = json!([{ "station": 0, "z": 100 }, { "station": 300, "z": 100.6 }]);
    let bounds = json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 });
    let spans = json!({ "l1": [[0, 150, 3000], [150, 400, 20000]] });
    let empty = json!({});
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.4, &spans, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let h = r["heights"]["l1"].as_array().unwrap();
    assert!(h.iter().any(|p| p["rv"].is_number()), "{h:?}");
    for w in h.windows(3) {
        let Some(rv) = w[1]["rv"].as_f64() else { continue };
        let change = ((z(&w[2]) - z(&w[1])) / (s(&w[2]) - s(&w[1])) - (z(&w[1]) - z(&w[0])) / (s(&w[1]) - s(&w[0]))).abs();
        let reach = (s(&w[1]) - rv * change / 2.0, s(&w[1]) + rv * change / 2.0);
        if s(&w[1]) >= 150.0 {
            assert!(rv >= 20000.0 - 1.0, "{h:?}");
        } else {
            assert!(rv >= 3000.0 - 1.0 && reach.1 <= 150.0 + 0.5, "{h:?}");
        }
    }
}

#[test]
fn where_straight_will_not_do_the_gradient_may_change_in_the_turnout() {
    // l1 falls 15 cm in its first 20 m behind WA, then lies level; a1 lies level at WA's height. No plane keeps
    // w1 within 2 cm from WA to the ldS: allowed, the gradient changes in the turnout, its curve before the ldS.
    let (mut tracks, switches) = apart(0.0);
    for t in tracks.iter_mut() {
        match t["id"].as_str().unwrap() {
            "a1" => t["heights"] = json!([{ "station": 0, "z": 100.15 }, { "station": 200, "z": 100.15 }]),
            "l1" => t["heights"] = json!([{ "station": 0, "z": 100.15 }, { "station": 20, "z": 100, "rv": 2000 }, { "station": 300, "z": 100 }]),
            _ => {}
        }
    }
    let (bounds, radius, empty) = (
        json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }),
        json!({ "a1": 2000, "l1": 2000, "c": 2000 }),
        json!({}),
    );
    let mut ask = ask_with(&bounds, &empty, 0.02, &empty, &empty);
    ask.radius = &radius;
    let strict = turnout_area(&tracks, &switches, &ask, &opts());
    assert!(strict.get("error").is_some(), "{strict}");
    ask.bend = true;
    let r = turnout_area(&tracks, &switches, &ask, &opts());
    assert!(r.get("error").is_none(), "{r}");
    let w1 = r["report"]["turnouts"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["switchId"] == "w1")
        .unwrap()
        .clone();
    assert!(w1["maxLift"].as_f64().unwrap() <= 0.02 + 1e-6, "{w1}");
    let bends = w1["bends"].as_array().unwrap();
    assert!(!bends.is_empty(), "{w1}");
    // Each change in the turnout a point on l1 between WA and the ldS, its curve within them, and one on the
    // connection beside it with the same curve.
    let lds = r["report"]["connections"][0]["from"].as_f64().unwrap();
    let (l1, c) = (r["heights"]["l1"].as_array().unwrap(), r["heights"]["c"].as_array().unwrap());
    for b in bends {
        let at = b["at"].as_f64().unwrap();
        let p = l1.iter().find(|p| (s(p) - at).abs() < 1e-3).unwrap_or_else(|| panic!("{at} {l1:?}"));
        if let Some(rv) = p["rv"].as_f64() {
            let t = rv * b["change"].as_f64().unwrap().abs() / 2000.0;
            assert!(at + t <= lds + 0.5, "{at} {t} {lds}");
            let q = c.iter().find(|q| (s(q) - at).abs() < 0.5).unwrap_or_else(|| panic!("{at} {c:?}"));
            assert_eq!(q["rv"], p["rv"]);
        }
    }
    // WA one height on its three tracks.
    let a1 = r["heights"]["a1"].as_array().unwrap();
    assert_eq!(z(a1.last().unwrap()), z(&l1[0]));
    assert_eq!(z(&c[0]), z(&l1[0]));
}

#[test]
fn a_turnout_may_be_raised_and_lowered_by_different_amounts() {
    // 15 cm between the two main routes: one turnout has to come up or the other down.
    let (tracks, switches) = apart(0.15);
    let (bounds, empty) = (json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let run = |lift: Value| turnout_area(&tracks, &switches, &ask_with(&bounds, &lift, 0.0, &empty, &empty), &opts());
    // W1 on the lower track only up, W2 on the higher only down: it fits, each within its own way.
    let r = run(json!({ "w1": { "up": 0.3, "down": 0.0 }, "w2": { "up": 0.0, "down": 0.3 } }));
    assert!(r.get("error").is_none(), "{r}");
    let turnouts = r["report"]["turnouts"].as_array().unwrap();
    for t in turnouts {
        let (wa, lds) = (t["liftWa"].as_f64().unwrap(), t["liftLds"].as_f64().unwrap());
        let (up, down) = (t["allowedUp"].as_f64().unwrap(), t["allowedDown"].as_f64().unwrap());
        for x in [wa, lds] {
            assert!(x <= up + 1e-6 && -x <= down + 1e-6, "{t}");
        }
    }
    // As much as each needed, each its own way, is enough; the same amounts the other way round are not.
    let need = |name: &str| turnouts.iter().find(|t| t["switchId"] == name).unwrap()["maxLift"].as_f64().unwrap() + 0.001;
    let (n1, n2) = (need("w1"), need("w2"));
    let r = run(json!({ "w1": { "up": n1, "down": 0.0 }, "w2": { "up": 0.0, "down": n2 } }));
    assert!(r.get("error").is_none(), "{r}");
    let r = run(json!({ "w1": { "up": 0.0, "down": n1 }, "w2": { "up": n2, "down": 0.0 } }));
    assert_eq!(r["error"], "lifts", "{r}");
    // A way left out takes the default (here none): W1 comes up, W2 stays.
    let lift = json!({ "w1": { "up": 0.3 } });
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &lift, 0.0, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    let t = &r["report"]["turnouts"];
    assert_eq!((t[0]["allowedUp"].as_f64(), t[0]["allowedDown"].as_f64()), (Some(0.3), Some(0.0)), "{t}");
    assert!(
        t[0]["liftUp"].as_f64().unwrap() > 0.05 && t[0]["liftDown"].as_f64().unwrap() < 0.0005 && t[1]["maxLift"].as_f64().unwrap() < 0.0005,
        "{t}"
    );
}

#[test]
fn of_the_variants_the_three_best_that_keep_the_lifts_are_handed_back() {
    let (tracks, switches) = apart(0.15);
    let (bounds, empty) = (json!({ "a1": 20, "l1": 280, "a2": 20, "l2": 280 }), json!({}));
    let lift = json!({ "w1": 0.12, "w2": 0.12 });
    let ask = ask_with(&bounds, &lift, 0.0, &empty, &empty);
    assert_eq!(VARIANTS, 1000);
    // The planes of every variant: held to lifts of its own, judged by those asked.
    let part = turnout_area_planes(&tracks, &switches, &ask, &opts(), 0, VARIANTS, None);
    let planes = part["variants"].as_array().unwrap();
    assert_eq!(planes.len(), VARIANTS);
    for v in planes.iter().filter(|v| v["error"].is_null()) {
        let up = v["lifts"]
            .as_array()
            .unwrap()
            .iter()
            .map(|l| l[0].as_f64().unwrap().max(l[1].as_f64().unwrap()))
            .fold(0.0, f64::max);
        assert_eq!(v["keeps"] == true, up <= 0.12 + 0.0005, "{v}");
        assert!(v["bound"].as_f64().unwrap() >= 0.0);
    }
    // Some keep the lifts asked, some do not: the search does not hold to them.
    let kept = planes.iter().filter(|v| v["keeps"] == true).count();
    assert!(kept > 0 && kept < VARIANTS, "{kept}");
    // Worked out whole, a variant says which it is: base variants by the height at the ldS, their variants by the
    // height at WA, each drawn from within the lifts asked; the first of each left to the search.
    let first = turnout_area_variant(&tracks, &switches, &ask, &opts(), 0);
    assert_eq!(
        first["variant"],
        json!({ "index": 0, "base": 0, "sub": 0, "lds": [null, null], "wa": [null, null], "bend": false, "adjusted": false })
    );
    // One whose planes keep the lifts, of a base variant and with a height at WA of its own.
    let i = planes
        .iter()
        .position(|v| v["keeps"] == true && v["index"].as_u64().is_some_and(|i| i as usize > SUBS && i as usize % SUBS > 0))
        .unwrap();
    let other = turnout_area_variant(&tracks, &switches, &ask, &opts(), i);
    assert_eq!(
        (other["variant"]["base"].as_u64(), other["variant"]["sub"].as_u64()),
        (Some((i / SUBS) as u64), Some((i % SUBS) as u64)),
        "{other}"
    );
    for key in ["lds", "wa"] {
        assert!(
            other["variant"][key].as_array().unwrap().iter().all(|x| x.as_f64().unwrap().abs() <= 0.12),
            "{other}"
        );
    }
    // At the heights drawn, as near as the conditions let it.
    for (t, d) in other["report"]["turnouts"]
        .as_array()
        .unwrap()
        .iter()
        .zip(other["variant"]["wa"].as_array().unwrap())
    {
        assert!((t["liftWa"].as_f64().unwrap() - d.as_f64().unwrap()).abs() < 0.03, "{t} {d}");
    }
    // The answer: the best that keep the lifts, best first, no two alike, the turnouts held to what was asked.
    let r = turnout_area(&tracks, &switches, &ask, &opts());
    assert_eq!(
        (r["tried"].as_u64(), r["kept"].as_u64(), r["variants"][0]["heights"] == r["heights"]),
        (Some(1000), Some(kept as u64), true),
        "{r}"
    );
    let shown = r["variants"].as_array().unwrap();
    assert!(!shown.is_empty() && shown.len() <= SHOWN);
    let worst: Vec<f64> = shown.iter().map(|v| v["worst"].as_f64().unwrap()).collect();
    assert!(worst.windows(2).all(|w| w[0] <= w[1] + 1e-4), "{worst:?}");
    let lies = |v: &Value| -> Vec<f64> {
        v["report"]["turnouts"]
            .as_array()
            .unwrap()
            .iter()
            .flat_map(|t| [t["liftWa"].as_f64().unwrap(), t["liftLds"].as_f64().unwrap()])
            .collect()
    };
    for (i, a) in shown.iter().enumerate() {
        for t in a["report"]["turnouts"].as_array().unwrap() {
            assert!(t["liftUp"].as_f64().unwrap() <= 0.1205 && t["liftDown"].as_f64().unwrap() <= 0.1205, "{t}");
        }
        assert!(shown[i + 1..].iter().all(|b| lies(b).iter().zip(lies(a)).any(|(x, y)| (x - y).abs() >= 0.005)));
        // No kink in the connection as it will be written (the fine adjustment).
        assert_eq!(a["kinks"], json!([]), "{}", a["variant"]);
    }
    // The most promising first, as many as asked for.
    let next = next_variants(&[part], &[], 5);
    assert!(!next.is_empty() && next.len() <= 5);
}

#[test]
fn the_deviation_is_the_new_gradient_with_its_curves_against_the_old() {
    // The second track 0.5 m higher, 30 cm lift allowed, the boundaries close: the approaches bend sharply, and their
    // tangents lie well off the curves (on a1 72 mm against 53 mm, on l1 281 against 234).
    let (tracks, switches) = apart(0.5);
    let (bounds, empty) = (json!({ "a1": 120, "l1": 140, "a2": 120, "l2": 140 }), json!({}));
    let r = turnout_area(&tracks, &switches, &ask_with(&bounds, &empty, 0.3, &empty, &empty), &opts());
    assert!(r.get("error").is_none(), "{r}");
    for row in r["report"]["tracks"].as_array().unwrap() {
        let id = row["trackId"].as_str().unwrap();
        let old = tracks.iter().find(|t| t["id"] == id).unwrap()["heights"].as_array().unwrap().clone();
        let new = r["heights"][id].as_array().unwrap();
        let end = s(old.last().unwrap());
        let worst = (0..=(end * 10.0) as usize)
            .map(|k| (gradient_at(new, k as f64 / 10.0).unwrap() - gradient_at(&old, k as f64 / 10.0).unwrap()).abs())
            .fold(0.0, f64::max);
        let said = row["maxDeviation"].as_f64().unwrap();
        assert!((said - worst).abs() < 0.002, "{id}: said {said}, is {worst}");
    }
}
