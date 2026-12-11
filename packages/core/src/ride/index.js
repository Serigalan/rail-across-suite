// ride — the physical figures of a layout (decision 0015): every way a train
// can run over the net, and what a reference coach and a reference wagon meet
// along it — lateral acceleration and its steps, jerk and roll acceleration in
// the body as its suspension passes them on, roll rate and angle, the lateral
// force with the suspension swinging, the springs' travel, the twist of a cant
// ramp, the cant excess of a slow freight train.
//
// The search and the figures are computed by the core's Rust module
// (decision 0005: crates/ride). The speeds a train reaches come from the
// running time simulation and are handed in; the Layout-Tool runs both in a
// worker.
//
// This file is the module's public face: code outside packages/core/src/ride/
// imports from here and nowhere else (tools/modules.mjs). See docs/ride.md.

import { viaRust } from '../native/index.js'

/** The proposals: { settings: { coach, wagon, limits, railDistance, step, cover, maxRoutes, topSpeed, curveAcceleration }, criteria: [{ id, vehicle, unit }] }. */
export const rideDefaults = viaRust('ride.rideDefaults')

/**
 * Every way over the net of `tracks` and `switches` (as the store holds
 * them), `settings` giving how far a way runs along a track already run
 * along (`cover`) and how many are looked for (`maxRoutes`):
 * { routes: [{ pieces: [{ trackId, start, end }], junctions: [{ switchId, route } | null], end }], truncated }.
 */
export const findRideRoutes = viaRust('ride.findRideRoutes')

/**
 * The figures along `route` over `tracks` (those it runs along suffice),
 * `profiles` the speeds of the trains' heads { coach, fast, slow }, each
 * { positions, speeds (m/s), trainLength }, or missing where the design speed
 * is to stand in; `settings` as rideDefaults gives them, what is left out
 * taken from there; `{ series }` the curves for the diagrams too.
 * { length, offsets, summary, limits, findings, unchecked, trains, series? }.
 */
export const evaluateRide = viaRust('ride.evaluateRide')

/**
 * The highest speed along `route` by its figures: at every metre the fastest
 * speed, on the 5 km/h step from `settings.topSpeed` down, at which no figure
 * passes its limit there, and the criterion that stops the next step up.
 * { grid, length, offsets, vmax: [km/h | null], governing: [criterion | null], unchecked, top, step }.
 */
export const maxSpeedRide = viaRust('ride.maxSpeedRide')
