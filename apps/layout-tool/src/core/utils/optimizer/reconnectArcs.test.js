import { describe, it, expect } from 'vitest'
import {
  axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest, replacedSpan, stretchDefaults,
} from '@rail-across/core/commands'
import { reconstructElements } from '@rail-across/core/src/geometry/elementReconstruct.js'
import { rebuildCoords } from '@rail-across/core/track'
import { checkTrack } from '@rail-across/core/rules'
import { expectValidTrack } from '@rail-across/core/test/chainInvariants.js'
import { built, optimizer } from '../../test/optimizerModule'

// Bestehende Elemente neu verbinden between two straights (decision 0024), the
// whole way the panel goes: the two straights clicked, the arcs offered, the
// request, the optimizer module's answer, the track written back.

const EPSG = 25832
const plain = (el) => ({ ...el, speed: 80, cant: 0 })
// Straight, a curve R 800 then R 500 without transitions, straight — heading east from (500 000, 5 600 000).
const start = [500000, 5600000]
const elements = (() => {
  const out = []
  let [e, n] = start
  let b = 90
  const push = (el) => out.push(el)
  const straight = (l) => {
    const end = [e + l * Math.sin(b * Math.PI / 180), n + l * Math.cos(b * Math.PI / 180)]
    push(plain({ elementType: 'straight', startNode: [e, n], endNode: end, bearing: b, length: l }));
    [e, n] = end
  }
  const arc = (l, r) => {
    const t = l / r
    const c = [e + r * Math.cos(b * Math.PI / 180), n - r * Math.sin(b * Math.PI / 180)]
    const a0 = Math.atan2(e - c[0], n - c[1])
    const end = [c[0] + r * Math.sin(a0 + t), c[1] + r * Math.cos(a0 + t)]
    push(plain({ elementType: 'arc', startNode: [e, n], endNode: end, bearing: b, endBearing: b + t * 180 / Math.PI, length: l, radius: r }))
    b += t * 180 / Math.PI;
    [e, n] = end
  }
  straight(50); straight(200); arc(150, 800); arc(150, 500); straight(200); straight(50)
  return out
})()
const els = reconstructElements(elements, EPSG)
const track = { id: 't', name: 't', epsg: EPSG, elements: els, coordinates: rebuildCoords(els) }

