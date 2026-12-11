import { describe, expect, it } from 'vitest'
import { loadNativeFile } from '../native/node.js'
import { earthwork, formation, laneLines, roadDefect, roadOf, terrainRequest } from './index.js'

loadNativeFile()

const road = roadOf({
  id: 'r1', epsg: 25832,
  elements: [{ elementType: 'straight', startNode: [600000, 5600000], endNode: [600100, 5600000], bearing: 90, length: 100, speed: 80 }],
  heights: [{ station: 0, z: 102 }, { station: 100, z: 102 }],
})

describe('road', () => {
  it('a new road has a lane either side, edges and slopes 1:1.5', () => {
    expect(road.lanes).toEqual([{ side: 'right', width: 3.5 }, { side: 'left', width: 3.5 }])
    expect(road.slope).toEqual({ fill: 1.5, cut: 1.5 })
    expect(formation(road, 'left')).toBe(5)
    expect(laneLines(road).map(l => l.offset)).toEqual([-3.5, -5, 3.5, 5])
    expect(roadDefect(road)).toBeNull()
  })

  it('an embankment 2 m high on level ground, 100 m long', () => {
    const opts = { every: 20, reach: 10, step: 1 }
    const req = terrainRequest(road, opts)
    expect(req.sections).toHaveLength(6)
    const terrain = req.sections.map(s => s.points.map(() => 100))
    const w = earthwork(road, terrain, opts)
    expect(w.fill).toBeCloseTo(2600, 6)
    expect(w.cut).toBe(0)
    expect(w.sections[0].left.kind).toBe('fill')
    expect(w.sections[0].right.offset).toBeCloseTo(8, 9)
  })

  it('no ground is a missing section, not a wrong volume', () => {
    const opts = { every: 50, reach: 5 }
    const req = terrainRequest(road, opts)
    const terrain = req.sections.map((s, i) => s.points.map(() => (i === 1 ? null : 100)))
    const w = earthwork(road, terrain, opts)
    expect(w.missing).toEqual([{ station: 50, reason: 'ground' }])
    expect(w.fill).toBe(0)
  })
})
