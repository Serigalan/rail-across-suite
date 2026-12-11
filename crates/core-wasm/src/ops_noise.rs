// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The operations of the noise study (`@rail-across/core/noise`), named as
//! the JavaScript's: the assumptions proposed, the study itself.

use rail_across_noise::settings::Settings;
use rail_across_noise::study::{GROUPS, Run, study};
use serde_json::{Value, json};

use crate::args::Args;
use crate::ops::Failure;

/// Runs operation `op`, where it is one of these.
pub fn run(op: &str, input: &Value) -> Option<Result<Value, Failure>> {
    let a = Args::new(input);
    match op {
        // the assumptions proposed, and the groups of trains in their order
        "noise.noiseDefaults" => Some(Ok(json!({ "settings": Settings::default().to_json(), "groups": GROUPS }))),
        // (tracks, runs, receivers, barriers, settings) → the emission and the levels at the receivers
        "noise.noiseStudy" => {
            let s = Settings::from_json(a.v(4));
            let runs: Vec<Run> = a.list(1).iter().filter_map(Run::from_json).collect();
            Some(Ok(study(&a.list(0), &runs, &a.list(2), &a.list(3), &s)))
        }
        _ => None,
    }
}
