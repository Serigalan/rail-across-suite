import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  axisHasHeights, axisOutline, axisRange, buildReferenceAxis, comparedLine, referenceAxisDefect, shiftValues,
} from '@rail-across/core/survey'
import { straightElement, arcFrom, transitionElement } from '@rail-across/core/src/geometry/elementFactory.js'
import { endPointStraightUtm } from '@rail-across/core/src/geometry/elementUtils.js'
import { pointOnElement, gradientAt } from '@rail-across/core/track'
import { buildElements, parseGradient, parseRecords } from '../../../utils/exchange/vermEsnImport'

const EPSG = 25832
const P = (x, y) => ({ easting: 500000 + x, northing: 5700000 + y, zone: EPSG })

// Straight 100 m east, a 60 m transition into R 500 right, 200 m of it.
const chain = () => {
  const s = straightElement(P(0, 0), P(100, 0))
  const t = transitionElement(P(100, 0), 90, 60, null, 500).element
  const end = { easting: t.endNode[0], northing: t.endNode[1], zone: EPSG }
  const a = arcFrom(end, t.endBearing, 200, 500)
  return [s, t, a]
}
// The point at a station of the chain, from the app's own geometry.
const pointAt = (els, s, epsg = EPSG) => {
  let start = 0
  for (const el of els) {
    if (s <= start + el.length + 1e-9) return pointOnElement(el, epsg, s - start).utm
    start += el.length
  }
  return null
}

describe('a reference axis with its design elements (decision 0023)', () => {
  const gradient = [{ station: 1000, z: 100 }, { station: 1150, z: 101.5, rv: 8000 }, { station: 1400, z: 100.5 }]
  const axis = buildReferenceAxis({
    name: 'A', epsg: EPSG, elements: chain(), startStation: 1000,
    gradient, heightEpsg: 7837, tra: 'a.TRA', gra: 'a.GRA', id: 'x', importedAt: '2026-10-07T00:00:00Z',
  })

  it('keeps the elements as they are, without what is drawn of them, and the whole axis', () => {
    expect(axis.elements.map(e => e.elementType)).toEqual(['straight', 'transition', 'arc'])
    expect(axis.elements.every(e => !('geometry' in e) && !('renderCoords' in e))).toBe(true)
    expect(axis.elements[2].radius).toBe(500)
    expect(axisRange(axis)).toEqual({ from: 1000, to: 1360 })
    expect(axis).toMatchObject({ startStation: 1000, heightEpsg: 7837, source: { tra: 'a.TRA', gra: 'a.GRA' } })
    expect(referenceAxisDefect(axis)).toBe(null)
  })

  it('keeps the gradient with its vertical curves on its own stations, cut to its length', () => {
    expect(axisHasHeights(axis)).toBe(true)
    expect(axis.heights[0]).toEqual({ station: 0, z: 100 })
    expect(axis.heights[1]).toEqual({ station: 150, z: 101.5, rv: 8000 })
    expect(axis.heights.at(-1).station).toBe(360)
    expect(axis.heights.at(-1).z).toBeCloseTo(gradientAt(gradient, 1360), 9)
  })

  it('has heights only where the gradient reaches', () => {
    const short = buildReferenceAxis({
      name: 'B', epsg: EPSG, elements: chain(), startStation: 1000,
      gradient: [{ station: 1100, z: 50 }, { station: 1150, z: 51 }], heightEpsg: 7837, tra: 'b.TRA',
    })
    expect(short.heights.map(h => h.station)).toEqual([100, 150])
    const none = buildReferenceAxis({ name: 'C', epsg: EPSG, elements: chain(), startStation: 0, gradient: [{ station: 5000, z: 1 }, { station: 6000, z: 2 }], heightEpsg: 7837 })
    expect(axisHasHeights(none)).toBe(false)
    expect(none.heightEpsg).toBe(null)
  })

  it('draws on its elements, a vertex every metre and its end', () => {
    const line = axisOutline(axis, 1)
    expect(line.length).toBe(361)
    const els = chain()
    for (const i of [0, 99, 130, 250, 360]) {
      const p = pointAt(els, i)
      expect(Math.hypot(line[i][0] - p.easting, line[i][1] - p.northing)).toBeLessThan(1e-6)
    }
  })

  it('gives the shift values of a track along it from its elements and its gradient', () => {
    // The same chain 0.2 m to the left (north) of the axis, 0.3 m higher.
    const shifted = chain().map(el => ({ ...el, startNode: [el.startNode[0], el.startNode[1] + 0.2], endNode: [el.endNode[0], el.endNode[1] + 0.2] }))
    const heights = [{ station: 0, z: 100.3 }, { station: 150, z: 101.8, rv: 8000 }, { station: 360, z: 101.3 - 0.0008 * 0 }]
    const rows = shiftValues(axis, comparedLine(shifted.slice(0, 1), EPSG, { heights }), { every: 10 })
    expect(rows.length).toBeGreaterThan(5)
    for (const r of rows.filter(r => r.station < 1090)) {
      expect(Math.abs(r.dq)).toBeCloseTo(0.2, 3)
      expect(r.zRef).toBeCloseTo(gradientAt(gradient, r.station), 6)
    }
  })

  it('is small however long it is: 20 km with heights under 20 KB of JSON', () => {
    const far = endPointStraightUtm(P(0, 0), 80, 20000)
    const long = buildReferenceAxis({
      name: 'D', epsg: EPSG, elements: [straightElement(P(0, 0), far)], startStation: 0,
      gradient: [{ station: 0, z: 100 }, { station: 20000, z: 121 }], heightEpsg: 7837, tra: 'd',
    })
    expect(axisRange(long).to).toBeCloseTo(20000, 6)
    expect(JSON.stringify(long).length).toBeLessThan(20 * 1024)
  })

  it('names what is wrong with a broken one', () => {
    expect(referenceAxisDefect({ ...axis, id: undefined })).toBe('id')
    expect(referenceAxisDefect({ ...axis, elements: [] })).toBe('elements')
    expect(referenceAxisDefect({ ...axis, heights: [{ station: 0, z: 1 }] })).toBe('heights')
    expect(() => buildReferenceAxis({ name: 'E', epsg: EPSG, elements: [], tra: 'e' })).toThrow()
  })
})

