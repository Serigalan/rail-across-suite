import { describe, it, expect } from 'vitest'
import { crossoverGroup, crossoverTracks, ldsStretch, planeFrom, turnoutArea, turnoutGradientUpdates } from '@rail-across/core/switch'
import { endPointCurvedUtm, endPointStraightUtm } from '@rail-across/core/src/geometry/elementUtils.js'
import { checkVertical } from './gradientCheck'
import { heightRoles, turnoutMarks } from './dependencies'

// A crossover between two tracks 4.5 m apart: W1 on track 1 (n = 1000) at e = 1000, its branch on R 500 to the
// left, a straight, W2's branch back onto track 2 (n = 1004.5), W2's toe facing W1's. Both 500 – 1:12, 30 m bodies.
const at = (e, n) => ({ easting: e, northing: n, zone: 5684 })
const node = (p) => [p.easting, p.northing]
const straight = (from, bearing, length, extra = {}) => ({
  elementType: 'straight', startNode: node(from), endNode: node(endPointStraightUtm(from, bearing, length)), bearing, length, speed: 80, ...extra,
})
const arc = (from, bearing, length, radius, extra = {}) => {
  const to = endPointCurvedUtm(from, bearing, length, radius)
  return { elementType: 'arc', startNode: node(from), endNode: node(to), bearing, endBearing: bearing + (length / radius) * 180 / Math.PI, radius, length, speed: 80, ...extra }
}
const turned = (30 / 500) * 180 / Math.PI

function crossover({ z1 = 100, z2 = 100, between = 45 } = {}) {
  const w1 = at(1000, 1000)
  const a1 = arc(w1, 90, 30, -500, { switchId: 'w1', switchRoute: 'branch' })
  const s = between > 0 ? straight(at(...a1.endNode), 90 - turned, between) : null
  const a2 = arc(at(...(s ?? a1).endNode), 90 - turned, 30, 500, { switchId: 'w2', switchRoute: 'branch' })
  const w2 = at(...a2.endNode)
  const flat = (len, z) => [{ station: 0, z }, { station: len, z }]
  const tracks = [
    { id: 'a1', name: 'A1', epsg: 5684, elements: [straight(at(800, 1000), 90, 200)], heights: flat(200, z1) },
    { id: 'l1', name: 'L1', epsg: 5684, elements: [straight(w1, 90, 30, { switchId: 'w1', switchRoute: 'main' }), straight(endPointStraightUtm(w1, 90, 30), 90, 270)], heights: flat(300, z1) },
    { id: 'c', name: 'C', epsg: 5684, elements: [a1, ...(s ? [s] : []), a2] },
    { id: 'a2', name: 'A2', epsg: 5684, elements: [straight(at(w2.easting + 200, w2.northing), 270, 200)], heights: flat(200, z2) },
    { id: 'l2', name: 'L2', epsg: 5684, elements: [straight(w2, 270, 30, { switchId: 'w2', switchRoute: 'main' }), straight(endPointStraightUtm(w2, 270, 30), 270, 270)], heights: flat(300, z2) },
  ]
  const switches = [
    { switchId: 'w1', name: 'W1', kind: 'switch', label: '500 – 1:12', ports: { A: { trackId: 'a1', endpoint: 'END' }, B1: { trackId: 'c', endpoint: 'BEGIN' }, B2: { trackId: 'l1', endpoint: 'BEGIN' } } },
    { switchId: 'w2', name: 'W2', kind: 'switch', label: '500 – 1:12', ports: { A: { trackId: 'a2', endpoint: 'END' }, B1: { trackId: 'c', endpoint: 'END' }, B2: { trackId: 'l2', endpoint: 'BEGIN' } } },
  ]
  return { tracks, switches }
}
const withHeights = (p, up) => ({ ...p, tracks: p.tracks.map(t => (up.has?.(t.id) ? { ...t, heights: up.get(t.id) } : up[t.id] ? { ...t, heights: up[t.id] } : t)) })
const zAt = (hs, s) => {
  const i = hs.findIndex(q => q.station >= s)
  if (i <= 0) return hs[Math.max(0, i)].z
  const [a, b] = [hs[i - 1], hs[i]]
  return a.z + (b.z - a.z) * (s - a.station) / (b.station - a.station)
}

