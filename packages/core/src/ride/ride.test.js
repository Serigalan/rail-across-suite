import { describe, expect, it } from 'vitest'
import { nativeReady } from '../native/index.js'
import { evaluateRide, findRideRoutes, maxSpeedRide, rideDefaults } from './index.js'

// The physical figures through the core's module (crates/ride holds the
// values themselves to the concept's): the face hands the store's tracks
// across and gets the figures back.
const straight = (length, speed) => ({ elementType: 'straight', length, speed })
const arc = (length, radius, cant, speed) => ({ elementType: 'arc', length, radius, cant, speed })
const clothoid = (length, r1, r2, speed) => ({ elementType: 'transition', transitionType: 'clothoid', length, r1, r2, speed })

describe.skipIf(!nativeReady())('ride', () => {
  it('proposes the vehicles and the limits', () => {
    const { settings, criteria } = rideDefaults()
    expect(settings.limits.jerk).toBe(3)
    expect(settings.limits.switchStep).toBe(0.7)
    expect(settings.coach.freePlay).toBe(60)
    expect(settings.coach.guidanceStiffness).toBe(1000)
    expect(settings.limits.step).toBe(0.57)
    expect(settings.coach.cogHeight).toBe(1.7)
    expect(settings.wagon.loadedMass).toBe(90)
    expect(criteria.map(c => c.id)).toContain('twist')
  })

  it('finds the ways over a turnout and reads one of them', () => {
    const tracks = [
      { id: 'L', elements: [straight(150, 160), clothoid(40, null, 2333, 160), arc(700, 2333, 0, 160)] },
      { id: 'C1', elements: [straight(600, 160)] },
      { id: 'C2', elements: [straight(600, 60)] },
    ]
    const switches = [{ switchId: 'W1', kind: 'switch', ports: { A: { trackId: 'L', endpoint: 'END' }, B1: { trackId: 'C2', endpoint: 'BEGIN' }, B2: { trackId: 'C1', endpoint: 'BEGIN' } } }]
    const { routes, truncated } = findRideRoutes(tracks, switches, {})
    expect(truncated).toBe(false)
    expect(routes.map(r => r.pieces.map(p => p.trackId).join('-'))).toEqual(expect.arrayContaining(['L-C2', 'L-C1', 'C1-L', 'C2-L']))
    const way = routes.find(r => r.pieces.map(p => p.trackId).join('-') === 'L-C1')
    expect(way.junctions[0]).toEqual({ switchId: 'W1', route: expect.any(String) })
    const r = evaluateRide(tracks, way, {}, {}, { series: true })
    // the clothoid of 40 m is too short for the coach: its bogie puts too much into the track;
    // where the curve runs straight onto C1 without a transition, a_q steps by 0.85 m/s²
    expect(r.findings.some(f => f.criterion === 'force' && f.at.trackId === 'L' && f.at.station < 250)).toBe(true)
    expect(r.findings.some(f => f.criterion === 'jerk')).toBe(true)
    const step = r.findings.find(f => f.criterion === 'step')
    expect(step.value).toBeCloseTo(0.847, 2)
    expect(step.at.trackId === 'L' || step.at.trackId === 'C1').toBe(true)
    // the jerk is read in the body only, not at the rail over the coach's length
    expect(r.series.jerkRail).toBeUndefined()
    expect(r.series.x.length).toBe(r.series.jerk.length)
  })

  it('takes a limit set by the user', () => {
    const tracks = [{ id: 'L', elements: [straight(150, 160), clothoid(40, null, 2333, 160), arc(300, 2333, 0, 160)] }]
    const way = { pieces: [{ trackId: 'L', start: 0, end: 490 }] }
    expect(evaluateRide(tracks, way, {}, {}).findings.some(f => f.criterion === 'jerk')).toBe(false)
    const r = evaluateRide(tracks, way, {}, { limits: { jerk: 1.5 } })
    expect(r.limits.jerk).toBe(1.5)
    expect(r.findings.some(f => f.criterion === 'jerk')).toBe(true)
  })

  it('finds the highest speed along a way', () => {
    // a curve R 2000 without cant behind a straight: 145 km/h in it (lateral), 300 far from it
    const tracks = [{ id: 'L', elements: [straight(400, 100), arc(500, 2000, 0, 100), straight(400, 100)] }]
    const way = { pieces: [{ trackId: 'L', start: 0, end: 1300 }] }
    const r = maxSpeedRide(tracks, way, {})
    expect(r.grid).toBe(1)
    expect(r.vmax[100]).toBe(300)
    expect(r.vmax[650]).toBe(145)
    expect(r.governing[650]).toBe('lateral')
  })
})