// The Verm.ESN files of line 5550 (left track, ~4 km), kept outside the repository.
const DATA = join(homedir(), '.claude/projects/-root-open-layout-tool/memory/testdata')
const TRA = join(DATA, '5550L000_EA0_VR.TRA'), GRA = join(DATA, '5550L000_EA0_V00_VR.GRA')
const buffer = (path) => { const b = readFileSync(path); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) }

describe.skipIf(!existsSync(TRA) || !existsSync(GRA))('a real Verm.ESN axis', () => {
  it('reads all of it with its elements and its gradient, on the elements the track import builds', () => {
    const { elements, startStation } = buildElements(parseRecords(buffer(TRA)), 5684)
    const gradient = parseGradient(buffer(GRA))
    const axis = buildReferenceAxis({ name: '5550L', epsg: 5684, elements, startStation, gradient, heightEpsg: 7837, tra: '5550L' })
    expect(axis.elements).toHaveLength(elements.filter(e => e.length > 0).length)
    const total = elements.reduce((s, e) => s + e.length, 0)
    expect(axisRange(axis).to - axisRange(axis).from).toBeCloseTo(total, 6)
    expect(axisHasHeights(axis)).toBe(true)
    expect(referenceAxisDefect(axis)).toBe(null)
    // Station 1000 m along the track drawn where the elements put it.
    const line = axisOutline(axis, 1)
    const p = pointAt(elements, 1000, 5684)
    expect(Math.hypot(line[1000][0] - p.easting, line[1000][1] - p.northing)).toBeLessThan(0.001)
  })
})
