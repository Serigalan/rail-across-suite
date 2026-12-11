/**
 * Height points depending on others (decisions 390, 392): a point may follow
 * another — `depId` on it, the id of the point it follows, kept in the
 * project —, and a point that does is shown only: its height is worked out.
 * The way it follows (`depMode`):
 *
 * - 'lds' — the source's cant over the offset between the two
 *   (switch planeFrom: z + u/1500·y);
 * - 'continueBefore' / 'continueAfter' — the gradient of the stretch before /
 *   after the source carried on to the point;
 * - read from a file as well: 'wa' — the same height — and 'continue' — the
 *   gradient from the side away from the point —, no longer offered.
 *   Without a mode: 'lds'.
 *
 * A turnout has no rules of its own here (decision 0019): the tracks meeting
 * at its node are one height and, along the main route, one gradient — what
 * the store's joints carry (storage.setHeightsForTracks) —, and nothing ties
 * a branch to the main route's plane further on.
 *
 * The store works the dependencies out after every write
 * (withDependentHeights), every source before what depends on it, for what
 * the write touched. A ring of dependencies is refused where it would be
 * made, and left as it is where it is found. A dependency names its source
 * by the point's id, which stays with the point however its track is split
 * or joined.
 */

import { heightAt, jointGroup, pointAtStation, roundHeight, generateId } from '@rail-across/core/track'
import { planeFrom, roundMm, STATION_TOL, switchBodySpans, turnoutHeldSpans, Z_TOL } from '@rail-across/core/switch'

/** A point this close to where a track is picked is the one picked [m]. */
const SNAP = 0.5

const trackOf = (project, id) => project.tracks.find(t => t.id === id) ?? null
const heightsOf = (project, id) => trackOf(project, id)?.heights ?? null
const keyOf = (r) => `${r.trackId}|${r.index}`
const zOf = (project, r) => heightsOf(project, r.trackId)?.[r.index]?.z ?? null

/** Every point id of a project: Map(id → { trackId, index }). */
function pointIds(project) {
  const out = new Map()
  for (const t of project.tracks) (t.heights ?? []).forEach((p, index) => { if (p.id && !out.has(p.id)) out.set(p.id, { trackId: t.id, index }) })
  return out
}

/** How a point may be made to depend on another (decisions 390, 392). */
export const DEPENDENCY_MODES = ['lds', 'continueBefore', 'continueAfter']
// What a project may say besides: the same height ('wa') and, from before
// decision 392, the gradient from the side away from the point.
const KNOWN_MODES = new Set([...DEPENDENCY_MODES, 'wa', 'continue'])
const CONTINUING = new Set(['continue', 'continueBefore', 'continueAfter'])

const modeOf = (p) => (KNOWN_MODES.has(p?.depMode) ? p.depMode : 'lds')

/**
 * The height a point depending on `src` takes, the way `mode` says: 'wa' the
 * same; 'lds' the source's cant over the offset across (planeFrom);
 * 'continueBefore' / 'continueAfter' the gradient of the source's track on
 * the stretch before / after the source, carried on to the point — along the
 * source's track, over the run from the source to the point (on another
 * track: its foot along the source's); 'continue' the one from the side away
 * from the point. The point itself does not count as the source's neighbour:
 * next to it, it lies on the line through the source and the point beyond.
 * Where the side has no point, the other's gradient is taken.
 */
function followZ(project, src, dst, mode) {
  const zs = zOf(project, src)
  if (zs == null) return null
  if (mode === 'wa') return zs
  const st = trackOf(project, src.trackId), dt = trackOf(project, dst.trackId)
  const s0 = st.heights[src.index].station, s1 = dt.heights[dst.index].station
  if (CONTINUING.has(mode)) {
    const h = st.heights
    let a = s1 - s0
    if (dt.id !== st.id) {
      const p = pointAtStation(st, s0), q = pointAtStation(dt, s1)
      if (!p || !q) return null
      const b = p.bearing * Math.PI / 180
      a = Math.sin(b) * (q.utm.easting - p.utm.easting) + Math.cos(b) * (q.utm.northing - p.utm.northing)
    }
    const near = (i) => (dt.id === st.id && i === dst.index ? h[2 * i - src.index] : h[i])
    const into = (n) => (n && n.station !== s0 ? (zs - n.z) / (s0 - n.station) : null)
    const before = into(near(src.index - 1)), after = into(near(src.index + 1))
    const [own, other] = mode === 'continueBefore' || (mode === 'continue' && a >= 0) ? [before, after] : [after, before]
    return zs + (own ?? other ?? 0) * a
  }
  return planeFrom(st, s0, zs, dt, s1)
}

