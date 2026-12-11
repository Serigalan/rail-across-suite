// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The model of a small project with everything the model knows: a line with
//! a turnout, a gradient with a vertical curve, cant in the arc, a platform,
//! a buffer stop, a signal, a mast with its contact wire, a noise barrier, a
//! retaining wall and a bridge — on the map and in the IFC file. With
//! `RA_IFC_OUT=<file>` the file is written there, for IfcOpenShell to check.

use rail_across_geom::element::Utm;
use rail_across_geom::factory::{arc_element, straight_element};
use rail_across_js::Object;
use rail_across_model3d::scene::{FrameKind, Kind, model_scene};
use rail_across_model3d::{scene_json, write_ifc};
use serde_json::{Value, json};

fn project() -> Value {
    let p = |e: f64, n: f64| Utm { e, n, zone: 25832 };
    let none = Object::new();
    let line = straight_element(p(690_000.0, 5_710_000.0), p(690_200.0, 5_710_000.0), &none).unwrap();
    let on = straight_element(p(690_200.0, 5_710_000.0), p(690_300.0, 5_710_000.0), &none).unwrap();
    let a = 30.0_f64 / 300.0;
    let end = p(690_200.0 + 300.0 * a.sin(), 5_710_000.0 + 300.0 * (1.0 - a.cos()));
    let mut branch = arc_element(p(690_200.0, 5_710_000.0), end, -300.0, &none).unwrap();
    branch["cant"] = json!(60);
    let heights = json!([{ "station": 0, "z": 100.0 }, { "station": 120, "z": 101.2, "rv": 5000 }, { "station": 200, "z": 100.8 }]);
    json!({
        "id": "model-test",
        "title": "Testdorf",
        "tracks": [
            { "id": "line", "name": "1", "epsg": 25832, "elements": [line], "heights": heights, "rails": [{ "type": "60E2", "from": 0, "to": 80 }] },
            { "id": "on", "name": "1a", "epsg": 25832, "elements": [on], "heights": [{ "station": 0, "z": 100.8 }, { "station": 100, "z": 100.3 }] },
            { "id": "branch", "name": "2", "epsg": 25832, "elements": [branch], "lifespan": { "from": "2027-05-01" } },
        ],
        "switches": [{
            "switchId": "w1", "kind": "switch", "name": "W1", "label": "300 – 1:9",
            "ports": {
                "A": { "trackId": "line", "endpoint": "END" },
                "B1": { "trackId": "branch", "endpoint": "BEGIN" },
                "B2": { "trackId": "on", "endpoint": "BEGIN" },
            },
        }],
        "endMarks": [{ "id": "stop", "kind": "buffer_stop", "trackId": "line", "endpoint": "BEGIN" }],
        "platforms": [{ "id": "pl", "trackId": "line", "startStation": 20, "endStation": 160, "side": "left", "height": 760 }],
        "noiseBarriers": [{ "id": "lsw", "name": "LSW Nord", "at": { "anchor": "station", "trackId": "line", "startStation": 30, "endStation": 190, "side": "right" }, "kind": "absorbing", "offset": 4.5, "height": 3.0 }],
        "retainingWalls": [{ "id": "stw", "at": { "anchor": "station", "trackId": "on", "startStation": 10, "endStation": 90, "side": "left" }, "kind": "gravity", "offset": 3.5, "height": 2.0 }],
        "bridges": [{ "id": "br", "name": "EÜ Mühlbach", "at": { "anchor": "station", "trackId": "line", "startStation": 170, "endStation": 185 }, "kind": "beam", "spans": 1 }],
        "signalling": { "collections": { "signals": [
            { "id": "sig-a", "name": "A", "kind": "real", "at": { "anchor": "station", "trackId": "line", "station": 10, "side": "right", "offset": 3.1, "direction": "up" } },
            { "id": "sig-v", "kind": "virtual", "at": { "anchor": "station", "trackId": "line", "station": 50 } },
            { "id": "orphan", "kind": "real", "at": { "anchor": "plane", "easting": 1, "northing": 2, "epsg": 25832 } },
        ] } },
        "electrification": { "collections": {
            "contactWires": [{ "id": "fd1", "name": "FD 1", "voltage": "15kV16.7Hz" }],
            "masts": [{ "id": "m1", "name": "1", "kind": "cantilever", "at": { "anchor": "station", "trackId": "line", "station": 60, "side": "right", "offset": 3.3 } }],
            "suspensionPoints": [
                { "id": "s1", "mastId": "m1", "contactWireId": "fd1", "at": { "anchor": "station", "trackId": "line", "station": 60 }, "height": 5.5, "stagger": 0.3 },
                { "id": "s2", "contactWireId": "fd1", "at": { "anchor": "station", "trackId": "line", "station": 120 }, "height": 5.5, "stagger": -0.3 },
                { "id": "s3", "contactWireId": "fd1", "at": { "anchor": "station", "trackId": "line", "station": 180 }, "height": 5.5, "stagger": 0.3 },
            ],
        } },
    })
}

