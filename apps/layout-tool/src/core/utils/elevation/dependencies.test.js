import { describe, it, expect } from 'vitest'
import {
  addDependentAt, dependOn, heightLinks, heightRoles, releaseDependency, setDependencyMode, withDependentHeights, withoutTurnoutRules,
} from './dependencies'
import { endPointStraightUtm } from '@rail-across/core/src/geometry/elementUtils.js'

const node = (p) => [p.easting, p.northing]
const straight = (from, bearing, length) => ({
  elementType: 'straight', startNode: node(from), endNode: node(endPointStraightUtm(from, bearing, length)), bearing, length, speed: 80,
})
const track = (id, elements, heights) => ({ id, epsg: 5684, trackType: 'line', elements, heights })
const t = (p, id) => p.tracks.find(x => x.id === id).heights
const follow = (p, dst, src, mode) => withDependentHeights(p, dependOn(p, dst, src, { mode }).project)

// A straight track: 2 ‰·10 before the point at 40 m, level after it.
const plain = () => ({
  tracks: [track('x', [straight({ easting: 0, northing: 0, zone: 5684 }, 90, 100)],
    [[0, 100], [20, 100.2], [40, 100.6], [60, 100.6], [80, 101], [100, 101]].map(([station, z]) => ({ station, z })))],
  switches: [],
})
const src = { trackId: 'x', index: 2 }

describe('a point depending on another (decisions 390, 392)', () => {
  it('carries on the gradient before or after the source, as chosen', () => {
    const p = plain()
    const zOf = (dst, mode) => t(follow(p, { trackId: 'x', index: dst }, src, mode), 'x')[dst].z
    expect(zOf(4, 'continueBefore')).toBeCloseTo(101.4, 4)
    expect(zOf(4, 'continueAfter')).toBeCloseTo(100.6, 4)
    expect(zOf(0, 'continueBefore')).toBeCloseTo(99.8, 4)
    expect(zOf(0, 'continueAfter')).toBeCloseTo(100.6, 4)
    // Next to the source the point is not its own neighbour: the line runs on to the point beyond.
    expect(zOf(3, 'continueAfter')).toBeCloseTo(100.8, 4)
    // An older project's 'continue' takes the side away from the point; 'wa' the same height.
    expect(zOf(4, 'continue')).toBeCloseTo(101.4, 4)
    expect(zOf(0, 'continue')).toBeCloseTo(100.6, 4)
    expect(zOf(4, 'wa')).toBe(100.6)
  })

  it('follows its source when the source moves, and changes the way it follows', () => {
    const p = follow(plain(), { trackId: 'x', index: 4 }, src, 'continueBefore')
    const moved = withDependentHeights(p, { ...p, tracks: p.tracks.map(x => ({ ...x, heights: x.heights.map((q, i) => (i === 2 ? { ...q, z: 100.8 } : q)) })) })
    // 30 ‰ from 20 m to 40 m, carried on 40 m: 100.8 + 1.2.
    expect(t(moved, 'x')[4].z).toBeCloseTo(102, 4)
    const after = withDependentHeights(moved, setDependencyMode(moved, { trackId: 'x', index: 4 }, 'continueAfter'))
    // −10 ‰ from 40 m to 60 m, carried on 40 m.
    expect(t(after, 'x')[4]).toMatchObject({ depMode: 'continueAfter', z: 100.4 })
    expect(setDependencyMode(after, { trackId: 'x', index: 4 }, 'wa')).toBe(after)
    expect(setDependencyMode(after, { trackId: 'x', index: 1 }, 'lds')).toBe(after)
  })

  it('refuses a ring and the same point, lets a point go again, and makes up no height', () => {
    const p = follow(plain(), { trackId: 'x', index: 4 }, src, 'continueBefore')
    expect(dependOn(p, src, { trackId: 'x', index: 4 }, {})).toEqual({ project: expect.anything() })
    const chain = follow(p, { trackId: 'x', index: 3 }, { trackId: 'x', index: 4 }, 'wa')
    expect(dependOn(chain, src, { trackId: 'x', index: 3 }, {})).toEqual({ error: 'ring' })
    expect(dependOn(chain, src, src, {})).toEqual({ error: 'same' })
    const freed = releaseDependency(chain, { trackId: 'x', index: 4 })
    expect(t(freed, 'x')[4].depId).toBeUndefined()
    expect(addDependentAt(chain, src, { trackId: 'x', station: 120 })).toEqual({ error: 'no_height' })
  })

  it('says what depends on what, and which points are held', () => {
    const p = follow(plain(), { trackId: 'x', index: 4 }, src, 'continueBefore')
    const links = heightLinks(p)
    expect(links.get('x|4')).toMatchObject({ kind: 'own', mode: 'continueBefore', from: [src] })
    expect(links.get('x|2').to).toEqual([{ trackId: 'x', index: 4 }])
    expect(heightRoles(p).get('x').get(4)).toEqual({ kind: 'own' })
  })

  it('makes a point on a track picked as a place, on the gradient there', () => {
    const r = addDependentAt(plain(), src, { trackId: 'x', station: 50 }, { mode: 'continueBefore' })
    expect(r.ref).toEqual({ trackId: 'x', index: 3 })
    expect(t(r.project, 'x')[3]).toMatchObject({ station: 50, z: 100.6 })
  })
})

describe('what no rule reads any more (decision 0019)', () => {
  it('takes a turnout\'s toeLead and a point\'s free off as a project opens', () => {
    const p = plain()
    const old = {
      ...p,
      tracks: p.tracks.map(x => ({ ...x, heights: x.heights.map((q, i) => (i === 1 ? { ...q, free: true } : q)) })),
      switches: [{ switchId: 's', kind: 'switch', toeLead: 'branch', ports: {} }],
    }
    const clean = withoutTurnoutRules(old)
    expect(t(clean, 'x')[1]).toEqual({ station: 20, z: 100.2 })
    expect(clean.switches[0]).toEqual({ switchId: 's', kind: 'switch', ports: {} })
    expect(withoutTurnoutRules(p)).toBe(p)
  })
})
