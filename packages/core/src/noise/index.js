// noise — the noise study of a variant (decision 0016): the trains' emission
// along the tracks from their speeds, the curves they run through and the
// cant deficiency or excess they run with, and the levels heard at the
// receivers, nothing from where a noise barrier stands between.
//
// Computed by the core's Rust module (decision 0005: crates/noise). The
// speeds come from the running time simulation and are handed in; the
// Noise-Study-Tool runs both in a worker.
//
// This file is the module's public face: code outside packages/core/src/noise/
// imports from here and nowhere else (tools/modules.mjs). See docs/noise.md.

import { viaRust } from '../native/index.js'

/**
 * The assumptions proposed: { settings: { regional, longDistance, freight
 * ({ vehicle, discBrakes }), dwell, baseLevel, speedFactor, leastSpeed,
 * tightRadius, tightCurve, wideRadius, wideCurve, cantPer100, cantMost, step,
 * receiverHeight, barrierOffset, reach, limits }, groups: ['regional',
 * 'longDistance', 'freight'] }.
 */
export const noiseDefaults = viaRust('noise.noiseDefaults')

/**
 * The study over `tracks` (as the store holds them): `runs` [{ group,
 * pieces: [{ trackId, start, end }], positions, speeds (m/s), trainLength,
 * day, night }] — a group of trains of a direction over its way, the speeds
 * of their heads, how many pass by day and by night —, `receivers` the noise
 * layer's, `barriers` the civil layer's noise barriers, `settings` as
 * noiseDefaults gives them, what is left out taken from there.
 * { step, emission: [{ trackId, from, to, day, night }], receivers: [{ id,
 * use, day, night, limit, groups, heard, blocked } | { id, use, error }] },
 * levels in dB(A), null where nothing is heard.
 */
export const noiseStudy = viaRust('noise.noiseStudy')
