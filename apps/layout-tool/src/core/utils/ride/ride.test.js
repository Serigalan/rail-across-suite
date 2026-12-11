import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { rideDefaults } from '@rail-across/core/ride'
import { runWith } from '@rail-across/running-times'
import { BUILT_IN } from '@rail-across/vehicles'
import { evaluateRoute, runAll } from './rideCompute'
import { filledLimits, limitsFor, trainsFor } from './rideProfiles'
import { rideNet } from './rideNet'
import { groupFindings, worstOf } from './rideFindings'
import { RIDE_PANELS, limitRuns } from './ridePanels'
import { loadRideSettings, mergeSettings, proposedSettings, saveRideSettings, settingsFromFile } from './rideSettings'

// A line into a turnout: L (a curve of R 2333 without cant, entered by a
// clothoid of 40 m, at 160 km/h) ends in W1; straight on C1, on the branch
// C2 at 60 km/h. UTM 32, so the simulation's net is a real one.
const E0 = 500000, N0 = 5600000
const el = (o) => ({ startNode: [E0, N0], endNode: [E0, N0], bearing: 90, ...o })
const net = rideNet([
  { id: 'L', epsg: 25832, coordinates: [[1, 2]], elements: [el({ elementType: 'straight', length: 400, speed: 160 }), el({ elementType: 'transition', transitionType: 'clothoid', length: 40, r1: null, r2: 2333, speed: 160 }), el({ elementType: 'arc', length: 700, radius: 2333, speed: 160 })] },
  { id: 'C1', epsg: 25832, elements: [el({ elementType: 'transition', transitionType: 'clothoid', length: 63, r1: 2333, r2: null, speed: 160 }), el({ elementType: 'straight', length: 800, speed: 160 })] },
  { id: 'C2', epsg: 25832, elements: [el({ elementType: 'straight', length: 600, speed: 60 })] },
], [{ switchId: 'W1', kind: 'switch', ports: { A: { trackId: 'L', endpoint: 'END' }, B1: { trackId: 'C2', endpoint: 'BEGIN' }, B2: { trackId: 'C1', endpoint: 'BEGIN' } } }])

const settings = proposedSettings(rideDefaults().settings)
// a jerk limit stricter than the proposal, so that the clothoid of 40 m (2.1 m/s³) passes it
const strict = { ...settings, limits: { ...settings.limits, jerk: 1.5 } }

describe('the net for the worker', () => {
  it('keeps what the figures need and none of the display geometry', () => {
    expect(net.tracks[0].coordinates).toBeUndefined()
    expect(net.tracks[0].elements[1]).toEqual({ elementType: 'transition', transitionType: 'clothoid', length: 40, r1: null, r2: 2333, speed: 160 })
    expect(net.switches[0].ports.A.trackId).toBe('L')
  })
})

describe('the speed limits of the three trains', () => {
  it('fills a stretch without a design speed with the lower neighbour', () => {
    const filled = filledLimits([{ begin: 0, end: 100, speed: 40 }, { begin: 200, end: 300, speed: 30 }], 400)
    expect(filled.map(l => [l.begin, l.end, l.speed])).toEqual([[0, 100, 40], [100, 200, 30], [200, 300, 30], [300, 400, 30]])
  })
  it('caps the fast freight train and halves the slow one, not below its least speed', () => {
    const design = [{ begin: 0, end: 100, speed: 160 / 3.6 }, { begin: 100, end: 200, speed: 60 / 3.6 }]
    const wagon = settings.wagon
    expect(limitsFor('fast', design, wagon).map(l => Math.round(l.speed * 3.6))).toEqual([100, 60])
    expect(limitsFor('slow', design, wagon).map(l => Math.round(l.speed * 3.6))).toEqual([80, 40])
  })
  it('takes the high-speed train where the intercity is too slow', () => {
    expect(trainsFor(BUILT_IN, { coach: 'auto' }, 160).coach.name).toBe('Intercity train')
    expect(trainsFor(BUILT_IN, { coach: 'auto' }, 250).coach.name).toBe('High-speed train')
    expect(trainsFor(BUILT_IN, { freight: 'osrd:freight-train' }, 160).slow.length).toBe(750)
  })
})

