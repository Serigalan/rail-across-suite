// road — road axes of the civil layer (decision 0027): their cross section —
// lanes, edges, slopes — and the earthwork against the ground. Computed by
// the core's Rust module (decision 0005: crates/road), called with the
// arguments as the JavaScript took them.
//
// This file is the module's public face: code outside packages/core/src/road/
// imports from here and nowhere else (tools/modules.mjs). See docs/road.md.

import { viaRust } from '../native/index.js'

/** A new road's lanes, edges and slopes, and the earthwork's spacing — as crates/road states them. */
export const ROAD_DEFAULTS = Object.freeze({ laneWidth: 3.5, edgeWidth: 1.5, slope: 1.5, every: 10, reach: 30, step: 1 })

/** How long a road is [m]. */
export const roadLength = viaRust('road.roadLength')
/** The gradient's height at a station with its vertical curves, null beyond the gradient. */
export const roadHeight = viaRust('road.roadHeight')
/** The formation's width from the axis to its edge on a side ('left' | 'right'): lanes and edge [m]. */
export const formation = viaRust('road.formation')
/** The lines a road is drawn by across its axis: [{ offset, kind: 'lane' | 'edge', side }], positive to the right. */
export const laneLines = viaRust('road.laneLines')
/** The axis every `every` metres: [{ station, point: [E, N], z }], z the gradient's height or null. */
export const roadProfile = viaRust('road.roadProfile')
/**
 * Where to fetch the ground's heights for the earthwork, `{ every, reach, step }`:
 * `{ offsets, sections: [{ station, points: [[E, N], …] }] }` in the road's plane.
 */
export const terrainRequest = viaRust('road.terrainRequest')
/**
 * The earthwork against the ground: `terrain` one list of heights per section of
 * `terrainRequest(road, opts)`, null where none was found. `{ sections, cut, fill,
 * missing, unreached, strips }` — volumes in m³, areas in m².
 */
export const earthwork = viaRust('road.earthwork')
/** A road from a track the alignment's commands built, the rest from `keep` (the road it replaces) or a new road's. */
export const roadOf = viaRust('road.roadOf')
/** What is wrong with a road as kept, or null. */
export const roadDefect = viaRust('road.roadDefect')

// ── bridges where a road crosses a track ──

/** What a road bridge assumes where nothing else is asked — as crates/road (bridge.rs) states it. */
export const BRIDGE_DEFAULTS = Object.freeze({ railClearance: 5.7, roadClearance: 4.7, kind: 'halfFrame', material: 'concrete' })

/** Where a road crosses `tracks`: [{ trackId, trackName, roadStation, trackStation, point, angle }] along the road. */
export const roadCrossings = viaRust('road.roadCrossings')
/** The crossings grouped into the bridges they want: [{ station, trackIds, crossings }]. */
export const bridgeCandidates = viaRust('road.bridgeCandidates')
/**
 * A road bridge worked out on its road and the project's tracks: clear span square and skew,
 * deck depth by span and load (LM1 road, LM71 rail), walls, length, width, the clearance asked
 * and the one the heights leave, the height needed, its outline in the road's plane.
 */
export const bridgeDesign = viaRust('road.bridgeDesign')
/** The stretch [from, to] of the road a bridge carries it over — what the earthwork leaves out —, or null. */
export const bridgeGap = viaRust('road.bridgeGap')
/** A frame's deck depth for a span [m], under rail traffic where `rail`. */
export const deckDepth = viaRust('road.deckDepth')
