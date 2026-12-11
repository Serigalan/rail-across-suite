import { describe, expect, it } from 'vitest'
import { nativeReady } from '../native/index.js'
import { decodeScene, modelScene, writeIfc } from './index.js'

// The model through the core's module (crates/model3d holds the geometry
// itself): a straight track with a gradient, a signal beside it.
const track = {
  id: 't1', name: '1', epsg: 25832,
  elements: [{ elementType: 'straight', length: 100, bearing: 90, startNode: [500000, 5700000], endNode: [500100, 5700000] }],
  heights: [{ station: 0, z: 100 }, { station: 100, z: 101 }],
}
const record = { id: 'p', title: 'Probe', tracks: [track], switches: [] }
const signal = { id: 's1', name: 'A', kind: 'real', at: { anchor: 'station', trackId: 't1', station: 50, side: 'right', offset: 3 } }

describe.skipIf(!nativeReady())('model3d', () => {
  it('gives the map its meshes, the domain being edited shown', () => {
    const scene = decodeScene(modelScene(record, { domains: { signalling: { collections: { signals: [signal] } } } }))
    expect(scene.origin.lng).toBeCloseTo(9, 0)
    expect(scene.counts).toMatchObject({ rail: 2, ballast: 1, signal: 1, sleepers: 167 })
    const sleepers = scene.objects.find(o => o.kind === 'sleepers')
    expect(sleepers.instances.length).toBe(167 * 13)
    const rail = scene.objects.find(o => o.kind === 'rail')
    expect(rail.positions.length % 3).toBe(0)
    expect(Math.max(...rail.indices)).toBeLessThan(rail.positions.length / 3)
    // The rail's top at the gradient: 100 m to 101 m.
    const zs = rail.positions.filter((_, i) => i % 3 === 2)
    expect(Math.max(...zs)).toBeCloseTo(101, 1)
  })

  it('writes the IFC file', () => {
    const out = writeIfc(record, { now: '2026-11-26T12:00:00', fileName: 'probe.ifc' })
    expect(out.text.startsWith('ISO-10303-21;')).toBe(true)
    expect(out.counts).toMatchObject({ IfcAlignment: 1, IfcRail: 2, IfcCourse: 1, IfcTrackElement: 1 })
  })
})
