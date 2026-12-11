// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The physical figures held to the values the concept computed them to
//! (the study's scripts, schwerpunktstrassierung/), and the search for ways.

use rail_across_ride::evaluate::{Profile, Profiles, evaluate};
use rail_across_ride::line::Line;
use rail_across_ride::routes::{Piece, find_routes};
use rail_across_ride::settings::Settings;
use rail_across_ride::vmax::max_speed;
use serde_json::{Value, json};

fn straight(len: f64, speed: f64) -> Value {
    json!({ "elementType": "straight", "length": len, "speed": speed })
}
fn arc(len: f64, r: f64, cant: f64, speed: f64) -> Value {
    json!({ "elementType": "arc", "length": len, "radius": r, "cant": cant, "speed": speed })
}
fn clothoid(len: f64, r1: Option<f64>, r2: Option<f64>, speed: f64) -> Value {
    json!({ "elementType": "transition", "transitionType": "clothoid", "length": len, "r1": r1, "r2": r2, "speed": speed })
}
fn bloss(len: f64, r1: Option<f64>, r2: Option<f64>, speed: f64) -> Value {
    json!({ "elementType": "transition", "transitionType": "bloss", "length": len, "r1": r1, "r2": r2, "speed": speed })
}
fn track(id: &str, elements: Vec<Value>) -> Value {
    json!({ "id": id, "epsg": 25832, "elements": elements })
}
fn whole(t: &Value) -> Vec<Piece> {
    let len: f64 = t["elements"].as_array().unwrap().iter().map(|e| e["length"].as_f64().unwrap()).sum();
    vec![Piece {
        track_id: t["id"].as_str().unwrap().into(),
        start: 0.0,
        end: len,
    }]
}
fn run(t: &Value, pieces: Vec<Piece>) -> Value {
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(t), &pieces, s.rail_distance);
    evaluate(&line, &Profiles::default(), &s, false).json
}
fn max(r: &Value, id: &str) -> f64 {
    r["summary"][id]["value"].as_f64().unwrap()
}

/// The 700 m curve of R 2333 without cant at 160 km/h, entered from a straight.
fn curve_2333(entry: Vec<Value>) -> Value {
    let mut els = vec![straight(150.0, 160.0)];
    els.extend(entry);
    els.push(arc(700.0, 2333.0, 0.0, 160.0));
    track("K", els)
}

fn has(r: &Value, id: &str) -> bool {
    r["findings"].as_array().unwrap().iter().any(|f| f["criterion"] == id)
}

#[test]
fn a_short_clothoid_without_cant_swings_the_coach_too_far() {
    let t = curve_2333(vec![clothoid(40.0, None, Some(2333.0), 160.0)]);
    let r = run(&t, whole(&t));
    assert!((max(&r, "lateral") - 0.847).abs() < 0.002);
    // the jerk over the pivots stays under its limit, but the body swings
    // 50 mm across its springs and the bogie puts more into the track
    assert!(max(&r, "jerk") < Settings::default().limits.jerk, "body {}", max(&r, "jerk"));
    assert!(max(&r, "travel") > 45.0 && has(&r, "force"), "travel {}", max(&r, "travel"));
    // no cant, no roll of the track: what the body rolls on its springs the jerk reads
    assert!(max(&r, "rollRate") < 1e-9 && max(&r, "rollAcceleration") < 1e-9);
    // no step: the change takes longer than the body needs to follow
    assert!(!has(&r, "step"));
}

#[test]
fn a_longer_clothoid_jerks_less() {
    let jerk = |l: f64| {
        let t = curve_2333(vec![clothoid(l, None, Some(2333.0), 160.0)]);
        max(&run(&t, whole(&t)), "jerk")
    };
    let (j40, j63, j83) = (jerk(40.0), jerk(63.0), jerk(82.6));
    assert!(j40 > j63 && j63 > j83, "{j40} {j63} {j83}");
    assert!(j40 / j83 > 1.8, "{j40} {j83}");
}

