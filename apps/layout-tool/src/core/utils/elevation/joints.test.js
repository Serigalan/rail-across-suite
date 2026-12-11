import { describe, it, expect } from 'vitest'
import { jointFindingCount, trackJoints } from './joints'

// Two tracks joined end to end, a from 0 to 100 m east, b on to 200 m.
const straight = (id, e0, e1, heights, extra = {}) => ({
  id, name: id, epsg: 25832, heights, ...extra,
  elements: [{ elementType: 'straight', length: e1 - e0, bearing: 90, startNode: [500000 + e0, 5700000], endNode: [500000 + e1, 5700000] }],
})

describe('a gradient\'s ends and its joints (decision 0019)', () => {
  it('gives the angle at both ends and finds a joint apart in height and gradient', () => {
    const a = straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 101 }])
    const b = straight('b', 100, 200, [{ station: 0, z: 101.002 }, { station: 100, z: 101.002 }])
    const ends = trackJoints({ tracks: [a, b] }, a)
    expect(ends.map(e => e.end)).toEqual(['BEGIN', 'END'])
    expect(ends[0].angle).toBeCloseTo(0.572939, 5)
    expect(ends[0].joints).toEqual([])
    const j = ends[1].joints[0]
    expect(j).toMatchObject({ trackId: 'b', endpoint: 'BEGIN', heightOff: true, gradeOff: true })
    expect(j.ds).toBeCloseTo(-10, 6)
    expect(jointFindingCount(ends)).toBe(2)
  })

  it('wants a marked change of more than 1 ‰ rounded, within the stretches either side', () => {
    const marked = (rv) => ({ kink: true, ...(rv ? { rv } : {}) })
    const a = (rv) => straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 101, ...marked(rv) }])
    const b = (rv) => straight('b', 100, 200, [{ station: 0, z: 101, ...marked(rv) }, { station: 100, z: 101 }])
    // 10 ‰ change, no curve: HP.AR.01 an error.
    let j = trackJoints({ tracks: [a(), b()] }, a()).at(-1).joints[0]
    expect(j).toMatchObject({ kink: true, gradeOff: false, fits: true })
    expect(j.curve.severity).toBe('error')
    // R 5000: tangent 25 m, within both stretches.
    j = trackJoints({ tracks: [a(5000), b(5000)] }, a(5000)).at(-1).joints[0]
    expect(j.curve.severity).toBe('ok')
    expect(j.tangent).toBeCloseTo(25, 9)
    // R 30000: tangent 150 m, beyond the 100 m either side.
    j = trackJoints({ tracks: [a(30000), b(30000)] }, a(30000)).at(-1).joints[0]
    expect(j.fits).toBe(false)
  })

  it('lets a change of up to 4.5 ‰ go unrounded on a siding', () => {
    const a = straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 100.3, kink: true }], { trackUse: 'siding' })
    const b = straight('b', 100, 200, [{ station: 0, z: 100.3, kink: true }, { station: 100, z: 100.3 }])
    const j = trackJoints({ tracks: [a, b] }, a).at(-1).joints[0]
    expect(j.ds).toBeCloseTo(-3, 6)
    expect(j.curve).toEqual({ severity: 'ok', free: 4.5 })
  })

  it('finds an angle stated off the heights, and curves either side running into each other over the joint', () => {
    const a = straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 60, z: 100, rv: 10000 }, { station: 100, z: 100.4, angle: 0.3 }])
    const b = straight('b', 100, 200, [{ station: 0, z: 100.4 }, { station: 20, z: 100.6, rv: 10000 }, { station: 100, z: 100.6 }])
    const ends = trackJoints({ tracks: [a, b] }, a)
    // 10 ‰ is 0.573°, not 0.3°: 40 m back that is some 19 cm.
    expect(ends[1].angleOff).toBe(true)
    // The curves at 60 m on a (T 50 m) and 20 m on b (T 50 m) need 100 m; the two points lie 60 m apart.
    const j = ends[1].joints[0]
    expect(j.next).toMatchObject({ distance: 20, rv: 10000 })
    expect(j.next.tangent).toBeCloseTo(50, 6)
    expect(j.next.over).toBeCloseTo(30, 6)
    expect(j.overlap).toBe(true)
    // The angle stated sets the end: 0.3° against b's 10 ‰ is a gradient apart as well.
    expect(j.gradeOff).toBe(true)
    expect(jointFindingCount(ends)).toBe(3)
  })

  it('at a turnout\'s toe holds the main route to the gradient and the branch to the height alone', () => {
    const a = straight('a', 0, 100, [{ station: 0, z: 100 }, { station: 100, z: 101 }])
    const m = straight('m', 100, 200, [{ station: 0, z: 101 }, { station: 100, z: 102 }])
    const b = { ...straight('b', 100, 200, [{ station: 0, z: 101 }, { station: 100, z: 101 }]),
      elements: [{ elementType: 'straight', length: 100, bearing: 80, startNode: [500100, 5700000], endNode: [500198, 5700017] }] }
    const w = { switchId: 'w', name: 'W1', kind: 'switch', ports: {
      A: { trackId: 'a', endpoint: 'END' }, B1: { trackId: 'b', endpoint: 'BEGIN' }, B2: { trackId: 'm', endpoint: 'BEGIN' } } }
    const joints = trackJoints({ tracks: [a, m, b], switches: [w] }, a)[1].joints
    expect(joints.find(j => j.trackId === 'm')).toMatchObject({ through: true, switchName: 'W1', gradeOff: false, heightOff: false })
    expect(joints.find(j => j.trackId === 'b')).toMatchObject({ through: false, gradeOff: false, heightOff: false, change: null })
  })
})