fn count(scene: &rail_across_model3d::scene::Scene, kind: Kind) -> usize {
    scene.objects.iter().filter(|o| o.kind == kind).count()
}

#[test]
fn everything_the_model_knows_is_in_it() {
    let scene = model_scene(&project(), &json!({}), FrameKind::Plane).unwrap();
    assert_eq!(scene.tracks.len(), 3);
    // Two rail profiles on the line (60E2 to 80 m, then 54E4), one on the others; two rails each.
    assert_eq!(count(&scene, Kind::Rail), 2 * 4);
    assert_eq!(count(&scene, Kind::Ballast), 3);
    for kind in [
        Kind::Platform,
        Kind::BufferStop,
        Kind::Signal,
        Kind::Mast,
        Kind::ContactWire,
        Kind::NoiseBarrier,
        Kind::RetainingWall,
        Kind::BridgeDeck,
    ] {
        assert_eq!(count(&scene, kind), 1, "{kind:?}");
    }
    // The orphan stands nowhere on a track; the virtual signal is not a thing to see.
    assert_eq!(scene.notes.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["orphan"]);
    // A sleeper every 0.6 m on the 200 m line.
    let sleepers: usize = scene
        .objects
        .iter()
        .filter(|o| o.kind == Kind::Sleepers && o.track.as_deref() == Some("line"))
        .map(|o| o.instances.len())
        .sum();
    assert_eq!(sleepers, 333);
    // The line's axis at its start: at the origin's height plus the gradient's.
    let line = scene.tracks.iter().find(|t| t.id == "line").unwrap();
    assert!((line.axis[0][2] - 100.0).abs() < 1e-9, "{:?}", line.axis[0]);
    // In the arc the left rail stands higher than the right: the cant.
    let branch = scene.objects.iter().find(|o| o.id.starts_with("branch/rail-left")).unwrap();
    let right = scene.objects.iter().find(|o| o.id.starts_with("branch/rail-right")).unwrap();
    let top = |o: &rail_across_model3d::scene::Object| o.mesh.positions.iter().map(|p| p[2]).fold(f64::MIN, f64::max);
    assert!(top(branch) > top(right) + 0.05, "{} {}", top(branch), top(right));
}

#[test]
fn a_day_leaves_out_what_does_not_stand_yet() {
    let scene = model_scene(&project(), &json!({ "day": "2027-01-01" }), FrameKind::Plane).unwrap();
    assert_eq!(scene.tracks.len(), 2);
    let later = model_scene(&project(), &json!({ "day": "2027-06-01" }), FrameKind::Plane).unwrap();
    assert_eq!(later.tracks.len(), 3);
    // The stages the Layout-Tool names besides the days.
    assert_eq!(
        model_scene(&project(), &json!({ "day": "existing" }), FrameKind::Plane).unwrap().tracks.len(),
        2
    );
    assert_eq!(model_scene(&project(), &json!({ "day": "final" }), FrameKind::Plane).unwrap().tracks.len(), 3);
}

#[test]
fn the_domains_handed_in_are_shown_instead_of_the_records() {
    let draft = json!({ "signalling": { "collections": { "signals": [
        { "id": "sig-b", "name": "B", "kind": "real", "at": { "anchor": "station", "trackId": "on", "station": 50, "side": "left" } },
        { "id": "sig-c", "name": "C", "kind": "real", "at": { "anchor": "station", "trackId": "on", "station": 70, "side": "left" } },
    ] } } });
    let scene = model_scene(&project(), &json!({ "domains": draft }), FrameKind::Plane).unwrap();
    assert_eq!(count(&scene, Kind::Signal), 2);
}

#[test]
fn the_map_gets_its_meshes_in_base64() {
    let out = scene_json(&project(), &json!({})).unwrap();
    assert!((out["origin"]["lng"].as_f64().unwrap() - 11.7).abs() < 0.2);
    let objects = out["objects"].as_array().unwrap();
    let sleepers = objects.iter().find(|o| o["kind"] == "sleepers").unwrap();
    // 13 floats of 4 bytes per sleeper.
    let b64 = sleepers["instances"].as_str().unwrap();
    assert_eq!(b64.len() % 4, 0);
    assert!(
        objects.iter().all(|o| o["draped"] == json!(o["track"] == "branch")),
        "only the branch has no gradient of its own"
    );
    assert_eq!(out["counts"]["signal"], 1);
    // The terrain gives way to the tracks with a gradient, not to the branch, which lies on it.
    let corridors: Vec<&str> = out["corridors"].as_array().unwrap().iter().map(|c| c["track"].as_str().unwrap()).collect();
    assert_eq!(corridors, ["line", "on"]);
}

