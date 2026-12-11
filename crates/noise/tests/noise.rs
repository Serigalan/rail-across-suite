// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The noise study on a straight track running east: the emission of its
//! terms, the level heard 25 m away, a barrier that lets nothing past.

use rail_across_noise::emission::{Passage, cant_deficiency, level, terms};
use rail_across_noise::settings::Settings;
use rail_across_noise::study::{Run, study};
use rail_across_ride::routes::Piece;
use serde_json::{Value, json};

const LENGTH: f64 = 4000.0;

fn track() -> Value {
    json!({
        "id": "t1", "name": "Strecke", "epsg": 25832,
        "elements": [{ "elementType": "straight", "length": LENGTH, "bearing": 90.0,
            "startNode": [500000.0, 5700000.0], "endNode": [500000.0 + LENGTH, 5700000.0] }],
    })
}

fn passage(speed: f64) -> Passage {
    Passage {
        speed,
        curvature: 0.0,
        cant: 0.0,
        length: 100.0,
        disc_brakes: 100.0,
    }
}

/// A run of `group` along the whole track, up or down, at one speed [km/h].
fn run(group: usize, up: bool, speed: f64, day: f64, night: f64) -> Run {
    let (start, end) = if up { (0.0, LENGTH) } else { (LENGTH, 0.0) };
    Run {
        group,
        pieces: vec![Piece {
            track_id: "t1".into(),
            start,
            end,
        }],
        positions: vec![0.0, LENGTH],
        speeds: vec![speed / 3.6, speed / 3.6],
        train_length: 100.0,
        counts: [day, night],
    }
}

fn receiver(id: &str, north: f64) -> Value {
    json!({ "id": id, "use": "detachedHouse", "position": [500000.0 + LENGTH / 2.0, 5700000.0 + north], "epsg": 25832 })
}