/**
 * Every point of a project that follows another: Map(key → { ref, kind:
 * 'own', mode, sources, z }) — `z(project)` the height it takes there.
 */
function dependencies(project) {
  const nodes = new Map()
  const ids = pointIds(project)
  for (const t of project.tracks) {
    (t.heights ?? []).forEach((p, index) => {
      const from = p.depId && ids.get(p.depId)
      if (!from) return
      const ref = { trackId: t.id, index }
      if (keyOf(from) === keyOf(ref)) return
      const mode = modeOf(p)
      nodes.set(keyOf(ref), { ref, kind: 'own', mode, sources: [from], z: (q) => followZ(q, from, ref, mode) })
    })
  }
  return nodes
}

/**
 * The keys of the nodes in the order they follow one another — every source
 * before what depends on it — and the ring: those that depend on themselves
 * over others, which are left out.
 */
function ordered(nodes) {
  const out = [], state = new Map(), ring = new Set()
  const visit = (k, path) => {
    if (state.get(k) === 2) return
    if (state.get(k) === 1) { for (const x of path.slice(path.indexOf(k))) ring.add(x); return }
    state.set(k, 1)
    for (const s of nodes.get(k).sources) if (nodes.has(keyOf(s))) visit(keyOf(s), [...path, k])
    state.set(k, 2)
    out.push(k)
  }
  for (const k of nodes.keys()) visit(k, [])
  return { order: out.filter(k => !ring.has(k)), ring }
}

// ── Writing ─────────────────────────────────────────────────────────────────

function withHeights(project, byTrack) {
  if (!byTrack.size) return project
  return { ...project, tracks: project.tracks.map(t => (byTrack.has(t.id) ? { ...t, heights: byTrack.get(t.id) } : t)) }
}

/** The points one height is written to with `ref`: every point at the joint it is one of. */
function groupOf(project, ref) {
  const g = jointGroup(project.tracks, project.switches ?? [], ref)
  return g?.length ? g : [ref]
}

/** The project with the fields of `patch` on one point and its group (groupOf); a field null goes. */
function patchPoint(project, ref, patch) {
  const byTrack = new Map()
  for (const p of groupOf(project, ref)) {
    const hh = byTrack.get(p.trackId) ?? heightsOf(project, p.trackId)
    if (!hh?.[p.index]) continue
    byTrack.set(p.trackId, hh.map((q, i) => {
      if (i !== p.index) return q
      const out = { ...q, ...patch }
      for (const k of Object.keys(patch)) if (patch[k] == null) delete out[k]
      return out
    }))
  }
  return withHeights(project, byTrack)
}

/** The project with one point — and its group — at height z, unless it is there already. */
function setHeight(project, ref, z) {
  const h = heightsOf(project, ref.trackId)
  if (!h?.[ref.index] || z == null || Math.abs(h[ref.index].z - z) <= Z_TOL) return project
  // Just beyond the tolerance it may round to what is there already.
  const zr = roundHeight(z)
  if (Math.abs(h[ref.index].z - zr) < 1e-9) return project
  return patchPoint(project, ref, { z: zr })
}

/** The project without a `depId` that names no point any more. */
function withoutLostLinks(project) {
  const ids = new Set(pointIds(project).keys())
  let changed = false
  const tracks = project.tracks.map(t => {
    if (!t.heights?.some(p => p.depId && !ids.has(p.depId))) return t
    changed = true
    return { ...t, heights: t.heights.map(p => {
      if (!p.depId || ids.has(p.depId)) return p
      const { depId: _d, ...rest } = p
      return rest
    }) }
  })
  return changed ? { ...project, tracks } : project
}

/**
 * What the store does to a write (`after`, from `before`): links to points
 * gone dropped, and every height that depends on what it changed worked out
 * again, every source before what depends on it. The same project where
 * nothing changes.
 */
export function withDependentHeights(before, after) {
  if (!after?.tracks) return after
  const was = new Map((before?.tracks ?? []).map(t => [t.id, t]))
  const changed = new Set(after.tracks.filter(t => {
    const b = was.get(t.id)
    return !b || b.heights !== t.heights || b.elements !== t.elements
  }).map(t => t.id))
  if (!changed.size) return after
  let p = withoutLostLinks(after)
  if (!p.tracks.some(t => t.heights?.some(q => q.depId))) return p
  const nodes = dependencies(p)
  const { order } = ordered(nodes)
  const dirty = new Set()
  for (const k of order) {
    const n = nodes.get(k)
    if (changed.has(n.ref.trackId) || n.sources.some(s => changed.has(s.trackId) || dirty.has(keyOf(s)))) dirty.add(k)
  }
  for (const k of order) {
    if (!dirty.has(k)) continue
    const n = nodes.get(k)
    p = setHeight(p, n.ref, n.z(p))
  }
  return p
}

