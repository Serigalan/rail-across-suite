// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! How long the model of a document takes: `cargo run --release -p rail-across-model3d --example time_scene <doc.json>`.

use std::time::Instant;

fn main() {
    let file = std::env::args().nth(1).expect("an infra-data document");
    let doc: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).unwrap()).unwrap();
    let t = Instant::now();
    let record = rail_across_doc::door::from_document(&doc).unwrap();
    println!("record {:?}", t.elapsed());
    let t = Instant::now();
    let scene = rail_across_model3d::scene::model_scene(&record, &serde_json::json!({}), rail_across_model3d::scene::FrameKind::Map).unwrap();
    println!("scene {:?}: {} objects", t.elapsed(), scene.objects.len());
    let t = Instant::now();
    let json = rail_across_model3d::scene_json(&record, &serde_json::json!({})).unwrap();
    println!("scene_json {:?}: {} bytes", t.elapsed(), json.to_string().len());
    let t = Instant::now();
    let ifc = rail_across_model3d::write_ifc(&record, &serde_json::json!({})).unwrap();
    println!("ifc {:?}: {} bytes", t.elapsed(), ifc["text"].as_str().unwrap().len());
}