fn level_of(answer: &Value, id: &str, period: &str) -> Option<f64> {
    answer["receivers"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap()[period].as_f64()
}

#[test]
fn a_train_of_100_m_at_100_kmh_with_disc_brakes_is_the_base_level() {
    let s = Settings::default();
    assert!((level(&passage(100.0), &s) - 51.0).abs() < 1e-9);
    // twice the speed: 20 lg 2; block brakes on nine vehicles in ten: 10 lg 4.6
    assert!((level(&passage(200.0), &s) - 51.0 - 6.02).abs() < 0.01);
    let freight = Passage {
        disc_brakes: 10.0,
        length: 750.0,
        ..passage(100.0)
    };
    assert!((terms(&freight, &s).brakes - 6.63).abs() < 0.01);
    assert!((terms(&freight, &s).length - 8.75).abs() < 0.01);
    // a standing train is taken at the least speed
    assert_eq!(level(&passage(0.0), &s), level(&passage(30.0), &s));
}

#[test]
fn a_tight_curve_and_a_cant_deficiency_make_a_train_louder() {
    let s = Settings::default();
    let curve = |r: f64, cant: f64, v: f64| {
        terms(
            &Passage {
                curvature: 1.0 / r,
                cant,
                ..passage(v)
            },
            &s,
        )
    };
    assert_eq!(curve(250.0, 0.0, 30.0).curve, 8.0);
    assert_eq!(curve(400.0, 0.0, 30.0).curve, 3.0);
    assert_eq!(curve(600.0, 0.0, 30.0).curve, 0.0);
    // 100 km/h through R 1000 without cant: 118 mm deficiency, 2 dB per 100 mm
    assert!((cant_deficiency(100.0, 0.001, 0.0) - 118.0).abs() < 1e-9);
    assert!((curve(1000.0, 0.0, 100.0).cant - 2.36).abs() < 1e-9);
    // the cant that balances the speed adds nothing, a slow train on it runs with an excess
    assert!(curve(1000.0, 118.0, 100.0).cant.abs() < 1e-9);
    assert!(curve(1000.0, 118.0, 40.0).cant > 1.5);
    // the most it adds
    assert_eq!(curve(300.0, 0.0, 160.0).cant, s.cant_most);
}

#[test]
fn an_endless_track_is_heard_at_25_m_with_its_emission_level() {
    let s = Settings {
        receiver_height: 0.0,
        ..Settings::default()
    };
    // one train an hour by day: 16 a day
    let answer = study(&[track()], &[run(0, true, 100.0, 16.0, 0.0)], &[receiver("r", 25.0)], &[], &s);
    let first = &answer["emission"][0];
    assert_eq!(first["day"], 51.0);
    assert!(first["night"].is_null(), "no train by night");
    let heard = level_of(&answer, "r", "day").unwrap();
    assert!((heard - 51.0).abs() < 0.1, "{heard}");
    assert!(level_of(&answer, "r", "night").is_none());
    // twice the distance, 3 dB less
    let far = study(&[track()], &[run(0, true, 100.0, 16.0, 0.0)], &[receiver("r", 50.0)], &[], &s);
    let farther = level_of(&far, "r", "day").unwrap();
    // levels to 0.1 dB, the track 4 km long
    assert!((heard - farther - 3.0).abs() <= 0.15, "{heard} {farther}");
}

#[test]
fn the_trains_of_both_directions_and_every_group_add_up() {
    let s = Settings::default();
    let one = study(&[track()], &[run(0, true, 100.0, 16.0, 8.0)], &[receiver("r", 25.0)], &[], &s);
    let both = study(
        &[track()],
        &[run(0, true, 100.0, 16.0, 8.0), run(0, false, 100.0, 16.0, 8.0)],
        &[receiver("r", 25.0)],
        &[],
        &s,
    );
    let (a, b) = (level_of(&one, "r", "day").unwrap(), level_of(&both, "r", "day").unwrap());
    assert!((b - a - 3.01).abs() < 0.05, "{a} {b}");
    // by night 8 trains in 8 hours are as loud as 16 in 16 by day
    assert_eq!(one["receivers"][0]["day"], one["receivers"][0]["night"]);
    let mixed = study(
        &[track()],
        &[run(0, true, 100.0, 16.0, 0.0), run(2, true, 100.0, 16.0, 0.0)],
        &[receiver("r", 25.0)],
        &[],
        &s,
    );
    let groups = &mixed["receivers"][0]["groups"];
    assert!(groups["longDistance"]["day"].is_null());
    assert!(groups["freight"]["day"].as_f64().unwrap() > groups["regional"]["day"].as_f64().unwrap());
}

#[test]
fn a_noise_barrier_lets_nothing_past() {
    let s = Settings::default();
    // the track runs east: its left is north
    let barrier =
        json!({ "id": "b1", "at": { "anchor": "station", "trackId": "t1", "startStation": 0.0, "endStation": LENGTH, "side": "left" }, "offset": 4.0 });
    let answer = study(
        &[track()],
        &[run(0, true, 100.0, 16.0, 0.0)],
        &[receiver("north", 25.0), receiver("south", -25.0)],
        &[barrier],
        &s,
    );
    assert!(level_of(&answer, "north", "day").is_none(), "behind the barrier");
    assert!(answer["receivers"][0]["blocked"].as_u64().unwrap() > 0);
    assert!(level_of(&answer, "south", "day").unwrap() > 50.0, "on the other side");
    // a barrier along a part of the track: the rest is heard round its ends
    let short = json!({ "id": "b2", "at": { "anchor": "station", "trackId": "t1", "startStation": 1900.0, "endStation": 2100.0, "side": "left" } });
    let partly = study(&[track()], &[run(0, true, 100.0, 16.0, 0.0)], &[receiver("north", 25.0)], &[short], &s);
    let open = study(&[track()], &[run(0, true, 100.0, 16.0, 0.0)], &[receiver("north", 25.0)], &[], &s);
    let (p, o) = (level_of(&partly, "north", "day").unwrap(), level_of(&open, "north", "day").unwrap());
    assert!(p < o - 3.0 && p > o - 15.0, "{p} {o}");
}

#[test]
fn a_receiver_is_judged_by_the_limits_of_its_use() {
    let s = Settings::default();
    let office = json!({ "id": "o", "use": "commercial", "position": [502000.0, 5700030.0], "epsg": 25832 });
    let elsewhere = json!({ "id": "x", "use": "apartmentBuilding", "position": [502000.0, 5700030.0], "epsg": 25833 });
    let church = json!({ "id": "c", "use": "church", "position": [502000.0, 5700030.0], "epsg": 25832 });
    let answer = study(
        &[track()],
        &[run(1, true, 160.0, 64.0, 8.0)],
        &[receiver("h", 30.0), office, elsewhere, church],
        &[],
        &s,
    );
    let r = answer["receivers"].as_array().unwrap();
    assert_eq!(r[0]["limit"], json!({ "day": 59.0, "night": 49.0 }));
    assert_eq!(r[1]["limit"], json!({ "day": 69.0, "night": 59.0 }));
    assert_eq!(r[2]["error"], "other_plane");
    assert_eq!(r[3]["error"], "unknown_use");
}
