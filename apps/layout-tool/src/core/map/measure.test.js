import { describe, it, expect } from 'vitest'
import { pointAtStation } from '@rail-across/core/track'
import { closedArea, pathLength, spacingAt, spacingSummary, trackSpacing } from './measure'

const EPSG = 25832
const straight = (start, bearing, length) => ({ elementType: 'straight', startNode: start, bearing, length, radius: null })
const arc = (start, bearing, length, radius) => ({ elementType: 'curve', startNode: start, bearing, length, radius })
const track = (id, elements) => ({ id, epsg: EPSG, elements })

describe('measuring a path', () => {
  it('adds its pieces and closes its area', () => {
    const square = [[0, 0], [30, 0], [30, 40], [0, 40]]
    expect(pathLength(square)).toEqual({ total: 100, pieces: [30, 40, 30] })
    expect(closedArea(square)).toBe(1200)
    expect(closedArea(square.slice(0, 2))).toBe(0)
    expect(pathLength([[1, 1]])).toEqual({ total: 0, pieces: [] })
  })
})

describe('the spacing of two tracks', () => {
  it('is measured square to the first, signed by the side the second lies on', () => {
    // Northward, the second 4.5 m east (to the right), starting 20 m on and ending 20 m early.
    const a = track('a', [straight([500000, 5700000], 0, 100)])
    const b = track('b', [straight([500004.5, 5700020], 0, 60)])
    const s = trackSpacing(a, b)
    expect(s).toHaveLength(101)
    expect(s[10].offset).toBeNull()
    expect(s[50].offset).toBeCloseTo(4.5, 9)
    expect(s[50].stationB).toBeCloseTo(30, 9)
    expect(s[50].b).toEqual([500004.5, 5700050])
    expect(spacingSummary(s)).toMatchObject({ n: 61 })
    expect(spacingSummary(s).mean).toBeCloseTo(4.5, 9)
    // The other way round: the first lies to the left of the second.
    expect(spacingAt(trackSpacing(b, a), 30).offset).toBeCloseTo(-4.5, 9)
    expect(spacingSummary(trackSpacing(a, track('far', [straight([500200, 5700000], 0, 100)])))).toBeNull()
  })
  it('follows the second track\'s own curve, not the chords it is searched by', () => {
    // A curve of 300 m and one concentric with it 4 m outside or inside.
    const R = 300
    const a = track('a', [arc([500000, 5700000], 90, 200, R)])
    const mid = pointAtStation(a, 100).utm
    const chordMid = [(500000 + pointAtStation(a, 200).utm.easting) / 2, (5700000 + pointAtStation(a, 200).utm.northing) / 2]
    // Which side the centre is on: the arc bulges away from it.
    const rightOfA = (p) => (p[0] - 500000) * Math.cos(Math.PI / 2) - (p[1] - 5700000) * Math.sin(Math.PI / 2)
    const centreRight = rightOfA(chordMid) - rightOfA([mid.easting, mid.northing]) > 0
    // b starts 4 m to the right of a (south, heading east).
    const b = track('b', [arc([500000, 5700000 - 4], 90, 200, centreRight ? R - 4 : R + 4)])
    const s = trackSpacing(a, b).filter(x => x.offset != null)
    expect(s.length).toBeGreaterThan(150)
    for (const x of s) expect(x.offset).toBeCloseTo(4, 6)
  })
})