#[test]
fn an_intermediate_arc_parts_the_step_in_two() {
    // into R 2333 at 160 km/h without transition the step is 0.85 m/s²; an
    // intermediate arc of R 4650 parts it into two of half the size, 32 m apart
    let plain = track("P", vec![straight(150.0, 160.0), arc(700.0, 2333.0, 0.0, 160.0)]);
    let whole_step = run(&plain, whole(&plain));
    let t = curve_2333(vec![arc(32.0, 4650.0, 0.0, 160.0)]);
    let r = run(&t, whole(&t));
    assert!(has(&whole_step, "jerk") && !has(&r, "jerk"));
    assert!(
        max(&r, "jerk") < 0.6 * max(&whole_step, "jerk"),
        "{} {}",
        max(&r, "jerk"),
        max(&whole_step, "jerk")
    );
}

/// A curve without transition and without cant, entered from a straight.
fn plain(v: f64, r: f64) -> Value {
    track("P", vec![straight(300.0, v), arc(500.0, r, 0.0, v)])
}

#[test]
fn a_step_is_the_change_of_lateral_acceleration_the_body_cannot_follow() {
    // 80 km/h into R 875: a step of v²/R = 0.564 m/s², all of it
    let r = run(&plain(80.0, 875.0), whole(&plain(80.0, 875.0)));
    assert!((max(&r, "step") - (80.0_f64 / 3.6).powi(2) / 875.0).abs() < 0.005);
    // two steps within the body's time count both: counter curves 3 m apart
    let t = track(
        "G",
        vec![
            straight(200.0, 60.0),
            arc(60.0, 860.0, 0.0, 60.0),
            straight(3.0, 60.0),
            arc(60.0, -860.0, 0.0, 60.0),
            straight(200.0, 60.0),
        ],
    );
    let g = run(&t, whole(&t));
    assert!((max(&g, "step") - 2.0 * (60.0_f64 / 3.6).powi(2) / 860.0).abs() < 0.01, "{}", max(&g, "step"));
}

#[test]
fn the_rulebook_radii_without_transition_hold() {
    // its regular radii from 60 to 200 km/h hold the step and the jerk over the pivots …
    for (v, r) in [
        (60.0, 490.0),
        (80.0, 875.0),
        (100.0, 1370.0),
        (120.0, 2170.0),
        (140.0, 3275.0),
        (160.0, 4825.0),
        (180.0, 6975.0),
        (200.0, 10000.0),
    ] {
        let res = run(&plain(v, r), whole(&plain(v, r)));
        assert!(
            !has(&res, "step") && !has(&res, "jerk"),
            "{v} km/h R {r}: step {} jerk {}",
            max(&res, "step"),
            max(&res, "jerk")
        );
    }
    // … those at its discretion up to 120 km/h pass the step; above, the
    // rulebook asks more than the jerk does: it reads the jerk as the step
    // over the time between the two bogies, v · Δa / 18 m, which Kall calls
    // „grundsätzlich falsch“ — over the pivots the jerk grows with the step
    // alone, and its discretion's steps at 160 and 200 km/h are smaller than
    // its regular one's at 100
    for (v, r) in [(80.0, 710.0), (120.0, 1745.0)] {
        let res = run(&plain(v, r), whole(&plain(v, r)));
        assert!(has(&res, "step"), "{v} km/h R {r}");
    }
    for (v, r) in [(160.0, 3675.0), (200.0, 7000.0)] {
        let res = run(&plain(v, r), whole(&plain(v, r)));
        assert!(!has(&res, "jerk"), "{v} km/h R {r}: jerk {}", max(&res, "jerk"));
    }
}

#[test]
fn the_jerk_in_the_body_grows_with_the_step_not_with_the_speed() {
    // the same step of 0.5 m/s² at 100, 160 and 200 km/h: read at the rail
    // over the coach's length the jerk would be twice as large at 200 as at
    // 100, over the pivots it is the same (Kall 1939)
    let at = |v: f64| {
        let r = (v / 3.6).powi(2) / 0.5;
        let t = plain(v, r);
        max(&run(&t, whole(&t)), "jerk")
    };
    let (j100, j160, j200) = (at(100.0), at(160.0), at(200.0));
    assert!((j160 / j100 - 1.0).abs() < 0.06 && (j200 / j100 - 1.0).abs() < 0.06, "{j100} {j160} {j200}");
    // and as the step: into R 500 at 65 and at 70 km/h, as Kall found with Vogel
    let r500 = |v: f64| {
        let t = plain(v, 500.0);
        max(&run(&t, whole(&t)), "jerk")
    };
    let ratio = r500(70.0) / r500(65.0);
    assert!((ratio - (70.0_f64 / 65.0).powi(2)).abs() < 0.03, "{ratio}");
}

