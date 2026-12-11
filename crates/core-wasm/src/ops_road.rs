// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The road module's operations, named and called as the JavaScript's.

use rail_across_js::number;
use rail_across_road::bridge as br;
use rail_across_road::record as rd;
use serde_json::Value;

use crate::args::{Args, opt_num, opt_str};
use crate::ops::Failure;

/// Runs road operation `op`, where it is one.
pub fn run(op: &str, input: &Value) -> Option<Result<Value, Failure>> {
    let a = Args::new(input);
    let ok = |v: Value| Some(Ok(v));
    match op {
        "road.roadLength" => ok(number(rd::road_length(a.v(0)))),
        "road.roadHeight" => ok(opt_num(rd::road_height(a.v(0), a.f(1)))),
        "road.formation" => ok(number(rd::formation(a.v(0), a.s(1)))),
        "road.laneLines" => ok(Value::Array(rd::lane_lines(a.v(0)))),
        "road.roadProfile" => ok(Value::Array(rd::road_profile(a.v(0), a.of(1).unwrap_or(rd::EVERY)))),
        "road.terrainRequest" => ok(rd::terrain_request(a.v(0), a.v(1))),
        "road.earthwork" => ok(rd::earthwork(a.v(0), &a.list(1), a.v(2))),
        "road.roadOf" => ok(rd::road_of(a.v(0), a.opt(1))),
        "road.roadDefect" => ok(opt_str(rd::road_defect(a.v(0)))),
        "road.roadCrossings" => ok(Value::Array(br::crossings(a.v(0), &a.list(1)))),
        "road.bridgeCandidates" => ok(Value::Array(br::candidates(a.v(0), &a.list(1)))),
        "road.bridgeDesign" => ok(br::design(a.v(0), a.v(1), &a.list(2))),
        "road.bridgeGap" => ok(br::road_gap(a.v(0))
            .map(|(f, t)| serde_json::json!([number(f), number(t)]))
            .unwrap_or(Value::Null)),
        "road.deckDepth" => ok(number(br::deck_depth(a.f(0), rail_across_js::truthy(a.opt(1))))),
        _ => None,
    }
}
