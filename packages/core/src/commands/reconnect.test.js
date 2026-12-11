import { describe, it, expect } from 'vitest'
import { axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest, replacedSpan, stretchDefaults } from './index.js'
import { viaRust } from '../native/index.js'
import { reconstructElements } from '../geometry/elementReconstruct.js'
import { rebuildCoords } from '../track/index.js'
import { expectValidTrack } from '../../test/chainInvariants.js'
import fixture from '../../test/fixtures/reconnect_answers.json' with { type: 'json' }

// Steps of the commands, as the module runs them (not part of the face).
const stationAt = viaRust('commands.stationMap')
const stationMap = (from, oldTo, newTo) => (s) => stationAt(from, oldTo, newTo, s)
/** The spacing of the old axis's points [m]. */
const AXIS_SPACING = 0.01

// The search is the optimizer module's (optimizer/…/reconnect.rs); what is tested
// here is the app's half — the stretch, the old axis, the request and the
// track written back. Track and answers were recorded from the optimizer
// service before the module replaced it (decision 0005 of the suite): straight 50, straight 200, a
// curve R 800 with 60 m transitions, straight 200, straight 50.

const EPSG = 25832
const makeTrack = (elements, extra = {}) => {
  const els = reconstructElements(elements.map(el => ({ ...el })), EPSG)
  return { id: 't', name: 't', epsg: EPSG, elements: els, coordinates: rebuildCoords(els), ...extra }
}
const lengthOf = (els) => els.reduce((s, el) => s + el.length, 0)
const track = makeTrack(fixture.elements, {
  heights: [{ station: 0, z: 100 }, { station: 300, z: 103, rv: 5000 }, { station: 920, z: 101 }],
})
const withSwitch = makeTrack(fixture.elements.map((el, i) => (i === 1 ? { ...el, switchId: 'w1' } : el)))
const near = (a, b, tol) => Math.abs(a - b) <= tol

describe('the stretch', () => {
  it('takes every element between the two clicks, in either order, and the transitions beside it', () => {
    const r = reconnectRange(track, 3, 3)
    expect(r).toMatchObject({ from: 2, to: 4, dep: { idx: 1, fixed: false }, arr: { idx: 5, fixed: false }, widened: [2, 4] })
    expect(reconnectRange(track, 4, 2)).toMatchObject({ from: 2, to: 4, widened: [] })
    expect(replacedSpan(r)).toEqual({ first: 1, last: 5 })
  })

  it('keeps a neighbour of a switch as it is', () => {
    const r = reconnectRange(withSwitch, 2, 4)
    expect(r.dep).toEqual({ idx: 1, fixed: true })
    expect(replacedSpan(r)).toEqual({ first: 2, last: 5 })
  })

  it('offers an arc beside it to adjust, with the transition beyond it, and takes that transition along', () => {
    // The transition after the curve clicked: the arc before it is a neighbour, the transition before the arc beyond it.
    const r = reconnectRange(track, 4, 4)
    expect(r.dep).toEqual({ idx: 3, fixed: false, adjustable: { transition: 2, radius: 800 } })
    expect(r.arr).toEqual({ idx: 5, fixed: false })
    expect(replacedSpan(r)).toEqual({ first: 3, last: 5 })
    const used = { ...r, dep: { ...r.dep, adjust: { transition: 2, rMin: 640, rMax: 1000 } } }
    expect(replacedSpan(used)).toEqual({ first: 2, last: 5 })
    // A neighbour of a switch is not offered, nor a straight.
    expect(reconnectRange(withSwitch, 2, 4).dep.adjustable).toBeUndefined()
  })

  it('refuses a switch inside it and a track end beside it', () => {
    expect(reconnectRange(withSwitch, 1, 3)).toEqual({ error: 'reconnect_error_switch' })
    expect(reconnectRange(track, 0, 3)).toEqual({ error: 'reconnect_error_open_end' })
    expect(reconnectRange(track, 3, 6)).toEqual({ error: 'reconnect_error_open_end' })
    expect(reconnectRange(track, 3, 9)).toEqual({ error: 'reconnect_error_pick' })
  })

  it('keeps two straights clicked and takes what lies between them, its arcs offered to lay again (decision 0024)', () => {
    const r = reconnectRange(track, 5, 1)
    expect(r).toMatchObject({ from: 2, to: 4, dep: { idx: 1, fixed: false }, arr: { idx: 5, fixed: false }, straights: true })
    expect(replacedSpan(r)).toEqual({ first: 1, last: 5 })
    const start = stretchDefaults(track, r)
    expect(start.arcs).toEqual([{
      rMin: 640, rMax: 1000, cant: Math.abs(track.elements[3].cant), speed: null, uf: null, from: null, to: null, r0: 800, l0: track.elements[3].length,
    }])
    expect(start.transitions).toEqual(['regular', 'regular'])
    // The old transitions' lengths, for the search to start from (decision 0024).
    expect(start.transitionLengths).toEqual([track.elements[2].length, track.elements[4].length])
    // Each transition's form as the old one had it.
    expect(start.transitionForms).toEqual(['clothoid', 'clothoid'])
    // Two straights side by side leave nothing between them: the old way, both taken out.
    expect(reconnectRange(track, 0, 1).straights).toBeUndefined()
    expect(stretchDefaults(track, reconnectRange(track, 2, 4)).arcs).toBeUndefined()
  })

  it('starts with the fastest element chosen and the form its transitions had', () => {
    const fast = makeTrack(fixture.elements.map((el, i) => (i === 3 ? { ...el, speed: 120 } : el)))
    expect(stretchDefaults(fast, reconnectRange(fast, 2, 4))).toEqual({ speed: 120, transitionType: 'clothoid' })
    const bloss = makeTrack(fixture.elements.map(el => (el.elementType === 'transition' ? { ...el, transitionType: 'bloss' } : el)))
    expect(stretchDefaults(bloss, reconnectRange(bloss, 3, 3)).transitionType).toBe('bloss')
    expect(stretchDefaults(bloss, reconnectRange(bloss, 5, 1)).transitionForms).toEqual(['bloss', 'bloss'])
  })
})