/// A turnout's curve of R at v km/h, its length as its angle 1 : n gives it,
/// between two straights; its elements naming a switch or not.
fn turnout(r: f64, v: f64, n: f64, switch: bool) -> Value {
    let mut curve = arc(r / n, r, 0.0, v);
    if switch {
        curve["switchId"] = json!("W1");
    }
    track("W", vec![straight(200.0, v), curve, straight(200.0, v)])
}

#[test]
fn the_turnouts_usual_speeds_hold_the_switches_limits() {
    // they step by about 0.65 m/s² (some 100 mm of cant deficiency): past the
    // line's 0.57, within the switches' 0.70
    for (r, v, n) in [
        (190.0, 40.0, 9.0),
        (300.0, 50.0, 9.0),
        (500.0, 60.0, 12.0),
        (760.0, 80.0, 14.0),
        (1200.0, 100.0, 18.5),
    ] {
        let t = turnout(r, v, n, true);
        let res = run(&t, whole(&t));
        assert!(
            !has(&res, "step") && !has(&res, "jerk") && !has(&res, "travel"),
            "R {r} at {v}: step {} jerk {} travel {}",
            max(&res, "step"),
            max(&res, "jerk"),
            max(&res, "travel")
        );
        // the same curve on the open line is held to the line's limits
        if (v / 3.6_f64).powi(2) / r > 0.57 {
            let plain = turnout(r, v, n, false);
            assert!(has(&run(&plain, whole(&plain)), "step"), "R {r} at {v} on the open line");
        }
    }
    // Vogel (after Kall): into R 500 well bearable at 65 km/h, very unpleasant at 70
    let at = |v: f64| {
        let t = turnout(500.0, v, 12.0, true);
        run(&t, whole(&t))
    };
    let (r65, r70) = (at(65.0), at(70.0));
    assert!(!has(&r65, "step") && !has(&r65, "jerk"));
    assert!(has(&r70, "step") && has(&r70, "jerk"));
    // the switch's stretch reaches from before the switch to after it, and a
    // finding there is held to the switches' limit
    let zone = &r70["switchZones"][0];
    assert!(zone["from"]["offset"].as_f64().unwrap() < 200.0 && zone["to"]["offset"].as_f64().unwrap() > 200.0 + 500.0 / 12.0);
    let step = r70["findings"].as_array().unwrap().iter().find(|f| f["criterion"] == "step").unwrap();
    assert_eq!(step["limit"].as_f64(), Some(0.7));
    assert_eq!(r70["limits"]["step"].as_f64(), Some(0.57));
}

/// Section A of the 80 km/h track: R 270, 150 mm, clothoids of 60 m.
fn section_a(speed: f64) -> Value {
    track(
        "A",
        vec![
            straight(100.0, speed),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 60.0, "r1": null, "r2": -270.0, "speed": speed, "cantStart": 0, "cantEnd": -150 }),
            arc(40.0, -270.0, -150.0, speed),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 60.0, "r1": -270.0, "r2": null, "speed": speed, "cantStart": -150, "cantEnd": 0 }),
            straight(100.0, speed),
        ],
    )
}

#[test]
fn a_canted_curve_rolls_as_the_concept_found() {
    let t = section_a(80.0);
    let r = run(&t, whole(&t));
    assert!((max(&r, "lateral") - 0.839).abs() < 0.003, "a_q {}", max(&r, "lateral"));
    assert!((max(&r, "rollRate") - 2.13).abs() < 0.02, "rate {}", max(&r, "rollRate"));
    // the linear ramp turns at 55 mm/s, past a rulebook's 46 at its
    // discretion: at its kinks the body's roll comes close to 0.12 m/s²
    assert!((max(&r, "rollAcceleration") - 0.117).abs() < 0.003, "roll acc {}", max(&r, "rollAcceleration"));
    assert!(max(&r, "jerk") < Settings::default().limits.jerk);
    assert!((max(&r, "rollAngle") - 5.74).abs() < 0.01);
    // the wagon: 150 mm over 60 m twist the track 2.5 mm/m, just held
    assert!((max(&r, "twist") - 2.5).abs() < 0.01, "twist {}", max(&r, "twist"));
    // nothing else passes its limit but the springs' travel: at 0.84 m/s²
    // they stand at 36 mm already, and the swing takes them past the 40 assumed
    let over: Vec<&str> = r["findings"].as_array().unwrap().iter().filter_map(|f| f["criterion"].as_str()).collect();
    assert!(over.iter().all(|c| *c == "travel" || *c == "rollAcceleration"), "{over:?}");
}

