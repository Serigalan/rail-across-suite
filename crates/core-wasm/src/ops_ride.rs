// SPDX-FileCopyrightText: 2026 Serigalan and the Rail-Across-Suite contributors
// SPDX-License-Identifier: LGPL-3.0-only

//! The operations of the physical figures (`@rail-across/core/ride`), named
//! as the JavaScript's: the defaults, the ways over a net, the figures along
//! one of them.

use rail_across_ride::evaluate::{CRITERIA, Profiles, evaluate};
use rail_across_ride::line::Line;
use rail_across_ride::routes::{Route, find_routes};
use rail_across_ride::settings::Settings;
use rail_across_ride::vmax::max_speed;
use serde_json::{Value, json};

use crate::args::Args;
use crate::ops::Failure;

/// Runs operation `op`, where it is one of these.
pub fn run(op: &str, input: &Value) -> Option<Result<Value, Failure>> {
    let a = Args::new(input);
    match op {
        // the vehicles and limits proposed, and the criteria in their order
        "ride.rideDefaults" => Some(Ok(json!({
            "settings": Settings::default().to_json(),
            "criteria": CRITERIA.iter().map(|(id, whose, unit)| json!({ "id": id, "vehicle": whose, "unit": unit })).collect::<Vec<_>>(),
        }))),
        // (tracks, switches, settings) → { routes, truncated }
        "ride.findRideRoutes" => {
            let s = Settings::from_json(a.v(2));
            let found = find_routes(&a.list(0), &a.list(1), s.cover, s.max_routes);
            Some(Ok(json!({
                "routes": found.routes.iter().map(Route::to_json).collect::<Vec<_>>(),
                "truncated": found.truncated,
            })))
        }
        // (tracks, route, profiles, settings, { series }) → the figures
        "ride.evaluateRide" => {
            let s = Settings::from_json(a.v(3));
            let route = Route::from_json(a.v(1));
            if route.pieces.is_empty() {
                return Some(Err(Failure::new("thrown", Some("a way without pieces".into()))));
            }
            let line = Line::new(&a.list(0), &route.pieces, s.rail_distance);
            let series = a.option(4, "series").and_then(Value::as_bool).unwrap_or(false);
            Some(Ok(evaluate(&line, &Profiles::from_json(a.v(2)), &s, series).json))
        }
        // (tracks, route, settings) → the highest speed along the way by its figures
        "ride.maxSpeedRide" => {
            let s = Settings::from_json(a.v(2));
            let route = Route::from_json(a.v(1));
            if route.pieces.is_empty() {
                return Some(Err(Failure::new("thrown", Some("a way without pieces".into()))));
            }
            let line = Line::new(&a.list(0), &route.pieces, s.rail_distance);
            Some(Ok(max_speed(&line, &s, s.top_speed, 5.0, 1.0)))
        }
        _ => None,
    }
}
