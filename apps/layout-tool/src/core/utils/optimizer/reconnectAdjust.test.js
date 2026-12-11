import { describe, it, expect } from 'vitest'
import {
  axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest, replacedSpan, stretchDefaults,
} from '@rail-across/core/commands'
import { reconstructElements } from '@rail-across/core/src/geometry/elementReconstruct.js'
import { rebuildCoords } from '@rail-across/core/track'
import { expectValidTrack } from '@rail-across/core/test/chainInvariants.js'
import { adjustDefaults, adjustedRange } from '../../components/panels/splice/adjustAsk'
import { built, optimizer } from '../../test/optimizerModule'

// Bestehende Elemente neu verbinden with the arcs beside the stretch adjusted
// ("Angrenzende Elemente anpassen"), the whole way the panel goes: the straight
// between two curves clicked, both arcs offered with the transitions beyond
// them, the request, the optimizer module's answer, the track written back.

const EPSG = 25832
const D = Math.PI / 180
// Straight, a curve R 650 and one R −900 with their transitions, a straight between and after — heading east.
const SPECS = [
  ['straight', 150], ['transition', 50, null, 650], ['arc', 200, 650], ['transition', 40, 650, null], ['straight', 100],
  ['transition', 40, null, -900], ['arc', 200, -900], ['transition', 50, -900, null], ['straight', 150],
]
const elements = (() => {
  let [e, n, b] = [500000, 5600000, 90]
  return SPECS.map(([type, length, r1 = null, r2 = r1]) => {
    // The heading along the element, the curvature linear from 1/r1 to 1/r2; the end by Simpson's rule.
    const k1 = r1 ? 1 / r1 : 0
    const k2 = (type === 'transition' ? r2 : r1) ? 1 / (type === 'transition' ? r2 : r1) : 0
    const head = (s) => b * D + k1 * s + (k2 - k1) * s * s / (2 * length)
    const steps = 20000
    let [se, sn] = [0, 0]
    for (let i = 0; i <= steps; i++) {
      const w = i === 0 || i === steps ? 1 : i % 2 ? 4 : 2
      se += w * Math.sin(head(i * length / steps)); sn += w * Math.cos(head(i * length / steps))
    }
    const end = [e + se * length / steps / 3, n + sn * length / steps / 3]
    const endBearing = ((head(length) / D) % 360 + 360) % 360
    const el = { elementType: type, startNode: [e, n], endNode: end, bearing: b, endBearing, length, speed: 80 }
    if (type === 'arc') Object.assign(el, { radius: r1, cant: Math.sign(r1) * 40 })
    if (type === 'transition') Object.assign(el, { transitionType: 'clothoid', r1, r2 })
    ;[e, n, b] = [end[0], end[1], endBearing]
    return el
  })
})()
const els = reconstructElements(elements, EPSG)
// Each side that may be adjusted switched on.
const switchedOn = (range) => Object.fromEntries(Object.entries(adjustDefaults(range)).map(([k, v]) => [k, v && { ...v, on: true }]))
const track = { id: 't', name: 't', epsg: EPSG, elements: els, coordinates: rebuildCoords(els) }

describe.skipIf(!built)('the arcs beside the stretch adjusted with it', () => {
  // The straight between the curves clicked: its transitions widen the stretch, the arcs are its neighbours.
  const range = reconnectRange(track, 4, 4)
  const used = adjustedRange(range, switchedOn(range))
  const picks = [
    reconnectPick(track, used.dep.idx, 'end', used.dep.fixed, used.dep.adjust),
    reconnectPick(track, used.arr.idx, 'start', used.arr.fixed, used.arr.adjust),
  ]
  const { first, last } = replacedSpan(used)
  const s = { ...stretchDefaults(track, range), tolerance: 0.05, speed: 80, radius: 0 }
  const req = reconnectRequest(picks, axisPoints(track, first, last), s)
  const read = reconnectFromAnswer(optimizer('reconnect', req), picks, req)

  it('offers both arcs, each with the transition beyond it, and takes those transitions along', () => {
    expect(range.dep).toMatchObject({ idx: 2, adjustable: { transition: 1, radius: 650 } })
    expect(range.arr).toMatchObject({ idx: 6, adjustable: { transition: 7, radius: -900 } })
    expect(used.dep.adjust).toEqual({ transition: 1, rMin: 520, rMax: 813 })
    expect({ first, last }).toEqual({ first: 1, last: 7 })
  })

  it('finds the old axis again, the arcs and the transitions beyond them as they were', () => {
    const info = read.solutions[0].reconnect
    expect(info.within).toBe(true)
    const [dep, arr] = info.adjusted
    expect(Math.abs(Math.abs(dep.radius) - 650)).toBeLessThanOrEqual(3)
    expect(Math.abs(Math.abs(arr.radius) - 900)).toBeLessThanOrEqual(5)
    expect(Math.abs(dep.transition - 50)).toBeLessThanOrEqual(2)
    expect(Math.abs(arr.transition - 50)).toBeLessThanOrEqual(2)
  })

  it('writes one valid track that starts and ends where the old one did, the transitions beyond the arcs written anew', () => {
    const sol = read.solutions[0]
    const { track: out } = buildReconnect({ track, range: used, solution: sol, speed: 80 })
    expectValidTrack(out)
    expect(out.elements[0]).toMatchObject({ elementType: 'straight', length: 150 })
    expect(out.elements[1]).toMatchObject({ elementType: 'transition', r1: null, speed: 80 })
    expect(out.elements[1].startNode[0]).toBeCloseTo(track.elements[1].startNode[0], 6)
    expect(Math.abs(out.elements[2].radius)).toBe(Math.abs(sol.reconnect.adjusted[0].radius))
    expect(out.elements[2].cant).toBe(40)
    const [e, n] = out.elements.at(-1).endNode
    expect(e).toBeCloseTo(track.elements.at(-1).endNode[0], 6)
    expect(n).toBeCloseTo(track.elements.at(-1).endNode[1], 6)
  })
})

