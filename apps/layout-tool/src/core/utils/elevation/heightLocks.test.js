import { describe, it, expect } from 'vitest'
import { heightRoles, withDependentHeights } from './dependencies'
import { lockBreach } from './heightLocks'
import { endPointCurvedUtm, endPointStraightUtm } from '@rail-across/core/src/geometry/elementUtils.js'

// Entscheidung 382 — on a turnout: approach `a` (100 m, ending at WA), main
// `m` (60 m), branch `b` on R 500.
const R = 500
const node = (p) => [p.easting, p.northing]
const straight = (from, bearing, length, extra = {}) => ({
  elementType: 'straight', startNode: node(from), endNode: node(endPointStraightUtm(from, bearing, length)), bearing, length, speed: 80, ...extra,
})
const arc = (from, bearing, length, r, extra = {}) => ({
  elementType: 'arc', startNode: node(from), endNode: node(endPointCurvedUtm(from, bearing, length, r)),
  bearing, endBearing: bearing - Math.sign(-r) * (length / R) * 180 / Math.PI, radius: r, length, speed: 80, ...extra,
})
const endOf = (el) => ({ easting: el.endNode[0], northing: el.endNode[1], zone: 5684 })

function single() {
  const at = { easting: 1000, northing: 1000, zone: 5684 }
  const m1 = straight(at, 90, 30, { switchId: 's1', switchRoute: 'main' })
  const b1 = arc(at, 90, 30, -R, { switchId: 's1', switchRoute: 'branch' })
  const project = {
    tracks: [
      { id: 'a', epsg: 5684, elements: [straight(endPointStraightUtm(at, 270, 100), 90, 100)],
        heights: [{ station: 0, z: 100 }, { station: 50, z: 100.5 }, { station: 100, z: 101.7 }] },
      { id: 'm', epsg: 5684, elements: [m1, straight(endOf(m1), 90, 30)], heights: [{ station: 0, z: 101.7 }, { station: 60, z: 102 }] },
      { id: 'b', epsg: 5684, elements: [b1, arc(endOf(b1), b1.endBearing, 30, -R)], heights: [{ station: 0, z: 101.7 }, { station: 60, z: 101.9 }] },
    ],
    switches: [{ switchId: 's1', kind: 'switch', label: 'TEST', ports: {
      A: { trackId: 'a', endpoint: 'END' }, B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'm', endpoint: 'BEGIN' },
    } }],
  }
  return withDependentHeights({ tracks: [] }, project)
}

/** The project with the heights of track `id` made by `fn`. */
const withHeights = (p, id, fn) => ({ ...p, tracks: p.tracks.map(t => (t.id === id ? { ...t, heights: fn(t.heights) } : t)) })
const lockAt = (p, id, i) => withHeights(p, id, h => h.map((q, k) => (k === i ? { ...q, locked: true } : q)))
/** A write as the store does it: the points depending on others worked out, then the check. */
const write = (before, next, extra = {}) => lockBreach(before, withDependentHeights(before, next), extra)

describe('a locked point (Entscheidung 382)', () => {
  it('may be locked, and then keeps its height', () => {
    const p = single()
    const locked = lockAt(p, 'a', 0)
    expect(write(p, locked)).toBeNull()
    const moved = withHeights(locked, 'a', h => h.map((q, k) => (k === 0 ? { ...q, z: 99 } : q)))
    expect(write(locked, moved)).toMatchObject({ kind: 'point', trackId: 'a', station: 0 })
  })

  it('goes only where the write may take locks away', () => {
    const locked = lockAt(single(), 'a', 0)
    const gone = withHeights(locked, 'a', h => h.slice(1))
    expect(write(locked, gone)).not.toBeNull()
    expect(write(locked, gone, { unlock: true })).toBeNull()
    const unlocked = withHeights(locked, 'a', h => h.map(({ locked: _l, ...q }) => q))
    expect(write(locked, unlocked)).not.toBeNull()
    expect(write(locked, unlocked, { unlock: true })).toBeNull()
  })

  it('goes with its track, and lives on where the track was split', () => {
    const locked = lockAt(single(), 'a', 0)
    expect(write(locked, { ...locked, tracks: locked.tracks.filter(t => t.id !== 'a') })).toBeNull()
  })
})

describe('a locked point at a turnout (decision 0019)', () => {
  it('is shown as locked; a turnout gives no point a role of its own', () => {
    const roles = heightRoles(lockAt(single(), 'a', 2))
    expect(roles.get('a').get(2)).toEqual({ kind: 'locked', was: null })
    expect(roles.get('m')).toBeUndefined()
  })

  it('refuses a height written to the toe it holds', () => {
    const p = lockAt(single(), 'a', 2)
    const raised = withHeights(p, 'a', h => h.map((q, k) => (k === 2 ? { ...q, z: q.z + 0.2 } : q)))
    expect(write(p, raised)).toMatchObject({ kind: 'point', trackId: 'a' })
  })
})