describe('every way and its figures, with the design speeds', () => {
  it('finds the ways and where the jerk is too high', () => {
    const progress = []
    const { routes, truncated } = runAll(net, strict, BUILT_IN, null, (d, n) => progress.push([d, n]))
    expect(truncated).toBe(false)
    expect(progress.at(-1)).toEqual([routes.length, routes.length])
    const names = routes.map(r => r.pieces.map(p => p.trackId).join('-'))
    expect(names).toEqual(expect.arrayContaining(['L-C1', 'L-C2', 'C1-L', 'C2-L']))
    const straightOn = routes.find(r => r.pieces.map(p => p.trackId).join('-') === 'L-C1')
    // the clothoid of 40 m is too short for the coach: its body swings past the springs' 40 mm,
    // and its jerk over the pivots passes the stricter limit
    expect(straightOn.summary.travel.value).toBeGreaterThan(40)
    expect(straightOn.summary.jerk.value).toBeGreaterThan(1.5)
    // onto the branch the curve runs straight into C2 at 60 km/h — where
    // the design speeds alone step from 160 to 60, the jerk is the step's
    const groups = groupFindings(routes)
    expect(groups[0].utilization).toBeGreaterThan(1)
    const clothoid = groups.find(g => g.criterion === 'jerk' && g.trackId === 'L' && g.lo < 450)
    expect(clothoid.directions).toEqual(['down', 'up'])
    expect(clothoid.routes.length).toBeGreaterThanOrEqual(2)
    expect(worstOf(straightOn.summary).utilization).toBeGreaterThan(1)
  })
})

const SIM = new URL('../../../../../../target/wasm32-unknown-unknown/release/rail_across_sim_wasm.wasm', import.meta.url)
describe.skipIf(!existsSync(SIM))('with the trains\' runs', () => {
  it('reads the branch with the speed the train brakes to, not the step of the design speed', async () => {
    const { instance } = await WebAssembly.instantiate(readFileSync(SIM))
    const simulate = (request) => runWith(instance.exports, request)
    const route = { pieces: [{ trackId: 'L', start: 0, end: 1140 }, { trackId: 'C2', start: 0, end: 600 }] }
    const r = evaluateRoute(net, route, settings, BUILT_IN, simulate, true)
    expect(r.trains).toEqual({ coach: true, fast: true, slow: true })
    // the train of 200 m is at 60 km/h when its head reaches C2 and keeps it until its end has left the curve
    const x = r.series.x, v = r.series.speedCoach
    const at = (m) => v[x.findIndex(q => q >= m)]
    expect(at(1100)).toBeLessThan(160)
    expect(at(1300)).toBeCloseTo(60, 0)
    // braking smooths what the step of the design speed would have jerked
    const design = evaluateRoute(net, route, settings, BUILT_IN, null, false)
    expect(r.summary.jerk.value).toBeLessThanOrEqual(design.summary.jerk.value + 1e-9)
  })
})

describe('the settings kept in the browser', () => {
  const store = () => {
    const m = new Map()
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }
  }
  it('keeps what the user set over the proposals, per project', () => {
    const s = store()
    const defaults = rideDefaults().settings
    expect(loadRideSettings('p1', defaults, s).limits.jerk).toBe(3)
    const mine = mergeSettings(proposedSettings(defaults), { limits: { jerk: 0.5 }, trains: { coach: 'osrd:intercity-train' } })
    saveRideSettings('p1', mine, s)
    expect(loadRideSettings('p1', defaults, s).limits.jerk).toBe(0.5)
    expect(loadRideSettings('p1', defaults, s).trains.coach).toBe('osrd:intercity-train')
    expect(loadRideSettings('p2', defaults, s).limits.jerk).toBe(3)
  })
  it('falls back to the proposal where a value is no number', () => {
    const defaults = rideDefaults().settings
    expect(mergeSettings(proposedSettings(defaults), { limits: { jerk: 'x', twist: '3' } }).limits).toMatchObject({ jerk: 3, twist: 3 })
    expect(settingsFromFile(JSON.stringify({ rideSettings: { coach: { cogHeight: 1.9 } } }), defaults).coach.cogHeight).toBe(1.9)
    expect(settingsFromFile('not json', defaults)).toBeNull()
  })
})