describe.skipIf(!built)('two straights joined again by two arcs', () => {
  const range = reconnectRange(track, 1, 4)
  const s = { ...stretchDefaults(track, range), tolerance: 0.05, transitionType: 'clothoid' }
  s.speed = 60
  s.arcs = s.arcs.map((a, i) => ({ ...a, cant: i === 0 ? 0 : 20 }))
  const picks = [reconnectPick(track, range.dep.idx, 'end', false), reconnectPick(track, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = reconnectRequest(picks, axisPoints(track, first, last), s)
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)

  it('offers the two arcs the stretch has, without transitions as it had none', () => {
    expect(s.arcs.map(a => a.r0)).toEqual([800, 500])
    expect(s.transitions).toEqual(['none', 'none', 'none'])
  })

  it('finds them again within their ranges, close to the old axis', () => {
    const info = read.solutions[0].reconnect
    expect(info.arcs.map(a => Math.round(a.radius / 10) * 10)).toEqual([800, 500])
    expect(info.within && info.placed).toBe(true)
  })

  it('writes one valid track, each arc with its own cant, the straights kept as theirs', () => {
    const { track: out } = buildReconnect({ track, range, solution: read.solutions[0], speed: 60 })
    expectValidTrack(out)
    const arcs = out.elements.filter(el => el.elementType === 'arc')
    expect(arcs.map(a => Math.abs(a.cant))).toEqual([0, 20])
    expect(out.elements[0]).toEqual(track.elements[0])
    expect(out.elements.at(-1)).toEqual(track.elements.at(-1))
  })
})

describe.skipIf(!built)('optimized for the highest speed (decision 0024)', () => {
  const range = reconnectRange(track, 1, 4)
  const s = { ...stretchDefaults(track, range), tolerance: 0.3, transitionType: 'clothoid', speed: 200, objective: 'speed' }
  s.arcs = s.arcs.map(a => ({ ...a, rMin: 300, rMax: 3000, cant: null }))
  s.transitions = ['regular', 'regular', 'regular']
  const picks = [reconnectPick(track, range.dep.idx, 'end', false), reconnectPick(track, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = reconnectRequest(picks, axisPoints(track, first, last), s)
  const t0 = performance.now()
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)
  const took = performance.now() - t0

  it('finds a design speed up to the one asked for, and writes the new elements at it', () => {
    const info = read.solutions[0].reconnect
    expect(info.speed).toBeGreaterThan(40)
    expect(info.speed).toBeLessThanOrEqual(200)
    expect(info.within && info.placed).toBe(true)
    const { track: out } = buildReconnect({ track, range, solution: read.solutions[0], speed: info.speed })
    expectValidTrack(out)
    expect(out.elements.filter(el => el.elementType === 'arc').every(el => el.speed === info.speed)).toBe(true)
    console.log(`speed ${info.speed} km/h in ${Math.round(took)} ms`)
  })
})

describe.skipIf(!built)('each arc at its own speed, the transitions free beyond their shortest (decision 0024)', () => {
  const range = reconnectRange(track, 1, 4)
  const s = { ...stretchDefaults(track, range), tolerance: 2, transitionType: 'clothoid', speed: 60 }
  // The second arc at 100 km/h with 100 mm cant and 80 mm deficiency: R ≥ 11.8 · 100² / 180 ≈ 656 m.
  s.arcs = s.arcs.map((a, i) => ({ ...a, rMin: 300, rMax: 3000, cant: i === 0 ? 0 : 100, ...(i === 1 ? { speed: 100, uf: 80 } : {}) }))
  s.transitions = ['regular', 'regular', 'regular']
  // The transition between the two arcs a Bloss, the others clothoids.
  s.transitionForms = ['clothoid', 'bloss', 'clothoid']
  const picks = [reconnectPick(track, range.dep.idx, 'end', false), reconnectPick(track, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = reconnectRequest(picks, axisPoints(track, first, last), s)
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)

  it('lays each transition in the form asked for, and writes it so', () => {
    expect(read.solutions[0].reconnect.transitions.map(tr => tr.form)).toEqual(['clothoid', 'bloss', 'clothoid'])
    const { track: out } = buildReconnect({ track, range, solution: read.solutions[0], speed: 60 })
    expect(out.elements.filter(el => el.elementType === 'transition').map(el => el.transitionType)).toEqual(['clothoid', 'bloss', 'clothoid'])
  })

  it('holds the arc to its speed, each transition at least its shortest and no longer than the flattest ramp', () => {
    const info = read.solutions[0].reconnect
    expect(info.arcs[1].radius).toBeGreaterThanOrEqual(656)
    expect(info.arcs.map(a => a.speed)).toEqual([60, 100])
    for (const tr of info.transitions) {
      expect(tr.length).toBeGreaterThanOrEqual(tr.shortest)
      if (tr.longest != null) expect(tr.length).toBeLessThanOrEqual(tr.longest + 1e-9)
    }
  })

  it('writes the arc and the transitions beside it at 100 km/h, the rest at 60', () => {
    const { track: out } = buildReconnect({ track, range, solution: read.solutions[0], speed: 60 })
    expectValidTrack(out)
    const fresh = out.elements.slice(1, -1).filter(el => el.elementType !== 'straight')
    expect(fresh.map(el => el.speed)).toEqual([60, 60, 100, 100, 100])
    // Each transition written at the length found, to the centimetre.
    const found = read.solutions[0].reconnect.transitions.map(tr => tr.length)
    expect(fresh.filter(el => el.elementType === 'transition').map(el => el.length).every((l, k) => Math.abs(l - found[k]) < 1e-6)).toBe(true)
  })
})

describe.skipIf(!built)('the deviation held to one side', () => {
  // The compound curve laid again as one arc: to one side of the old axis only, as asked.
  const range = reconnectRange(track, 1, 4)
  const picks = [reconnectPick(track, range.dep.idx, 'end', false), reconnectPick(track, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const ask = (sides) => {
    const s = { ...stretchDefaults(track, range), tolerance: 4, speed: 60, ...sides }
    s.arcs = [{ rMin: 300, rMax: 2000, cant: 0 }]
    s.transitions = ['none', 'none']
    s.transitionForms = ['clothoid', 'clothoid']
    s.transitionLengths = [0, 0]
    const req = reconnectRequest(picks, axisPoints(track, first, last), s)
    return reconnectFromAnswer(optimizer('reconnect', req), picks, req).solutions[0].reconnect
  }

  it('lies only to the left where the right is held to nothing, and only to the right the other way', () => {
    const left = ask({ toleranceLeft: 4, toleranceRight: 0 })
    expect(left.within).toBe(true)
    expect(left.right).toBeLessThanOrEqual(0.005)
    const right = ask({ toleranceLeft: 0, toleranceRight: 4 })
    expect(right.within).toBe(true)
    expect(right.left).toBeLessThanOrEqual(0.005)
  })
})

// A Verschwenkung: right R 600, a straight of 30 m, left R 600 — the two straights parallel.
const reverse = (between) => {
  const out = []
  let [e, n] = start
  let b = 90
  const rad = (d) => d * Math.PI / 180
  const straight = (l) => {
    const end = [e + l * Math.sin(rad(b)), n + l * Math.cos(rad(b))]
    out.push(plain({ elementType: 'straight', startNode: [e, n], endNode: end, bearing: b, length: l }));
    [e, n] = end
  }
  // Signed: + right, − left; the centre on the side the arc turns to.
  const arc = (l, r) => {
    const c = [e + r * Math.cos(rad(b)), n - r * Math.sin(rad(b))]
    const nb = b + (l / r) * 180 / Math.PI
    const end = [c[0] - r * Math.cos(rad(nb)), c[1] + r * Math.sin(rad(nb))]
    out.push(plain({ elementType: 'arc', startNode: [e, n], endNode: end, bearing: b, endBearing: nb, length: l, radius: r }))
    b = nb;
    [e, n] = end
  }
  straight(50); straight(200); arc(150, 600)
  if (between > 0) straight(between)
  arc(150, -600); straight(200); straight(50)
  const list = reconstructElements(out, EPSG)
  return { id: 'r', name: 'r', epsg: EPSG, elements: list, coordinates: rebuildCoords(list) }
}

describe.skipIf(!built)('reverse curves between two parallel straights', () => {
  const rtrack = reverse(30)
  const range = reconnectRange(rtrack, 1, rtrack.elements.length - 2)
  const s = { ...stretchDefaults(rtrack, range), tolerance: 0.05, transitionType: 'clothoid', speed: 60 }
  s.arcs = s.arcs.map(a => ({ ...a, cant: 0 }))
  const picks = [reconnectPick(rtrack, range.dep.idx, 'end', false), reconnectPick(rtrack, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = reconnectRequest(picks, axisPoints(rtrack, first, last), s)
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)

  it('offers the arcs with radii signed as they turn, and the straight between free from its old length', () => {
    expect(s.arcs.map(a => [a.rMin, a.rMax])).toEqual([[480, 750], [-480, -750]])
    expect(s.gaps).toEqual([null, null, null])
    expect(s.gapLengths.map(Math.round)).toEqual([0, 30, 0])
    expect(req.gaps).toEqual([null, null, null])
  })

  it('holds the straight between at 0 where the old arcs met', () => {
    const met = reverse(0)
    expect(stretchDefaults(met, reconnectRange(met, 1, met.elements.length - 2)).gaps).toEqual([null, 0, null])
  })

  it('finds them again, signed, with the straight between, and writes one valid track', () => {
    const info = read.solutions[0].reconnect
    expect(info.arcs.map(a => Math.round(a.radius / 10) * 10)).toEqual([600, -600])
    expect(Math.abs(info.transitions[1].gap - 30)).toBeLessThan(1)
    expect(info.within && info.placed).toBe(true)
    const { track: out } = buildReconnect({ track: rtrack, range, solution: read.solutions[0], speed: 60 })
    expectValidTrack(out)
    expect(out.elements.map(el => el.elementType)).toEqual(['straight', 'straight', 'arc', 'straight', 'arc', 'straight', 'straight'])
    expect(out.elements.filter(el => el.elementType === 'arc').map(a => Math.sign(a.radius))).toEqual([1, -1])
  })
})

describe.skipIf(!built)('two clothoids meeting between reverse curves (LP.UB.10)', () => {
  const met = reverse(0)
  const range = reconnectRange(met, 1, met.elements.length - 2)
  const d = stretchDefaults(met, range)
  const s = {
    ...d, tolerance: 1, transitionType: 'clothoid', speed: 60, transitions: ['regular', 'regular', 'regular'],
    transitionForms: ['clothoid', 'clothoid', 'clothoid'], arcs: d.arcs.map(a => ({ ...a, cant: 60 })),
  }
  const picks = [reconnectPick(met, range.dep.idx, 'end', false), reconnectPick(met, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = reconnectRequest(picks, axisPoints(met, first, last), s)
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)

  it('lays them as a Gleisschere and writes its cants, which the rules take', () => {
    expect(s.gaps).toEqual([null, 0, null])
    const joint = read.solutions[0].reconnect.transitions[1]
    expect(joint.lengthIn).toBeCloseTo(joint.length, 2)
    expect(joint.scissor).toBe(30)
    const { track: out } = buildReconnect({ track: met, range, solution: read.solutions[0], speed: 60 })
    expectValidTrack(out)
    const ramps = out.elements.filter(el => el.cantStart != null)
    expect(ramps.map(el => [el.cantStart, el.cantEnd].map(Math.round))).toEqual([[60, 30], [-30, -60]])
    const errors = checkTrack(out.elements).boundaries.flatMap(b => b.results.filter(r => r.severity === 'error').map(r => r.id))
    expect(errors).toEqual([])
  })
})