/**
 * The project as it is opened: what no rule reads any more taken off — a
 * turnout's `toeLead`, a point's `free` (decision 0019). The same project
 * where neither is there.
 */
export function withoutTurnoutRules(project) {
  if (!project?.tracks) return project
  let changed = false
  const tracks = project.tracks.map(t => {
    if (!t.heights?.some(p => 'free' in p)) return t
    changed = true
    return { ...t, heights: t.heights.map(({ free: _f, ...rest }) => rest) }
  })
  const switches = (project.switches ?? []).map(sw => {
    if (!('toeLead' in sw)) return sw
    changed = true
    const { toeLead: _l, ...rest } = sw
    return rest
  })
  return changed ? { ...project, tracks, ...(project.switches ? { switches } : {}) } : project
}

// ── Making and taking away dependencies ─────────────────────────────────────

/** A point id not yet in the project: a UUID, as every id of the record (decision 0006). */
function newPointId(project) {
  const ids = pointIds(project)
  for (;;) {
    const id = generateId()
    if (!ids.has(id)) return id
  }
}

/**
 * The project with the point `dst` depending on `src` (refs { trackId,
 * index }): `src` given an id where it has none, `dst` — with the points
 * joined to it — told to follow it the way `mode` says (DEPENDENCY_MODES;
 * null: 'lds'); where `src` followed `dst`, that is turned round. Returns
 * { project } or { error }: 'same' (one point), 'ring' (it would come to
 * depend on itself, over other dependencies).
 */
export function dependOn(project, dst, src, { mode = null } = {}) {
  if (keyOf(dst) === keyOf(src) || groupOf(project, dst).some(r => keyOf(r) === keyOf(src))) return { error: 'same' }
  let p = project
  let id = heightsOf(p, src.trackId)[src.index].id
  if (!id) {
    id = newPointId(p)
    p = patchPoint(p, src, { id })
  }
  const had = heightsOf(p, dst.trackId)[dst.index]
  if (had.depId === id && (had.depMode ?? null) === (mode ?? null)) return { project: p }
  const dstId = had.id
  if (dstId && heightsOf(p, src.trackId)[src.index].depId === dstId) p = patchPoint(p, src, { depId: null })
  p = patchPoint(p, dst, { depId: id, depMode: KNOWN_MODES.has(mode) ? mode : null })
  if (ordered(dependencies(p)).ring.has(keyOf(dst))) return { error: 'ring' }
  return { project: p }
}

/** The project with the point `ref` (and those joined to it) let go of its dependency. The same project where it has none. */
export function releaseDependency(project, ref) {
  const p = heightsOf(project, ref.trackId)?.[ref.index]
  if (!p?.depId) return project
  return patchPoint(project, ref, { depId: null, depMode: null })
}

/**
 * The project with the way the point `ref` follows its source changed to
 * `mode` (DEPENDENCY_MODES). The same project where it has no source.
 */
export function setDependencyMode(project, ref, mode) {
  if (!heightsOf(project, ref.trackId)?.[ref.index]?.depId || !DEPENDENCY_MODES.includes(mode)) return project
  return patchPoint(project, ref, { depMode: mode })
}

/**
 * The project with a point depending on the point `src`, picked on the map
 * (decision 390): `target` a height point { trackId, index }, or a place on
 * a track { trackId, station } — the point there within 0.5 m, else a new
 * one on the gradient. Returns { project, ref } or { error }: 'no_height'
 * (the track has no gradient there), 'same', 'ring'.
 */
export function addDependentAt(project, src, target, { mode = null } = {}) {
  let p = project
  let ref = target.index != null ? { trackId: target.trackId, index: target.index } : null
  if (!ref) {
    const h = heightsOf(p, target.trackId)
    if (!(h?.length >= 2) || target.station < h[0].station - STATION_TOL || target.station > h[h.length - 1].station + STATION_TOL) {
      return { error: 'no_height' }
    }
    const near = h.reduce((best, q, i) => (Math.abs(q.station - target.station) <= SNAP
      && (best < 0 || Math.abs(q.station - target.station) < Math.abs(h[best].station - target.station)) ? i : best), -1)
    if (near >= 0) ref = { trackId: target.trackId, index: near }
    else {
      const station = roundMm(target.station)
      const next = [...h, { station, z: roundHeight(heightAt(h, station)) }].sort((x, y) => x.station - y.station)
      p = withHeights(p, new Map([[target.trackId, next]]))
      ref = { trackId: target.trackId, index: next.findIndex(q => q.station === station) }
    }
  }
  const r = dependOn(p, ref, src, { mode })
  return r.error ? r : { project: r.project, ref }
}