describe('the old axis', () => {
  const { request } = fixture.cases.curve
  const pts = axisPoints(track, 1, 5)

  it('has a point every centimetre, from the first element\'s start to the last one\'s end', () => {
    const len = lengthOf(track.elements.slice(1, 6))
    expect(Math.abs(pts.de.length - len / AXIS_SPACING)).toBeLessThan(6)
    const [e1, n1] = pts.coords[pts.coords.length - 1]
    expect(e1).toBeCloseTo(track.elements[5].endNode[0], 6)
    expect(n1).toBeCloseTo(track.elements[5].endNode[1], 6)
    for (let i = 1; i < pts.coords.length; i += 997) {
      const d = Math.hypot(pts.coords[i][0] - pts.coords[i - 1][0], pts.coords[i][1] - pts.coords[i - 1][1])
      expect(d).toBeLessThanOrEqual(AXIS_SPACING + 1e-9)
    }
  })

  it('lies where the service\'s own sampling of the same elements does, to the millimetre', () => {
    expect(pts.e0).toBeCloseTo(request.points.e0, 6)
    expect(Math.abs(pts.de.length - request.points.count)).toBeLessThan(6)
    // Both are a point every centimetre along the same line, not necessarily
    // the same ones: each of the optimizer module's lies within half a step of one here.
    for (const [i, de, dn] of request.points.sample) {
      let best = Infinity
      for (let k = Math.max(0, i - 50); k < Math.min(pts.de.length, i + 50); k++) {
        best = Math.min(best, Math.hypot(pts.de[k] - de, pts.dn[k] - dn))
      }
      expect(best).toBeLessThanOrEqual(6)
    }
  })
})