#[test]
fn the_roll_at_a_ramps_kink_is_read_in_the_body_not_over_the_coachs_length() {
    // a linear ramp of 150 mm: a rulebook's regular gradient, 1 : 10 v, holds
    // the body's roll acceleration up to 230 km/h, 1 : 8 v up to 200 km/h,
    // 1 : 6 v up to 160 km/h only —
    // read over the coach's 18 m at the rail it grew with the speed, in the body it
    // is set by the bogie's wheelbase and the springs
    let ramp = |v: f64, m: f64| {
        let r = (v / 3.6_f64).powi(2) / 1.581;
        let l = 150.0 * m * v / 1000.0;
        let t = track(
            "R",
            vec![
                straight(300.0, v),
                json!({ "elementType": "transition", "transitionType": "clothoid", "length": l, "r1": null, "r2": r, "speed": v, "cantStart": 0, "cantEnd": 150 }),
                arc(300.0, r, 150.0, v),
            ],
        );
        max(&run(&t, whole(&t)), "rollAcceleration")
    };
    let limit = Settings::default().limits.roll_acceleration;
    for v in [80.0, 120.0, 160.0, 200.0, 230.0] {
        assert!(ramp(v, 10.0) < limit, "{v} km/h 1:10v {}", ramp(v, 10.0));
    }
    assert!(ramp(200.0, 8.0) < limit && ramp(160.0, 6.0) < limit && ramp(200.0, 6.0) > limit);
    // the same ramp at 80 and at 160 km/h: well under twice, not four times
    assert!(ramp(160.0, 10.0) / ramp(80.0, 10.0) < 1.4);
}

