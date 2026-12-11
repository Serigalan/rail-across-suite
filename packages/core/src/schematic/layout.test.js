import { describe, it, expect } from 'vitest'
import { schematicLayout, schematicNetwork, unrolled } from './layout.js'

import { tracks, switches, platforms, straight } from '../../test/schematicFixture.js'

describe('schematic network', () => {
  it('joins the tracks through the turnouts into strands', () => {
    const { strands } = schematicNetwork(tracks, switches)
    const names = strands.map(st => st.parts.map(p => p.track.id).join('+')).sort()
    expect(names).toEqual(['1a+1b', '2a+2b+2c', 'S', 'X'])
  })
})

describe('schematic layout', () => {
  const layout = schematicLayout({ tracks, switches, platforms })
  const strand = (id) => layout.strands.find(st => st.parts.some(p => p.track.id === id))

  it('lays the longest strand on lane 0 and the others outwards by side', () => {
    expect(layout.ref).toBe(strand('1a'))
    expect(strand('1a').lane).toBe(0)
    expect(strand('2a').lane).toBe(1)
    expect(strand('S').lane).toBe(2)
  })

  it('draws the crossover as a connection, not a lane', () => {
    expect(strand('X').connector).toBe(true)
    expect(strand('X').lane).toBeUndefined()
  })

  it('puts a switch where it is along the line', () => {
    const w1 = layout.nodes.find(n => n.sw.name === 'W1')
    expect(w1.x).toBeCloseTo(400, 0)
    expect(w1.lane).toBe(0)
  })

  it('places a platform on the side it stands on', () => {
    const [pf] = layout.platforms
    expect(pf.x0).toBeCloseTo(800, 0)
    expect(pf.x1).toBeCloseTo(1000, 0)
    expect(pf.up).toBe(false)
  })

  it('falls back to the chainage along the reference without a kilometrage line', () => {
    expect(layout.kmTable[0].km).toBeCloseTo(layout.kmTable[0].x)
  })

  it('leaves out what lies beyond the corridor', () => {
    const far = [...tracks, straight('F', 0, 900, 90, 1500)]
    const narrow = schematicLayout({ tracks: far, switches, corridor: 100 })
    const f = narrow.strands.find(st => st.parts[0].track.id === 'F')
    expect(f.outside).toBe(true)
    expect(f.lane).toBeUndefined()
  })

  it('lets two tracks that only meet at a switch share a lane', () => {
    // A branch off the main line leads to a switch whose through track runs on
    // and whose siding runs back beside the branch: the track beyond keeps the
    // branch's lane, the siding beside the branch takes the next.
    const sw = (name, a, b1, b2) => ({ switchId: name, kind: 'switch', formVersion: 1, name, ports: { A: { trackId: a[0], endpoint: a[1] }, B1: { trackId: b1[0], endpoint: b1[1] }, B2: { trackId: b2[0], endpoint: b2[1] } } })
    const at = (dx, dy) => [Math.atan2(dx, dy) * 180 / Math.PI, Math.hypot(dx, dy)]
    const net = [
      straight('M1', 0, 0, 90, 400), straight('M2', 400, 0, 90, 1600),
      straight('C', 400, 0, ...at(60, -4.5)),
      straight('K', 420, -6, ...at(40, 1.5)),
      straight('T', 460, -4.5, ...at(940, -3.5)),
    ]
    const sws = [sw('A', ['M1', 'END'], ['C', 'BEGIN'], ['M2', 'BEGIN']), sw('B', ['T', 'BEGIN'], ['K', 'END'], ['C', 'END'])]
    const l = schematicLayout({ tracks: net, switches: sws })
    const lane = (id) => l.sectionOfTrack.get(id).lane
    expect(lane('C')).toBe(-1)
    expect(lane('K')).toBe(-2)
    expect(lane('T')).toBe(-1)
  })

  it('runs a track on along its own length where it turns away from the reference', () => {
    // Along the reference for 200 m, then turning off it: the projection gains less and less, at last none.
    const a = [0, 100, 200, 300, 400, 500].map((s, i) => ({ s, x: 1000 + [0, 100, 200, 260, 280, 270][i], off: -[0, 0, 5, 60, 150, 240][i] }))
    const u = unrolled(a)
    expect(u.map(q => q.x)).toEqual([1000, 1100, 1200, 1300, 1400, 1500])
    expect(u.map(q => q.off)).toEqual(a.map(q => q.off))
    // A track running against x, and one that keeps along the reference, as they are.
    const back = a.map(q => ({ ...q, x: 2000 - q.x }))
    expect(unrolled(back).map(q => q.x)).toEqual([1000, 900, 800, 700, 600, 500])
    const straight = a.slice(0, 3)
    expect(unrolled(straight)).toEqual(straight)
  })

  it('keeps the objects of a line leaving the strip apart, in their order', () => {
    const away = [...tracks, straight('B', 2000, 0, 135, 600)]
    // B leaves the end of track 1 at 45°: projected, a metre of it would gain only 0.7 m.
    const l = schematicLayout({ tracks: away, switches, corridor: 1000 })
    const xs = [100, 300, 500].map(s => l.stationX('B', s))
    expect(xs[1] - xs[0]).toBeCloseTo(200, 0)
    expect(xs[2] - xs[1]).toBeCloseTo(200, 0)
  })
})