// Each turnoutArea works all its variants out (switch turnoutAreaVariants): seconds, not milliseconds.
describe('the turnouts of a crossover in the vertical alignment (decision 0021)', { timeout: 90000 }, () => {
  it('names its five tracks by the connection', () => {
    const { tracks, switches } = crossover()
    expect(crossoverTracks(tracks, switches, 'c')).toEqual({ connection: 'c', switches: ['w1', 'w2'], tracks: ['c', 'a1', 'l1', 'a2', 'l2'] })
    expect(crossoverTracks(tracks, switches, 'l1').error).toBe('not_crossover')
  })

  it('gives the connection its gradient from both main routes, and says how steep it is between the two ldS', () => {
    const p0 = crossover({ z2: 100.5 })
    const p = withHeights(p0, turnoutGradientUpdates(p0.tracks, p0.switches))
    const c = p.tracks.find(t => t.id === 'c').heights
    expect(c.map(q => q.z)).toEqual([100, 100, 100.5, 100.5])
    const steep = ldsStretch(p.tracks, p.switches, p.tracks.find(t => t.id === 'c'))
    // Half a metre over some 32 m between the two ldS.
    expect(steep.grade).toBeGreaterThan(14)
    expect(steep.changeAtFrom).toBeCloseTo(steep.grade, 1)
  })

  const ask = (extra = {}) => ({
    connection: 'c', bounds: { a1: 20, l1: 280, a2: 20, l2: 280 }, maxPoints: 8, maxChange: 0.02, defaultLift: 0.05, planeBack: 11, defaultRadius: 5000, ...extra,
  })

  it('works the heights between the boundaries out anew: the turnouts in one plane, the approaches joined to it', () => {
    const p0 = crossover({ z2: 100.05 })
    const p = withHeights(p0, turnoutGradientUpdates(p0.tracks, p0.switches))
    const r = turnoutArea(p.tracks, p.switches, ask())
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    const h = r.heights
    // The toe one height on all three tracks of each turnout.
    expect(h.a1.at(-1).z).toBe(h.l1[0].z)
    expect(h.c[0].z).toBe(h.l1[0].z)
    expect(h.a2.at(-1).z).toBe(h.l2[0].z)
    expect(h.c.at(-1).z).toBe(h.l2[0].z)
    // Before the boundary as it was, the boundary on the gradient as it was.
    expect(h.a1[0]).toEqual({ station: 0, z: 100 })
    expect(h.a1[1]).toEqual({ station: 20, z: 100 })
    expect(zAt(h.l2, 290)).toBeCloseTo(100.05, 6)
    // The main route straight from WA to the ldS, each turnout within its lift.
    expect(h.l1.filter(q => q.station > 0 && q.station < 30)).toEqual([])
    for (const w of r.report.turnouts) expect(Math.abs(w.maxLift)).toBeLessThanOrEqual(0.05 + 1e-6)
    // One plane: the connection runs through both ldS without a change.
    expect(r.report.connections[0].mode).toBe('plane')
    const g = (hs, k) => (hs[k + 1].z - hs[k].z) / (hs[k + 1].station - hs[k].station)
    for (let k = 1; k < h.c.length - 1; k++) expect(Math.abs(g(h.c, k) - g(h.c, k - 1))).toBeLessThan(2e-5)
    // No new point nor its curve in a turnout (HP.AR.06).
    const q0 = withHeights(p, h)
    for (const id of ['a1', 'l1', 'a2', 'l2']) {
      const track = q0.tracks.find(t => t.id === id)
      const found = checkVertical(track, { tracks: q0.tracks, switches: q0.switches })
      const ids = [...found.curves, ...found.stretches].flatMap(c => (c.results ?? []).filter(x => x.severity !== 'ok').map(x => x.id))
      expect(ids, id).not.toContain('HP.AR.06')
    }
    // Written, the turnouts put the connection where the solver had it.
    const held = turnoutGradientUpdates(q0.tracks, q0.switches)
    const again = held.get('c') ?? h.c
    for (const x of h.c) expect(zAt(again, x.station)).toBeCloseTo(x.z, 3)
  })

  it('takes the points between boundary and turnout away', () => {
    const p0 = crossover({ z2: 100.05 })
    const l1 = [{ station: 0, z: 100 }, { station: 150, z: 100.2, rv: 4000 }, { station: 300, z: 100 }]
    const p = withHeights(p0, { l1, ...Object.fromEntries(turnoutGradientUpdates(p0.tracks, p0.switches)) })
    const r = turnoutArea(p.tracks, p.switches, ask({ bounds: { a1: 20, l1: 290, a2: 20, l2: 280 } }))
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    expect(r.heights.l1.some(q => q.station === 150)).toBe(false)
    expect(r.heights.l1.at(-1)).toEqual({ station: 300, z: 100 })
  })

  it('puts both turnouts in one plane where their ldS overlap', () => {
    const p0 = crossover({ z2: 100.02, between: 0 })
    const p = withHeights(p0, turnoutGradientUpdates(p0.tracks, p0.switches))
    const r = turnoutArea(p.tracks, p.switches, ask())
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    expect(r.report.connections[0].apart).toBeLessThan(5)
    expect(r.report.connections[0].mode).toBe('plane')
    expect(Math.abs(r.report.connections[0].change)).toBeLessThan(1e-6)
  })

  // A second crossover, the first mirrored about e = 1150: its turnout on track 1 faces west at e = 1300, its main
  // route the first's — l1 is shared, worked out from turnout to turnout.
  const twin = ({ z2 = 100.05 } = {}) => {
    const p = crossover({ z2 })
    const m = ([e, n]) => [2300 - e, n]
    const mirror = (el, sw) => ({
      ...el, startNode: m(el.startNode), endNode: m(el.endNode), bearing: (360 - el.bearing) % 360,
      ...(el.endBearing != null ? { endBearing: (360 - el.endBearing) % 360 } : {}),
      ...(el.radius ? { radius: -el.radius } : {}), ...(el.switchId ? { switchId: sw[el.switchId] } : {}),
    })
    const sw = { w1: 'w1m', w2: 'w2m' }
    const copies = p.tracks.filter(t => t.id !== 'l1').map(t => ({ ...t, id: `${t.id}m`, name: `${t.name}m`, elements: t.elements.map(el => mirror(el, sw)) }))
    // l1 carries W1's main route at its begin and W1m's at its end.
    const l1 = p.tracks.find(t => t.id === 'l1')
    const l1Both = {
      ...l1,
      elements: [
        l1.elements[0],
        { ...l1.elements[1], length: 240, endNode: [1270, 1000] },
        { ...l1.elements[0], startNode: [1270, 1000], endNode: [1300, 1000], switchId: 'w1m' },
      ],
    }
    const tracks = [...p.tracks.filter(t => t.id !== 'l1'), l1Both, ...copies.filter(t => t.id !== 'l1m')]
    const port = (id, endpoint) => ({ trackId: id, endpoint })
    const switches = [
      ...p.switches,
      { switchId: 'w1m', name: 'W1m', kind: 'switch', label: '500 – 1:12', ports: { A: port('a1m', 'END'), B1: port('cm', 'BEGIN'), B2: port('l1', 'END') } },
      { switchId: 'w2m', name: 'W2m', kind: 'switch', label: '500 – 1:12', ports: { A: port('a2m', 'END'), B1: port('cm', 'END'), B2: port('l2m', 'BEGIN') } },
    ]
    return withHeights({ tracks, switches }, turnoutGradientUpdates(tracks, switches))
  }

  it('works each crossover by itself: a boundary on the shared track too, no further than before the other turnout', () => {
    const p = twin()
    const g = crossoverGroup(p.tracks, p.switches, 'c')
    expect(g.connections).toEqual(['c'])
    expect(g.shared).toEqual([])
    expect(g.tracks.map(x => x.trackId).sort()).toEqual(['a1', 'a2', 'l1', 'l2'])
    // W1m's main route takes l1's last 30 m and its ldS lies beyond them: the boundary stops before it.
    const l1 = g.tracks.find(x => x.trackId === 'l1')
    expect(l1.farthest).toBeGreaterThan(200)
    expect(l1.farthest).toBeLessThan(270)
    expect(g.tracks.find(x => x.trackId === 'l2').farthest).toBeCloseTo(300, 6)
    const far = turnoutArea(p.tracks, p.switches, ask({ bounds: { a1: 20, a2: 20, l1: l1.farthest + 1, l2: 280 } }))
    expect(far.error).toBe('boundary_far')
    expect(far.detail.most).toBeCloseTo(l1.farthest, 6)
    const r = turnoutArea(p.tracks, p.switches, ask({ bounds: { a1: 20, a2: 20, l1: 200, l2: 280 } }))
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    expect(r.report.turnouts.map(w => w.switchId)).toEqual(['w1', 'w2'])
    // W1m and its connection as they were: l1 beyond the boundary untouched, cm not written.
    expect(r.heights.cm).toBeUndefined()
    const before = p.tracks.find(t => t.id === 'l1').heights
    for (const q of before.filter(x => x.station >= 200)) expect(r.heights.l1).toContainEqual(q)
  })

  it('works crossovers that share a track out together where asked, the shared one from turnout to turnout', () => {
    const p = twin()
    const g = crossoverGroup(p.tracks, p.switches, 'c', { together: true })
    expect(g.connections).toEqual(['c', 'cm'])
    expect(g.shared).toEqual(['l1'])
    expect(g.tracks.map(x => x.trackId).sort()).toEqual(['a1', 'a1m', 'a2', 'a2m', 'l2', 'l2m'])
    const bounds = { a1: 20, a2: 20, l2: 280, a1m: 20, a2m: 20, l2m: 280 }
    const r = turnoutArea(p.tracks, p.switches, ask({ bounds, together: true }))
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    expect(r.report.connections.map(c => c.trackId)).toEqual(['c', 'cm'])
    expect(r.report.turnouts).toHaveLength(4)
    expect(r.report.tracks.find(x => x.trackId === 'l1').shared).toBe(true)
    // l1 from W1's WA to W1m's: both ends at the heights the connections start from, nothing of before between.
    const l1 = r.heights.l1
    expect(l1[0].z).toBe(r.heights.c[0].z)
    expect(l1.at(-1).z).toBe(r.heights.cm[0].z)
    expect(l1.at(-1).station).toBeCloseTo(300, 6)
  })

  it('says what the variant that came nearest needed, where none keeps the lifts — and that is enough', () => {
    const p0 = crossover({ z2: 100.3, between: 0 })
    const p = withHeights(p0, turnoutGradientUpdates(p0.tracks, p0.switches))
    const r = turnoutArea(p.tracks, p.switches, ask({ defaultLift: 0.02 }))
    expect(r.error).toBe('lifts')
    expect(r.kept).toBe(0)
    const need = Math.max(...r.detail.need.flat())
    expect(turnoutArea(p.tracks, p.switches, ask({ defaultLift: need + 0.001 })).error).toBeUndefined()
  })

  it('says how far the turnouts would have to give where they may not enough', () => {
    const p0 = crossover({ z2: 100.5, between: 0 })
    const p = withHeights(p0, turnoutGradientUpdates(p0.tracks, p0.switches))
    const r = turnoutArea(p.tracks, p.switches, ask({ defaultLift: 0.02 }))
    expect(r.error).toBe('lifts')
    expect(r.detail.need).toHaveLength(2)
    expect(Math.max(...r.detail.need.flat())).toBeGreaterThan(0.02)
  })

  it('changes the gradient in a turnout where allowed and no plane keeps the lift, on its main route and the connection', () => {
    // L1 falls 15 cm in its first 20 m behind WA, then lies level; A1 lies level at WA's height.
    const p0 = crossover()
    const p1 = withHeights(p0, {
      a1: [{ station: 0, z: 100.15 }, { station: 200, z: 100.15 }],
      l1: [{ station: 0, z: 100.15 }, { station: 20, z: 100, rv: 2000 }, { station: 300, z: 100 }],
    })
    const p = withHeights(p1, turnoutGradientUpdates(p1.tracks, p1.switches))
    const radius = { a1: 2000, l1: 2000, c: 2000 }
    expect(turnoutArea(p.tracks, p.switches, ask({ defaultLift: 0.02, radius })).error).toBe('lifts')
    const r = turnoutArea(p.tracks, p.switches, ask({ defaultLift: 0.02, radius, bend: true }))
    expect(r.error, JSON.stringify(r.detail)).toBeUndefined()
    const w1 = r.report.turnouts.find(w => w.switchId === 'w1')
    expect(w1.maxLift).toBeLessThanOrEqual(0.02 + 1e-6)
    expect(w1.bends).toHaveLength(1)
    const { at } = w1.bends[0]
    const onMain = r.heights.l1.find(q => Math.abs(q.station - at) < 1e-3)
    const onBranch = r.heights.c.find(q => Math.abs(q.station - at) < 0.5)
    expect(onMain.rv).toBeGreaterThan(0)
    expect(onBranch.rv).toBe(onMain.rv)
    expect(onBranch.z).toBeCloseTo(onMain.z, 3)
  })
})