#[test]
fn the_slow_freight_train_feels_the_cant() {
    // 40 km/h in R 270 with 150 mm: −0.53 m/s² towards the inside
    let t = section_a(80.0);
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let r = evaluate(&line, &Profiles::default(), &s, true).json;
    let slow = r["series"]["lateralSlow"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(Value::as_f64)
        .fold(0.0_f64, f64::min);
    assert!((slow + 0.526).abs() < 0.01, "slow {slow}");
    assert!((max(&r, "excess") - 0.526).abs() < 0.01);
}

#[test]
fn a_steep_bloss_ramp_twists_too_much() {
    // 150 mm over 60 m along 3t² − 2t³: 1.5 × 2.5 mm/m in its middle
    let t = track(
        "B",
        vec![
            straight(100.0, 80.0),
            json!({ "elementType": "transition", "transitionType": "bloss", "length": 60.0, "r1": null, "r2": 270.0, "speed": 80.0, "cantStart": 0, "cantEnd": 150 }),
            arc(100.0, 270.0, 150.0, 80.0),
        ],
    );
    let r = run(&t, whole(&t));
    assert!((max(&r, "twist") - 3.75).abs() < 0.05, "twist {}", max(&r, "twist"));
    assert!(r["findings"].as_array().unwrap().iter().any(|f| f["criterion"] == "twist"));
}

#[test]
fn a_way_run_backwards_reads_the_same() {
    let t = section_a(80.0);
    let len = 360.0;
    let fwd = run(
        &t,
        vec![Piece {
            track_id: "A".into(),
            start: 0.0,
            end: len,
        }],
    );
    let back = run(
        &t,
        vec![Piece {
            track_id: "A".into(),
            start: len,
            end: 0.0,
        }],
    );
    for id in ["lateral", "jerk", "rollRate", "rollAcceleration", "twist", "force"] {
        assert!((max(&fwd, id) - max(&back, id)).abs() < 1e-3, "{id}: {} vs {}", max(&fwd, id), max(&back, id));
    }
}

#[test]
fn the_speed_is_the_highest_the_train_has_while_it_passes() {
    // a train 200 m long slows from 160 to 80 km/h at 400 m: the coach is
    // read with 160 km/h up to 200 m beyond where the head slowed
    let t = track("S", vec![straight(1000.0, 160.0)]);
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let p = Profile {
        positions: vec![0.0, 400.0, 401.0, 1000.0],
        speeds: vec![160.0 / 3.6, 160.0 / 3.6, 80.0 / 3.6, 80.0 / 3.6],
        train_length: 200.0,
    };
    let profiles = Profiles {
        coach: Some(p),
        fast: None,
        slow: None,
    };
    let r = evaluate(&line, &profiles, &s, true).json;
    let x = r["series"]["x"].as_array().unwrap();
    let v = r["series"]["speedCoach"].as_array().unwrap();
    let at = |m: f64| v[x.iter().position(|q| q.as_f64().unwrap() >= m).unwrap()].as_f64().unwrap();
    assert!((at(150.0) - 160.0).abs() < 0.5);
    assert!(at(300.0) > 150.0, "{}", at(300.0));
    assert!((at(700.0) - 80.0).abs() < 0.5);
}

#[test]
fn the_suspension_swings_after_a_step_of_curvature() {
    // a curve without transition: the body swings past its quasi-static
    // force, and the springs travel further than they would standing
    let t = track("U", vec![straight(200.0, 120.0), arc(400.0, 3430.0, 0.0, 120.0)]);
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let r = evaluate(&line, &Profiles::default(), &s, true).json;
    let f = r["series"]["force"].as_array().unwrap();
    let rigid = r["series"]["forceRigid"].as_array().unwrap();
    let peak = f.iter().filter_map(Value::as_f64).fold(0.0_f64, f64::max);
    let held = rigid.iter().filter_map(Value::as_f64).fold(0.0_f64, f64::max);
    assert!(peak > held * 1.1, "force {peak} vs rigid {held}");
    // at 120 km/h in R 3430 the curve is gentle: the swing stays within the coach's limit per axle
    assert!(peak < s.limits.force, "{peak}");
    // and its limit is the quasi-static force at 0.85 m/s² with 30 % for the swing
    assert!((s.limits.force - 40.0 / 4.0 * 0.85 * 1.3).abs() < 0.1);
    assert!((s.limits.freight_force - 90.0 / 4.0 * 0.85 * 1.3).abs() < 0.2);
}

#[test]
fn ways_over_a_turnout_both_routes_both_directions() {
    // L ends in a turnout: straight on to C1, on the branch to C2
    let tracks = vec![
        track("L", vec![straight(2500.0, 100.0)]),
        track("C1", vec![straight(600.0, 100.0)]),
        track("C2", vec![straight(600.0, 60.0)]),
    ];
    let switches = vec![json!({ "switchId": "W1", "kind": "switch", "ports": {
        "A": { "trackId": "L", "endpoint": "END" }, "B1": { "trackId": "C2", "endpoint": "BEGIN" }, "B2": { "trackId": "C1", "endpoint": "BEGIN" } } })];
    let found = find_routes(&tracks, &switches, 500.0, 100);
    let ids: Vec<Vec<String>> = found.routes.iter().map(|r| r.pieces.iter().map(|p| p.track_id.clone()).collect()).collect();
    // from L's free end: over either route; from C1 and C2 back to L, the
    // second ending 500 m into L, which the first runs along already
    assert_eq!(ids.len(), 4, "{ids:?}");
    assert!(ids.contains(&vec!["L".to_string(), "C2".to_string()]));
    assert!(ids.contains(&vec!["L".to_string(), "C1".to_string()]));
    assert!(ids.contains(&vec!["C1".to_string(), "L".to_string()]) && ids.contains(&vec!["C2".to_string(), "L".to_string()]));
    let back: Vec<_> = found.routes.iter().filter(|r| r.pieces[0].track_id != "L").collect();
    assert!(back.iter().any(|r| r.end == "free"));
    let cut = back.iter().find(|r| r.end == "covered").expect("one way back ends in L");
    let last = cut.pieces.last().unwrap();
    assert_eq!((last.start, last.end), (2500.0, 2000.0));
    assert_eq!(found.routes[0].junctions[0].as_ref().map(|j| j.0.as_str()), Some("W1"));
}

#[test]
fn the_500_metres_lie_on_one_track() {
    // the way back runs over short tracks already run along without ending
    let tracks = vec![
        track("A", vec![straight(1000.0, 100.0)]),
        track("B", vec![straight(200.0, 100.0)]),
        track("C", vec![straight(200.0, 100.0)]),
        track("D", vec![straight(300.0, 100.0)]),
        track("E", vec![straight(1000.0, 100.0)]),
    ];
    let sw = |id: &str, a: (&str, &str), b1: (&str, &str), b2: (&str, &str)| {
        json!({ "switchId": id, "kind": "switch", "ports": {
            "A": { "trackId": a.0, "endpoint": a.1 }, "B1": { "trackId": b1.0, "endpoint": b1.1 }, "B2": { "trackId": b2.0, "endpoint": b2.1 } } })
    };
    // A — W1 — B/C — W2 — E, and D a siding off W1
    let switches = vec![
        sw("W1", ("A", "END"), ("D", "BEGIN"), ("B", "BEGIN")),
        json!({ "switchId": "J", "kind": "link", "ports": { "A": { "trackId": "B", "endpoint": "END" }, "B": { "trackId": "C", "endpoint": "BEGIN" } } }),
        json!({ "switchId": "J2", "kind": "link", "ports": { "A": { "trackId": "C", "endpoint": "END" }, "B": { "trackId": "E", "endpoint": "BEGIN" } } }),
    ];
    let found = find_routes(&tracks, &switches, 500.0, 100);
    let ids: Vec<Vec<String>> = found.routes.iter().map(|r| r.pieces.iter().map(|p| p.track_id.clone()).collect()).collect();
    // from A: to E and into D; from D back through W1 to A's free end
    assert!(ids.contains(&vec!["A".into(), "B".into(), "C".into(), "E".into()]), "{ids:?}");
    assert!(ids.contains(&vec!["A".into(), "D".into()]), "{ids:?}");
    assert!(ids.contains(&vec!["D".into(), "A".into()]), "{ids:?}");
    // from E back: over C and B — short, and run along the other way only —
    // and then 500 m into A, which the way from D runs along this way already
    let from_e = found.routes.iter().find(|r| r.pieces[0].track_id == "E").unwrap();
    let ids_e: Vec<&str> = from_e.pieces.iter().map(|p| p.track_id.as_str()).collect();
    assert_eq!(ids_e, vec!["E", "C", "B", "A"]);
    assert_eq!(from_e.end, "covered");
    let last = from_e.pieces.last().unwrap();
    assert_eq!((last.start, last.end), (1000.0, 500.0));
}

#[test]
fn a_ring_is_run_along_too() {
    let tracks = vec![track("R1", vec![straight(800.0, 100.0)]), track("R2", vec![straight(800.0, 100.0)])];
    let switches = vec![
        json!({ "switchId": "J1", "kind": "link", "ports": { "A": { "trackId": "R1", "endpoint": "END" }, "B": { "trackId": "R2", "endpoint": "BEGIN" } } }),
        json!({ "switchId": "J2", "kind": "link", "ports": { "A": { "trackId": "R2", "endpoint": "END" }, "B": { "trackId": "R1", "endpoint": "BEGIN" } } }),
    ];
    let found = find_routes(&tracks, &switches, 500.0, 100);
    assert!(found.routes.len() >= 2, "{}", found.routes.len());
    assert!(found.routes.iter().all(|r| r.end == "loop" || r.end == "covered"));
}

#[test]
fn the_most_ways_stop_the_search() {
    let tracks = vec![
        track("L", vec![straight(100.0, 100.0)]),
        track("C1", vec![straight(100.0, 100.0)]),
        track("C2", vec![straight(100.0, 100.0)]),
    ];
    let switches = vec![json!({ "switchId": "W1", "kind": "switch", "ports": {
        "A": { "trackId": "L", "endpoint": "END" }, "B1": { "trackId": "C2", "endpoint": "BEGIN" }, "B2": { "trackId": "C1", "endpoint": "BEGIN" } } })];
    let found = find_routes(&tracks, &switches, 500.0, 2);
    assert_eq!(found.routes.len(), 2);
    assert!(found.truncated);
}

#[test]
fn bloss_curvature_is_read_along_its_form() {
    let t = track(
        "Q",
        vec![
            straight(100.0, 120.0),
            bloss(100.0, None, Some(1000.0), 120.0),
            arc(100.0, 1000.0, 0.0, 120.0),
            clothoid(10.0, Some(1000.0), None, 120.0),
        ],
    );
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let mid = line.state(150.0, 1);
    assert!((mid.k - 0.0005).abs() < 1e-9);
    let quarter = line.state(125.0, 1);
    assert!((quarter.k - 0.001 * (3.0 * 0.0625 - 2.0 * 0.015625)).abs() < 1e-9);
}

/// The highest speed at metre `x` of a way's answer, and what governs there.
fn vmax_at(r: &Value, x: f64) -> (Option<f64>, Option<String>) {
    let i = (x / r["grid"].as_f64().unwrap()).round() as usize;
    (r["vmax"][i].as_f64(), r["governing"][i].as_str().map(str::to_string))
}

#[test]
fn the_highest_speed_is_the_fastest_step_at_which_every_figure_holds() {
    // a straight, a curve R 2000 without cant and without transition, a straight,
    // a curve R 1000 with 95 mm and clothoids
    let t = track(
        "V",
        vec![
            straight(300.0, 100.0),
            arc(400.0, 2000.0, 0.0, 100.0),
            straight(300.0, 100.0),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 115.0, "r1": null, "r2": 1000.0, "speed": 100, "cantStart": 0, "cantEnd": 95 }),
            arc(300.0, 1000.0, 95.0, 100.0),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 115.0, "r1": 1000.0, "r2": null, "speed": 100, "cantStart": 95, "cantEnd": 0 }),
            straight(300.0, 100.0),
        ],
    );
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let r = max_speed(&line, &s, s.top_speed, 5.0, 1.0);
    // far from any curve the top of the range, governed by nothing
    assert_eq!(vmax_at(&r, 100.0), (Some(300.0), None));
    // in the middle of R 2000 the lateral acceleration: √(0.85 · 2000) = 41.2 m/s = 148 km/h
    assert_eq!(vmax_at(&r, 500.0), (Some(145.0), Some("lateral".into())));
    // where it begins without a transition the step: √(0.57 · 2000) = 33.8 m/s = 121 km/h
    let (entry, why) = vmax_at(&r, 300.0);
    assert_eq!(entry, Some(120.0), "{why:?}");
    // in R 1000 with 95 mm: √((0.85 + 9.81 · 0.095 / 1.5) · 1000) = 38.4 m/s = 138 km/h
    assert_eq!(vmax_at(&r, 1200.0), (Some(135.0), Some("lateral".into())));
}