describe('the diagrams as a drawing to scale', async () => {
  const { evaluateRide } = await import('@rail-across/core/ride')
  const { rideSvg, rideSvgSize, RIDE_SVG_MM_PER_UNIT } = await import('./rideSvg')
  const route = { pieces: [{ trackId: 'L', start: 0, end: 1140 }, { trackId: 'C1', start: 0, end: 863 }] }
  const answer = evaluateRide(net.tracks, route, {}, strict, { series: true })
  const texts = { title: 'L → C1', subtitle: '', band: (id) => id, legend: (n) => n, station: 'm', tracks: ['L', 'C1'] }

  it('draws the bands chosen over the stretch chosen, to scale', () => {
    // 1 km at 100 mm per km is 100 mm wide; the jerk band to its height scale
    const size = rideSvgSize(answer, { panels: ['jerk', 'twist'], range: { from: 300, to: 1300 }, scale: { mmPerKm: 100, mmPerUnit: {} } })
    expect(size.plotW).toBeCloseTo(100, 6)
    expect(size.bands.map(b => b.panel.id)).toEqual(['jerk', 'twist'])
    expect(size.bands[0].plotH).toBeCloseTo((size.bands[0].hi - size.bands[0].lo) * RIDE_SVG_MM_PER_UNIT.jerk, 6)
    const svg = rideSvg(answer, { panels: ['jerk', 'twist'], range: { from: 300, to: 1300 }, scale: { mmPerKm: 100, mmPerUnit: { jerk: 50 } } }, texts)
    expect(svg).toMatch(/^<svg [^>]*width="[\d.]+mm"/)
    expect(svg).toContain('>jerk <tspan')
    expect(svg).toContain('>twist <tspan')
    expect(svg).not.toContain('>lateral <tspan')
    // the limit of the jerk dashed, the finding at the clothoid tinted
    expect(svg).toContain('stroke-dasharray="2 1.4"')
    expect(svg).toContain('fill="#c0392b" fill-opacity="0.16"')
  })

  it('a larger height scale makes a band higher, a larger length scale the drawing wider', () => {
    const at = (mmPerKm, jerk) => rideSvgSize(answer, { panels: ['jerk'], range: { from: 0, to: answer.length }, scale: { mmPerKm, mmPerUnit: { jerk } } })
    expect(at(100, 60).bands[0].plotH).toBeCloseTo(2 * at(100, 30).bands[0].plotH, 6)
    expect(at(200, 30).plotW).toBeCloseTo(2 * at(100, 30).plotW, 6)
  })
})

describe('the limits a panel draws', () => {
  const answer = { limits: { step: 0.57, switchStep: 0.7, lateral: 0.85 }, switchZones: [{ from: { offset: 300 }, to: { offset: 400 } }] }
  const panel = (id) => RIDE_PANELS.find(p => p.id === id)
  it('holds the switches\' limit in their stretches and the line\'s elsewhere', () => {
    expect(limitRuns(panel('step'), answer, 0, 1000)).toEqual([
      { value: 0.57, from: 0, to: 300, switch: false },
      { value: 0.57, from: 400, to: 1000, switch: false },
      { value: 0.7, from: 300, to: 400, switch: true },
    ])
    // a panel without limits of its own in switches draws its limit throughout
    expect(limitRuns(panel('lateral'), answer, 0, 1000).map(r => [r.from, r.to])).toEqual([[0, 1000], [0, 1000]])
  })
  it('passes the switch an element belongs to on to the core', () => {
    const n = rideNet([{ id: 'W', elements: [{ elementType: 'arc', length: 20, radius: 190, speed: 40, switchId: 'sw1', label: 'x' }] }], [])
    expect(n.tracks[0].elements[0]).toEqual({ elementType: 'arc', length: 20, radius: 190, speed: 40, switchId: 'sw1' })
  })
})

