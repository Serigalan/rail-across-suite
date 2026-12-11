// model3d — the 3D model of a variant (decision 0018): what the 3D viewer
// shows, and what the IFC export writes — one model, computed by
// the core's Rust module (crates/model3d). Tracks with their rails, sleepers
// and ballast, platforms, buffer stops, signals, masts and contact wires,
// noise barriers, retaining walls and bridge decks, each a triangle mesh.
//
// This file is the module's public face: code outside packages/core/src/model3d/
// imports from here and nowhere else (tools/modules.mjs). See docs/model3d.md.

import { viaRust } from '../native/index.js'

/**
 * The model for the 3D viewer: `modelScene(project, { day, domains, plane })`
 * with `plane: { epsg, origin: [e, n, z] }` → the objects in that plane, in
 * metres from its origin (x east, y north, z up), and `plane` in place of
 * `origin`. Without `plane`, the model for a map:
 * `modelScene(project, { day, domains })` →
 * `{ origin: { lng, lat }, objects: [{ id, source, kind, name, track, status,
 * draped, color, positions, indices, instances? }], counts, notes, corridors:
 * [{ track, points }] }` — a corridor where the terrain gives way to a track
 * with a gradient (per sample x, y, its ballast's bottom [m], half the width).
 * `project` is the record (the held one crosses as a marker) or an
 * infra-data-1.0 document; `domains` the discipline domains the page is
 * editing — `{ signalling, electrification }` as it holds them, shown instead
 * of the record's —; `day` leaves out what does not stand then. Positions are
 * Web Mercator around `origin`, in metres as at its latitude (x east, y north,
 * z up, heights in the same units); `positions`, `indices` (Uint32 triangles)
 * and `instances` (13 floats each: place, the axes along, left and up, scale
 * — one shape placed many times, the sleepers) are little-endian typed arrays
 * in Base64 (decodeScene turns them into typed arrays). `draped`: its track
 * states no gradient, its heights are over 0 — the map lays it on the ground.
 */
export const modelScene = viaRust('model3d.modelScene')

/**
 * The model as an IFC 4.3 file (IFC4X3_ADD2): `writeIfc(project, { day,
 * domains, now, version, fileName })` → `{ text, counts, notes }` — the file's
 * text, how many objects of each IFC entity it holds (`IfcRail`,
 * `IfcAlignment`, …), and what was not written (`not_written`: collection,
 * id, why) or written with a value the project does not state (`defaulted`:
 * collection, id, field, value).
 */
export const writeIfc = viaRust('model3d.writeIfc')

/** Base64 as bytes. */
function bytesOf(b64) {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}

/**
 * modelScene's answer with its meshes as typed arrays: `positions`
 * Float32Array, `indices` Uint32Array, `instances` Float32Array or null; each
 * corridor's `points` a Float32Array of 4 per sample.
 */
export function decodeScene(scene) {
  return {
    ...scene,
    objects: scene.objects.map(o => ({
      ...o,
      positions: new Float32Array(bytesOf(o.positions).buffer),
      indices: new Uint32Array(bytesOf(o.indices).buffer),
      instances: o.instances ? new Float32Array(bytesOf(o.instances).buffer) : null,
    })),
    corridors: (scene.corridors ?? []).map(c => ({ track: c.track, points: new Float32Array(bytesOf(c.points).buffer) })),
  }
}