describe('a gradient change within a turnout stands on both its routes', () => {
  // A point on W1's main route between WA and the ldS, a vertical curve on it.
  const withChange = ({ cant = 0 } = {}) => {
    const p0 = crossover()
    const tracks = p0.tracks.map(t => {
      if (t.id !== 'l1') return t
      const elements = t.elements.map((el, i) => (i === 0 && cant ? { ...el, cant } : el))
      return { ...t, elements, heights: [{ station: 0, z: 100 }, { station: 15, z: 100.1, rv: 5000 }, { station: 300, z: 100.1 }] }
    })
    const p = { ...p0, tracks }
    return withHeights(p, turnoutGradientUpdates(p.tracks, p.switches))
  }
  const inner = (p) => p.tracks.find(t => t.id === 'c').heights.filter(q => q.station > 0.5 && q.station < 30)

  it('without cant: the branch has the point too, at the same height and with the same curve', () => {
    const p = withChange()
    const [m] = inner(p)
    expect(m).toBeDefined()
    expect(m.z).toBeCloseTo(100.1, 4)
    expect(m.rv).toBe(5000)
    // Where the main route's normal through its point meets the branch: a little beyond 15 m along the arc.
    expect(m.station).toBeGreaterThan(15)
    expect(m.station).toBeLessThan(15.05)
  })

  it('with cant: lifted by the cant over the distance between the two tracks there', () => {
    const p = withChange({ cant: 60 })
    const [m] = inner(p)
    const l1 = p.tracks.find(t => t.id === 'l1'), c = p.tracks.find(t => t.id === 'c')
    expect(m.z).toBeCloseTo(planeFrom(l1, 15, 100.1, c, m.station), 4)
    // Some 0.22 m apart 15 m behind WA on a 1:12 turnout: 60/1500 of that.
    expect(m.z - 100.1).toBeGreaterThan(0.008)
    expect(m.z - 100.1).toBeLessThan(0.01)
    expect(m.rv).toBe(5000)
  })

  it('marks the point as one in the turnout on both routes, shown only on the branch', () => {
    const p = withChange()
    const c = p.tracks.find(t => t.id === 'c')
    const k = c.heights.findIndex(q => q.station > 15 && q.station < 15.05)
    const marks = turnoutMarks(p)
    expect(marks.get('l1').get(1)).toBe('main')
    expect(marks.get('c').get(k)).toBe('branch')
    // Beyond the ldS no longer the turnout's.
    expect(marks.get('l1').has(2)).toBe(false)
    expect(heightRoles(p).get('c').get(k)).toEqual({ kind: 'turnout' })
    expect(heightRoles(p).get('l1')?.get(1)).toBeUndefined()
  })

  it('takes the point off the branch when it goes from the main route', () => {
    const p = withChange()
    const l1 = p.tracks.find(t => t.id === 'l1')
    const q0 = { ...p, tracks: p.tracks.map(t => (t.id === 'l1' ? { ...l1, heights: [l1.heights[0], l1.heights[2]] } : t)) }
    const q = withHeights(q0, turnoutGradientUpdates(q0.tracks, q0.switches))
    expect(inner(q)).toEqual([])
  })
})