#[test]
fn on_the_map_the_terrain_gives_way_to_the_ballast_and_an_ungraded_track_lies_on_it() {
    let scene = model_scene(&project(), &json!({}), FrameKind::Map).unwrap();
    let line = scene.corridors.iter().find(|c| c.track == "line").unwrap();
    // 60E2 (172 mm) on B70 (210 mm) and 0.3 m of ballast under the top of the rail at 100 m, 5 cm more.
    let [_, _, bottom, half] = line.points[0];
    assert!((bottom - (100.0 - 0.172 - 0.21 - 0.3 - 0.05)).abs() < 1e-6, "{bottom}");
    // The ballast's foot: 1.3 m + 0.4 m out at its top, 1.5 times its height more, and the margin.
    assert!(half > 2.4 && half < 3.4, "{half}");
    // The branch has no gradient: its rails' top 0.66 m over the ground it is laid on.
    let branch = scene.tracks.iter().find(|t| t.id == "branch").unwrap();
    assert!((branch.axis[0][2] - (0.154 + 0.21 + 0.3)).abs() < 1e-3, "{:?}", branch.axis[0]);
}

#[test]
fn the_ifc_file_holds_the_model_and_the_alignments() {
    let out = write_ifc(
        &project(),
        &json!({ "now": "2026-11-26T12:00:00", "version": "test", "fileName": "testdorf.ifc" }),
    )
    .unwrap();
    let text = out["text"].as_str().unwrap();
    if let Ok(file) = std::env::var("RA_IFC_OUT") {
        std::fs::write(file, text).unwrap();
    }
    assert!(text.starts_with("ISO-10303-21;"));
    assert!(text.contains("FILE_SCHEMA(('IFC4X3_ADD2'));"));
    assert!(text.contains("IFCPROJECTEDCRS('EPSG:25832'"));
    assert!(text.contains("IFCMAPCONVERSION("));
    assert_eq!(out["counts"]["IfcAlignment"], 3);
    assert_eq!(out["counts"]["IfcRailwayPart"], 3);
    assert_eq!(out["counts"]["IfcRail"], 8);
    assert_eq!(out["counts"]["IfcSignal"], 1);
    assert_eq!(out["counts"]["IfcWall"], 2);
    assert!(text.contains(".CIRCULARARC."));
    assert!(text.contains(".PARABOLICARC."));
    assert!(text.contains("IFCALIGNMENTCANT("));
    assert!(text.is_ascii(), "STEP is ASCII; what is not is escaped");
    // The branch has no gradient: its heights are written as 0 and said so.
    assert!(out["notes"].as_array().unwrap().iter().any(|n| n["code"] == "defaulted" && n["id"] == "branch"));
    // Written again, the same file: the ids are made by name.
    let again = write_ifc(
        &project(),
        &json!({ "now": "2026-11-26T12:00:00", "version": "test", "fileName": "testdorf.ifc" }),
    )
    .unwrap();
    assert_eq!(again["text"], out["text"]);
}

#[test]
fn the_ifc_file_holds_the_kinds_asked_for() {
    let out = write_ifc(&project(), &json!({ "kinds": ["rail", "signal"], "alignments": false })).unwrap();
    let text = out["text"].as_str().unwrap();
    assert_eq!(out["counts"]["IfcRail"], 8);
    assert_eq!(out["counts"]["IfcSignal"], 1);
    assert!(out["counts"].get("IfcWall").is_none());
    assert!(out["counts"].get("IfcAlignment").is_none());
    assert!(!text.contains("IFCALIGNMENT("));
    // Without bodies and alignments a track has no part.
    let none = write_ifc(&project(), &json!({ "kinds": [], "alignments": false })).unwrap();
    assert!(none["counts"].get("IfcRailwayPart").is_none());
}

#[test]
fn a_3d_view_takes_the_model_in_its_own_plane_and_origin() {
    let at = json!({ "plane": { "epsg": 25832, "origin": [500_000.0, 5_700_000.0, 100.0] } });
    let v = scene_json(&project(), &at).unwrap();
    assert_eq!(v["plane"]["epsg"], 25832);
    assert!(v.get("origin").is_none());
    let map = scene_json(&project(), &json!({})).unwrap();
    assert!(map["origin"]["lng"].is_number());
    assert_eq!(v["objects"].as_array().unwrap().len(), map["objects"].as_array().unwrap().len());
}