describe.skipIf(!built)('between two straights the curve beyond one adjusted, so that the straight turns', () => {
  // The first straight and the straight between the curves clicked: the curve beyond the second may turn it.
  const range = reconnectRange(track, 0, 4)
  const values = switchedOn(range)
  const run = (v) => {
    const used = adjustedRange(range, v)
    const picks = [
      reconnectPick(track, used.dep.idx, 'end', false, used.dep.adjust ?? null),
      reconnectPick(track, used.arr.idx, 'start', false, used.arr.adjust ?? null),
    ]
    const { first, last } = replacedSpan(used)
    const s = { ...stretchDefaults(track, range), tolerance: 0.05, speed: 80, radius: 0 }
    const req = reconnectRequest(picks, axisPoints(track, first, last), s)
    return { used, picks, first, last, read: reconnectFromAnswer(optimizer('reconnect', req), picks, req) }
  }
  const arc = run(values)
  const only = run({ ...values, arr: { ...values.arr, mode: 'transition' } })

  it('offers the curve beyond the second straight — its transitions, its arc — and takes it along', () => {
    expect(range.straights).toBe(true)
    expect(range.dep.adjustable).toBeUndefined()
    expect(range.arr.adjustable).toEqual({ elements: [5, 6, 7], arc: 6, transition: 7, inner: 5, radius: -900 })
    expect({ first: arc.first, last: arc.last }).toEqual({ first: 0, last: 7 })
    expect(arc.picks[1].adjust).toMatchObject({ radius: -900, cant: 40, arcLength: 200, inner: { length: 40 }, transition: { length: 50 }, rMin: 720, rMax: 1125 })
    // Only the transition: the radius held where it is.
    expect(only.used.arr.adjust).toMatchObject({ rMin: 900, rMax: 900 })
  })

  it('finds the old axis again and writes one valid track, the curve beyond written anew', () => {
    const sol = arc.read.solutions[0]
    expect(sol.reconnect.within).toBe(true)
    const a = sol.reconnect.adjusted[1]
    expect(Math.abs(Math.abs(a.radius) - 900)).toBeLessThanOrEqual(5)
    expect(a.inner).toBeGreaterThan(0)
    const { track: out } = buildReconnect({ track, range: arc.used, solution: sol, speed: 80 })
    expectValidTrack(out)
    const [e, n] = out.elements.at(-1).endNode
    expect(e).toBeCloseTo(track.elements.at(-1).endNode[0], 6)
    expect(n).toBeCloseTo(track.elements.at(-1).endNode[1], 6)
    expect(out.elements.at(-2)).toMatchObject({ elementType: 'transition', r2: null })
  })

  it('with only the transition keeps the radius and the far transition', () => {
    const a = only.read.solutions[0].reconnect.adjusted[1]
    expect(Math.abs(a.radius)).toBe(900)
    expect(a.transition).toBe(50)
  })
})

describe('each side switched on on its own', () => {
  it('adjusts only the sides switched on', () => {
    const range = reconnectRange(track, 4, 4)
    const values = adjustDefaults(range)
    expect(values.dep.on).toBe(false)
    expect(adjustedRange(range, values).dep.adjust).toBeUndefined()
    const one = adjustedRange(range, { ...values, arr: { ...values.arr, on: true } })
    expect(one.dep.adjust).toBeUndefined()
    expect(one.arr.adjust).toMatchObject({ transition: 7 })
  })
})
