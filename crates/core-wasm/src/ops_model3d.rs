// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The 3D model (`@rail-across/core/model3d`, decision 0018): the map's meshes and the IFC file.

use serde_json::{Value, json};

use crate::args::Args;
use crate::ops::Failure;

fn thrown(m: String) -> Failure {
    Failure {
        error: "thrown".into(),
        detail: Some(m.clone()),
        data: Some(json!({ "message": m })),
    }
}

/// Runs operation `op`, where it is one of these.
pub fn run(op: &str, input: &Value) -> Option<Result<Value, Failure>> {
    let a = Args::new(input);
    let options = a.opt(1).unwrap_or(&Value::Null);
    match op {
        "model3d.modelScene" => Some(rail_across_model3d::scene_json(a.v(0), options).map_err(thrown)),
        "model3d.writeIfc" => Some(rail_across_model3d::write_ifc(a.v(0), options).map_err(thrown)),
        _ => None,
    }
}