describe('the request', () => {
  it('hands over the two neighbours as the optimizer module took them', () => {
    const { request } = fixture.cases.curve
    const r = reconnectRange(track, 2, 4)
    const picks = [reconnectPick(track, r.dep.idx, 'end', r.dep.fixed), reconnectPick(track, r.arr.idx, 'start', r.arr.fixed)]
    const req = reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 100, transitionType: 'clothoid', radius: 0 })
    for (const side of ['dep', 'arr']) {
      expect(req[side].joinAt).toBe(request[side].joinAt)
      expect(req[side].radius ?? null).toBe(request[side].radius ?? null)
      expect(req[side].bearing).toBeCloseTo(request[side].bearing, 6)
      for (const k of ['start', 'end']) {
        expect(req[side][k][0]).toBeCloseTo(request[side][k][0], 5)
        expect(req[side][k][1]).toBeCloseTo(request[side][k][1], 5)
      }
    }
    expect(req).toMatchObject({ tolerance: 0.1, speed: 100, radius: 0, transition: 'clothoid' })
    expect(req.dep.speed).toBe(picks[0].speed)
    // A neighbour faster than the panel's speed goes at it.
    expect(reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 40 }).dep.speed).toBe(40)
    expect(req.lMin).toBeGreaterThan(0)
    expect('clearance' in req).toBe(false)
    // Each side its own where the panel holds one closer; else not named.
    expect('toleranceLeft' in req).toBe(false)
    const sided = reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 100, toleranceLeft: 0.2, toleranceRight: 0 })
    expect(sided).toMatchObject({ tolerance: 0.1, toleranceLeft: 0.2, toleranceRight: 0 })
    // With a neighbour to keep clear of, its axis, the minimum and the outline go along (Entscheidung 201).
    const clearance = { ref: [[1, 2, 0]], dMin: 4.2, profile: [[0, 0]] }
    expect(reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 100 }, clearance).clearance).toEqual(clearance)
  })

  it('hands over the arcs asked for between two straights, a field left empty as none', () => {
    const r = reconnectRange(track, 1, 5)
    const picks = [reconnectPick(track, r.dep.idx, 'end', false), reconnectPick(track, r.arr.idx, 'start', false)]
    const arcs = [{ rMin: '600', rMax: 1000, cant: null, from: '', to: 300, r0: 800, l0: 300 }, { rMin: 400, rMax: 700, cant: 20, speed: '120', uf: 100 }]
    const req = reconnectRequest(picks, axisPoints(track, 1, 5), {
      tolerance: 0.1, speed: 100, arcs, transitions: ['regular', 'none', 'minimum'], transitionLengths: [60, 0, 45],
      transitionForms: ['bloss', 'clothoid', 'clothoid'],
    })
    expect(req.arcs).toEqual([
      { rMin: 600, rMax: 1000, cant: null, speed: null, uf: null, from: null, to: 300, r0: 800, l0: 300 },
      { rMin: 400, rMax: 700, cant: 20, speed: 120, uf: 100, from: null, to: null, r0: null, l0: null },
    ])
    expect(req.transitions).toEqual(['regular', 'none', 'minimum'])
    expect(req.t0).toEqual([60, 0, 45])
    expect(req.transitionForms).toEqual(['bloss', 'clothoid', 'clothoid'])
    // Optimized for speed (decision 0024): asked for, and `speed` the most it may reach.
    expect(reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 200, objective: 'speed' })).toMatchObject({ objective: 'speed', speed: 200 })
    expect('objective' in req).toBe(false)
    expect('arcs' in reconnectRequest(picks, axisPoints(track, 1, 5), { tolerance: 0.1, speed: 100, arcs: [] })).toBe(false)
  })

  it('hands over a neighbour to adjust with the point that stays, its transition and its radius range', () => {
    const adjust = { transition: 2, rMin: 640, rMax: 1000 }
    const dep = reconnectPick(track, 3, 'end', false, adjust)
    const [tr, arc] = [track.elements[2], track.elements[3]]
    expect(dep.adjust).toMatchObject({ anchorRadius: null, transition: { length: tr.length, form: 'clothoid' }, rMin: 640, rMax: 1000 })
    expect(dep.adjust.anchor[0]).toBeCloseTo(tr.startNode[0], 6)
    expect(dep.adjust.anchor[1]).toBeCloseTo(tr.startNode[1], 6)
    expect(dep.adjust.anchorBearing).toBeCloseTo(tr.bearing, 9)
    expect(dep.adjust.arcLength).toBe(arc.length)
    // The arrival's arc stays at its end — the far end of the transition after it.
    const arr = reconnectPick(track, 3, 'start', false, { transition: 4, rMin: 640, rMax: 1000 })
    expect(arr.adjust.anchor[0]).toBeCloseTo(track.elements[4].endNode[0], 6)
    expect(arr.adjust.anchorBearing).toBeCloseTo(track.elements[4].endBearing, 6)
    // Without a transition the arc's own outer end stays.
    expect(reconnectPick(track, 3, 'end', false, { transition: null, rMin: 1, rMax: 2 }).adjust).toMatchObject({ transition: null, anchorBearing: arc.bearing })
    expect('adjust' in reconnectPick(track, 3, 'end', false)).toBe(false)
    const req = reconnectRequest([dep, reconnectPick(track, 5, 'start', false)], axisPoints(track, 2, 5), { tolerance: 0.1, speed: 100 })
    expect(req.dep.adjust).toEqual(dep.adjust)
    expect('adjust' in req.arr).toBe(false)
  })

  it('hands over a kept neighbour as the point it ends in', () => {
    const p = reconnectPick(withSwitch, 1, 'end', true)
    expect(p.length).toBe(0)
    expect(p.startUtm).toEqual(p.endUtm)
    expect(p.startUtm.easting).toBeCloseTo(withSwitch.elements[1].endNode[0], 6)
  })
})