#[test]
fn a_narrow_window_between_the_coarse_steps_is_found() {
    // a compound curve with 160 mm of cant (as on the test net's link line): at
    // the joint between its two transitions the slow train's excess of cant
    // fails below about 135 km/h and the roll acceleration above 150 — the
    // coarse steps of 20 km/h pass over the window between
    let t = track(
        "K",
        vec![
            straight(200.0, 160.0),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 154.0, "r1": null, "r2": 979.0, "speed": 160, "cantStart": 0, "cantEnd": 160 }),
            arc(75.0, 979.0, 160.0, 160.0),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 58.0, "r1": 979.0, "r2": 1604.0, "speed": 160, "cantStart": 160, "cantEnd": 100 }),
            arc(60.0, 1604.0, 100.0, 160.0),
            json!({ "elementType": "transition", "transitionType": "clothoid", "length": 96.0, "r1": 1604.0, "r2": null, "speed": 160, "cantStart": 100, "cantEnd": 0 }),
            straight(200.0, 160.0),
        ],
    );
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let r = max_speed(&line, &s, s.top_speed, 5.0, 1.0);
    for x in (200..843).map(f64::from) {
        let (v, why) = vmax_at(&r, x);
        assert!(v.is_some_and(|v| v >= 100.0), "at {x}: {v:?} {why:?}");
    }
}

#[test]
fn no_speed_holds_where_the_track_twists_too_much() {
    let t = track(
        "B",
        vec![
            straight(100.0, 80.0),
            json!({ "elementType": "transition", "transitionType": "bloss", "length": 60.0, "r1": null, "r2": 270.0, "speed": 80.0, "cantStart": 0, "cantEnd": 150 }),
            arc(100.0, 270.0, 150.0, 80.0),
        ],
    );
    let s = Settings::default();
    let line = Line::new(std::slice::from_ref(&t), &whole(&t), s.rail_distance);
    let r = max_speed(&line, &s, s.top_speed, 5.0, 1.0);
    assert_eq!(vmax_at(&r, 130.0), (None, Some("twist".into())));
}
