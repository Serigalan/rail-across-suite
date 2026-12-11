import { beforeAll, describe, it, expect } from 'vitest'
import {
  axisPoints, buildReconnect, reconnectFromAnswer, reconnectPick, reconnectRange, reconnectRequest, replacedSpan, stretchDefaults,
} from '@rail-across/core/commands'
import { reconstructElements } from '@rail-across/core/src/geometry/elementReconstruct.js'
import { rebuildCoords } from '@rail-across/core/track'
import { expectValidTrack } from '@rail-across/core/test/chainInvariants.js'
import { built, optimizer } from '../../test/optimizerModule'
import { runReconnectVariants } from './reconnectVariants'

// Bestehende Elemente neu verbinden by variants (decision 0029), the whole way
// the panel goes: the two straights clicked, the request, the stages computed
// (here one after the other in place of the workers), the three answered, one
// written back.

const EPSG = 25832
const plain = (el) => ({ ...el, speed: 80, cant: 0 })
// Straight, an arc R 800 of 300 m without transitions, straight — heading east.
const elements = (() => {
  const out = []
  let [e, n] = [500000, 5600000]
  let b = 90
  const straight = (l) => {
    const end = [e + l * Math.sin(b * Math.PI / 180), n + l * Math.cos(b * Math.PI / 180)]
    out.push(plain({ elementType: 'straight', startNode: [e, n], endNode: end, bearing: b, length: l }));
    [e, n] = end
  }
  const arc = (l, r) => {
    const t = l / r
    const c = [e + r * Math.cos(b * Math.PI / 180), n - r * Math.sin(b * Math.PI / 180)]
    const a0 = Math.atan2(e - c[0], n - c[1])
    const end = [c[0] + r * Math.sin(a0 + t), c[1] + r * Math.cos(a0 + t)]
    out.push(plain({ elementType: 'arc', startNode: [e, n], endNode: end, bearing: b, endBearing: b + t * 180 / Math.PI, length: l, radius: r }))
    b += t * 180 / Math.PI;
    [e, n] = end
  }
  straight(50); straight(200); arc(300, 800); straight(200); straight(50)
  return out
})()
const els = reconstructElements(elements, EPSG)
const track = { id: 't', name: 't', epsg: EPSG, elements: els, coordinates: rebuildCoords(els) }

describe.skipIf(!built)('of many variants the fastest, the closest and a compromise', () => {
  const range = reconnectRange(track, 1, 3)
  const s = { ...stretchDefaults(track, range), tolerance: 0.3, transitionType: 'clothoid', speed: 60 }
  const picks = [reconnectPick(track, range.dep.idx, 'end', false), reconnectPick(track, range.arr.idx, 'start', false)]
  const { first, last } = replacedSpan(range)
  const req = { ...reconnectRequest(picks, axisPoints(track, first, last), s), variants: { speedCap: 160 } }
  const stages = []
  // One request at a time, the event loop let go between them as between the workers' answers.
  const run = async (requests, { onDone } = {}) => {
    const out = []
    for (const [i, r] of requests.entries()) {
      await new Promise(resolve => setTimeout(resolve, 0))
      out.push(optimizer('reconnect_variants', r))
      onDone?.(i + 1, requests.length)
    }
    return out
  }
  let answer, read, ms
  beforeAll(async () => {
    const t0 = Date.now()
    answer = await runReconnectVariants(req, { count: 40, keep: 3, run, onProgress: (p) => stages.push(p.stage) })
    ms = Date.now() - t0
    read = reconnectFromAnswer(answer, picks, req)
  }, 120000)

  it('goes through the four stages and finds variants that keep to what is asked', () => {
    expect([...new Set(stages)]).toEqual(['sample', 'select', 'refine', 'pick'])
    expect(answer.stats.tried).toBe(40)
    expect(answer.stats.kept).toBeGreaterThan(0)
    expect(ms).toBeLessThan(60000)
  })

  it('answers the fastest first, each within the tolerance at a speed of at least the one asked for', () => {
    expect(read.solutions.length).toBeGreaterThan(0)
    expect(read.solutions[0].reconnect.role).toBe('fastest')
    for (const sol of read.solutions) {
      expect(sol.reconnect.within && sol.reconnect.placed).toBe(true)
      expect(sol.reconnect.speed).toBeGreaterThanOrEqual(60)
    }
    const speeds = read.solutions.map(sol => sol.reconnect.speed)
    expect(Math.max(...speeds)).toBe(speeds[0])
  })

  it('writes one valid track at the speed found, the straights kept as theirs', () => {
    const sol = read.solutions[0]
    const { track: out } = buildReconnect({ track, range, solution: sol, speed: sol.reconnect.speed })
    expectValidTrack(out)
    expect(out.elements[0]).toEqual(track.elements[0])
    expect(out.elements.at(-1)).toEqual(track.elements.at(-1))
    expect(out.elements.filter(el => el.elementType === 'arc').every(a => a.speed === sol.reconnect.speed)).toBe(true)
  })
})