describe('the track written back', () => {
  const answerOf = (name, t) => {
    const r = reconnectRange(t, 2, 4)
    const picks = [reconnectPick(t, r.dep.idx, 'end', r.dep.fixed), reconnectPick(t, r.arr.idx, 'start', r.arr.fixed)]
    return { r, read: reconnectFromAnswer(fixture.cases[name].answer, picks) }
  }

  it('replaces the stretch and the re-shaped neighbours by the chain, in one valid track', () => {
    const { r, read } = answerOf('curve', track)
    const sol = read.solutions[0]
    expect(sol.reconnect.within).toBe(true)
    const { track: out } = buildReconnect({ track, range: r, solution: sol, speed: 100 })
    expectValidTrack(out)
    expect(out.id).toBe('t')
    expect(out.elements[0]).toMatchObject({ length: track.elements[0].length, speed: 80 })
    expect(out.elements.at(-1).length).toBeCloseTo(track.elements.at(-1).length, 9)
    const arc = out.elements.find(el => el.elementType === 'arc')
    expect(arc.speed).toBe(100)
    expect(Math.abs(arc.cant)).toBe(sol.reconnect.cant)
    expect(Math.abs(arc.radius)).toBe(sol.reconnect.radius)
    // The neighbours re-shaped keep their own speed.
    expect(out.elements[1]).toMatchObject({ elementType: 'straight', speed: 80 })
    // …down to the panel's, where it is lower: judged and built at it.
    const { track: slow } = buildReconnect({ track, range: r, solution: sol, speed: 60 })
    expect(slow.elements[1]).toMatchObject({ elementType: 'straight', speed: 60 })
    expect(slow.elements[0].speed).toBe(80)
    // Starts and ends where the old one did.
    expect(out.elements[0].startNode).toEqual(track.elements[0].startNode)
    const [e, n] = out.elements.at(-1).endNode
    expect(e).toBeCloseTo(track.elements.at(-1).endNode[0], 6)
    expect(n).toBeCloseTo(track.elements.at(-1).endNode[1], 6)
  })

  it('re-stations the gradient: in the stretch in proportion, behind it by the difference', () => {
    const { r, read } = answerOf('curve', track)
    const { track: out } = buildReconnect({ track, range: r, solution: read.solutions[0], speed: 100 })
    const oldLen = lengthOf(track.elements), newLen = lengthOf(out.elements)
    // The old stations on the new track: the stretch from the departure's element to the arrival's stretched.
    const s0 = lengthOf(track.elements.slice(0, r.dep.idx)), kept = lengthOf(track.elements.slice(r.arr.idx + 1))
    const map = stationMap(s0, oldLen - s0 - kept, newLen - s0 - kept)
    expect(out.heights.map(p => p.z)).toEqual([100, 103, 101])
    expect(out.heights[0].station).toBe(0)
    expect(out.heights[2].station).toBeCloseTo(920 + newLen - oldLen, 9)
    expect(out.heights[1].rv).toBe(5000)
    expect(near(out.heights[1].station, map(300), 1e-9)).toBe(true)
    expect(Math.abs(newLen - oldLen)).toBeLessThan(1)
  })

  it('leaves a kept neighbour as it is and builds on from its end', () => {
    const { r, read } = answerOf('fixedDeparture', withSwitch)
    const { track: out } = buildReconnect({ track: withSwitch, range: r, solution: read.solutions[0], speed: 100 })
    expectValidTrack(out)
    expect(out.elements[1]).toEqual(withSwitch.elements[1])
    expect(out.elements.filter(el => el.switchId).length).toBe(1)
  })

  it('gives each new arc the cant it was laid with', () => {
    const { r, read } = answerOf('curve', track)
    const sol = structuredClone(read.solutions[0])
    const arc = sol.result.elements.find(el => el.elementType === 'arc')
    arc.cant = 35 * Math.sign(arc.radius)
    const { track: out } = buildReconnect({ track, range: r, solution: sol, speed: 100 })
    expect(Math.abs(out.elements.find(el => el.elementType === 'arc').cant)).toBe(35)
  })

  it('gives each new element the speed it was laid at, where arcs were laid between two straights (decision 0024)', () => {
    const { r, read } = answerOf('curve', track)
    const sol = structuredClone(read.solutions[0])
    sol.result.elements.find(el => el.elementType === 'arc').speed = 120
    // Laid by the splice construction, every new element at the panel's speed.
    expect(buildReconnect({ track, range: r, solution: sol, speed: 100 }).track.elements.find(el => el.elementType === 'arc').speed).toBe(100)
    sol.reconnect.arcs = [{ radius: sol.reconnect.radius, speed: 120 }]
    expect(buildReconnect({ track, range: r, solution: sol, speed: 100 }).track.elements.find(el => el.elementType === 'arc').speed).toBe(120)
  })

  it('writes the transition before a neighbour adjusted anew, with what it had', () => {
    const r = reconnectRange(track, 4, 4)
    const used = { ...r, dep: { ...r.dep, adjust: { transition: 2, rMin: 640, rMax: 1000 } } }
    const roles = ['depBefore', 'dep', 'new', 'arr']
    const elements = track.elements.slice(2, 6).map((el, i) => {
      const { speed: _speed, cant: _cant, ...plain } = el
      return { ...plain, role: roles[i] }
    })
    const solution = { result: { elements }, reconnect: { cant: 0 } }
    const { track: out } = buildReconnect({ track, range: used, solution, speed: 80 })
    expectValidTrack(out)
    expect(out.elements).toHaveLength(track.elements.length)
    expect(out.elements[2]).toMatchObject({ elementType: 'transition', speed: 80, r2: 800 })
    expect('radius' in out.elements[2]).toBe(false)
    expect(Math.abs(out.elements[3].cant)).toBe(Math.abs(track.elements[3].cant))
    // A chain that does not match the stretch asked is not written.
    expect(buildReconnect({ track, range: r, solution, speed: 80 })).toBeNull()
  })

  it('writes nothing without a solution', () => {
    const r = reconnectRange(track, 2, 4)
    expect(buildReconnect({ track, range: r, solution: null, speed: 100 })).toBe(null)
    expect(reconnectFromAnswer({ error: 'reconnect_error_same_circle' }, [])).toEqual({ error: 'reconnect_error_same_circle' })
  })
})

describe('stationMap', () => {
  it('keeps what lies before, stretches what lies in it and shifts what lies behind', () => {
    const map = stationMap(100, 200, 210)
    expect(map(50)).toBe(50)
    expect(map(200)).toBeCloseTo(205, 9)
    expect(map(400)).toBeCloseTo(410, 9)
  })
})