// ── What the profile shows ──────────────────────────────────────────────────

let lastRoles = null

/**
 * What the points of a project are, by track and stored index — what the
 * profile and its table show only:
 *   { kind: 'own' }              a point following another one
 *   { kind: 'locked', was }      a point locked by hand (Entscheidung 382),
 *                                `was` the role it has besides, or null
 */
export function heightRoles(project) {
  if (!project?.tracks) return new Map()
  if (lastRoles?.tracks === project.tracks) return lastRoles.result
  const out = new Map()
  const put = (trackId, index, role) => {
    if (!out.has(trackId)) out.set(trackId, new Map())
    out.get(trackId).set(index, role)
  }
  for (const t of project.tracks) (t.heights ?? []).forEach((p, index) => { if (p.depId) put(t.id, index, { kind: 'own' }) })
  // A turnout's branch from WA to the ldS: the turnout sets it from its main route (decision 0021).
  const branches = new Set((project.switches ?? []).flatMap(sw => ['B1', 'B2'].map(k => sw.ports?.[k]?.trackId)).filter(Boolean))
  for (const t of project.tracks) {
    if (!branches.has(t.id) || !t.heights?.length) continue
    const spans = turnoutHeldSpans(project.tracks, project.switches, t)
    t.heights.forEach((p, index) => {
      if (!out.get(t.id)?.has(index) && spans.some(([a, b]) => p.station >= a - 0.01 && p.station <= b + 0.01)) put(t.id, index, { kind: 'turnout' })
    })
  }
  for (const t of project.tracks) {
    (t.heights ?? []).forEach((p, index) => {
      if (p.locked) put(t.id, index, { kind: 'locked', was: out.get(t.id)?.get(index) ?? null })
    })
  }
  lastRoles = { tracks: project.tracks, result: out }
  return out
}

let lastMarks = null

/**
 * The points of a project that stand in a turnout, from WA to the ldS
 * (decision 0021): Map(trackId → Map(index → 'main' | 'branch')) — on its main
 * route, where they are the planner's, or on its branch, where the turnout
 * carries them over from the main route. Each one stands on both.
 */
export function turnoutMarks(project) {
  if (!project?.tracks || !project.switches?.length) return new Map()
  if (lastMarks?.tracks === project.tracks && lastMarks.switches === project.switches) return lastMarks.result
  const ported = new Set(project.switches.flatMap(sw => ['A', 'B1', 'B2'].map(k => sw.ports?.[k]?.trackId)).filter(Boolean))
  const within = (spans, s) => spans.some(([a, b]) => s >= a - 0.01 && s <= b + 0.01)
  const out = new Map()
  for (const t of project.tracks) {
    if (!ported.has(t.id) || !t.heights?.length) continue
    const body = switchBodySpans(project.tracks, project.switches, t).map(x => [x.from, x.to])
    if (!body.length) continue
    const held = turnoutHeldSpans(project.tracks, project.switches, t)
    const marks = new Map()
    t.heights.forEach((p, index) => { if (within(body, p.station)) marks.set(index, within(held, p.station) ? 'branch' : 'main') })
    if (marks.size) out.set(t.id, marks)
  }
  lastMarks = { tracks: project.tracks, switches: project.switches, result: out }
  return out
}

/**
 * Which points a point depends on and which depend on it, for the profile:
 * Map(`trackId|index` → { kind, mode, from: [refs], to: [refs] }) — `kind`
 * 'own' where it depends on a point, null where it depends on nothing;
 * `mode` how (DEPENDENCY_MODES).
 */
export function heightLinks(project) {
  if (!project?.tracks) return new Map()
  const out = new Map()
  const at = (r) => {
    const k = keyOf(r)
    if (!out.has(k)) out.set(k, { kind: null, from: [], to: [] })
    return out.get(k)
  }
  for (const n of dependencies(project).values()) {
    const me = at(n.ref)
    me.kind = n.kind
    me.mode = n.mode
    me.from = n.sources
    for (const s of n.sources) at(s).to.push(n.ref)
  }
  return out
}