describe('the highest speed of every track', async () => {
  const { trackMaxSpeeds } = await import('./rideSpeedCompute')
  const { speedTables, waySpeedSeries, speedComparison } = await import('./rideSpeed')
  const { panelsFor, compareRuns } = await import('./ridePanels')
  const answer = trackMaxSpeeds(net, settings)
  it('lays every way\'s speed onto its tracks, the lowest of all ways and directions', () => {
    expect(answer.routes).toBeGreaterThanOrEqual(4)
    const runs = answer.tracks.L.runs
    // far from the curve the top of the range, in R 2333 without cant less
    expect(runs[0]).toMatchObject({ from: 0, speed: 300, criterion: null })
    expect(Math.min(...runs.map(r => r.speed ?? Infinity))).toBeLessThan(200)
    expect(runs.every(r => r.to > r.from)).toBe(true)
  })
  it('joins the figures\' speed and the catalogue\'s into ranges and shows them along a way', () => {
    const tables = speedTables(answer, net.tracks, settings)
    const t = tables.L
    expect(t.model.length).toBeGreaterThan(0)
    expect(t.rule.length).toBeGreaterThan(0)
    for (const r of t.rule) expect(r.speed % 5).toBe(0)
    // the curve never passes a point
    t.curve.forEach((v, i) => {
      const p = t.modelPoint.find(r => i >= r.from && i < r.to)?.speed
      if (v != null && p > 0) expect(v).toBeLessThanOrEqual(p + 1e-9)
    })
    const route = { pieces: [{ trackId: 'L', start: 0, end: 1140 }] }
    const xs = [0, 500, 900, 1100]
    const s = waySpeedSeries(route, [0], xs, tables)
    expect(s.vmaxModel).toHaveLength(4)
    expect(s.vmaxRulePoint[0]).not.toBeNull()
    const sum = speedComparison(tables)
    expect(sum.faster + sum.equal + sum.slower).toBeGreaterThan(0)
    // the panels of the speeds are drawn once the curves are there
    expect(panelsFor({ series: { x: [] } }).some(p => p.id === 'vmaxModel')).toBe(false)
    expect(panelsFor({ series: { x: xs, ...s } }).some(p => p.id === 'vmaxRule')).toBe(true)
  })
  it('leaves out a way the core cannot read and names it, the others still count', async () => {
    const { findRideRoutes } = await import('@rail-across/core/ride')
    const { routes } = findRideRoutes(net.tracks, net.switches, settings)
    const broken = { pieces: [{ trackId: 'L', start: 0, end: 100 }, null], junctions: [], end: 'free' }
    const got = trackMaxSpeeds(net, settings, [broken, ...routes])
    expect(got.failed).toHaveLength(1)
    expect(got.failed[0]).toMatchObject({ way: 0, tracks: ['L'] })
    expect(got.tracks.L.runs[0].speed).toBe(300)
  })
  it('gives a track the catalogue cannot read no speed by it, instead of failing', () => {
    const unreadable = { length: 10, get elementType() { throw new Error('unreadable') } }
    const tables = speedTables(answer, [{ ...net.tracks.find(t => t.id === 'L'), elements: [unreadable] }], settings)
    expect(tables.L.rule.every(r => r.speed == null)).toBe(true)
  })
  it('lays the curve beneath the points, changing by the acceleration at most', async () => {
    const { speedCurve, curveStretches } = await import('./rideSpeed')
    // 1000 m at 160, 200 m at 100, 1000 m at 160
    const limits = [...new Array(1000).fill(160), ...new Array(200).fill(100), ...new Array(1000).fill(160)]
    const curve = speedCurve(limits, 0.6)
    curve.forEach((v, i) => expect(v).toBeLessThanOrEqual(limits[i] + 1e-9))
    for (let i = 1; i < curve.length; i++) expect(Math.abs((curve[i] / 3.6) ** 2 - (curve[i - 1] / 3.6) ** 2)).toBeLessThanOrEqual(1.2 + 1e-9)
    // braking from 160 to 100 at 0.6 m/s²: (44.4² − 27.8²) / 1.2 = 1003 m — it begins at the start
    expect(curve[0]).toBeLessThan(160)
    expect(curve[1000]).toBeCloseTo(100, 6)
    expect(curve[1199]).toBeCloseTo(100, 6)
    expect(curveStretches(curve).map(r => r.kind)).toEqual(['down', 'hold', 'up'])
    // no limit: none; a stretch without one passes the bound on
    expect(speedCurve([null, null], 0.6)).toEqual([null, null])
    const gap = speedCurve([100, null, null, 300], 0.6, 100)
    expect(gap[1]).toBeNull()
    expect(gap[3]).toBeCloseTo(Math.sqrt((100 / 3.6) ** 2 + 2 * 0.6 * 300) * 3.6, 6)
  })
  it('shades where one curve lies above the other', () => {
    expect(compareRuns([0, 10, 20, 30], [100, 100, 80, 80], [90, 90, 90, 90])).toEqual([
      { from: 0, to: 20, kind: 'faster' }, { from: 20, to: 30, kind: 'slower' },
    ])
  })
})
