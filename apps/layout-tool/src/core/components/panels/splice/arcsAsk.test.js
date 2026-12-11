import { describe, expect, it } from 'vitest'
import { arcsProblem, arcSign, reverseJoint } from './arcsAsk'

describe('the arcs asked for', () => {
  const right = { rMin: 400, rMax: 800 }
  const left = { rMin: -400, rMax: -800 }

  it('take the sign of their radii as the way they turn', () => {
    expect(arcSign(right)).toBe(1)
    expect(arcSign(left)).toBe(-1)
    expect(reverseJoint([right, left], 1)).toBe(true)
    expect(reverseJoint([right, right], 1)).toBe(false)
    expect(reverseJoint([right, left], 0)).toBe(false)
  })

  it('need both radii of an arc of one sign, the larger in magnitude last', () => {
    expect(arcsProblem([right, left])).toBeNull()
    expect(arcsProblem([{ rMin: -400, rMax: 800 }])).toBe('reconnect_arcs_sign')
    expect(arcsProblem([{ rMin: -800, rMax: -400 }])).toBe('reconnect_arcs_range')
    expect(arcsProblem([{ rMin: 0, rMax: 400 }])).toBe('reconnect_arcs_range')
  })

  it('take a straight between reverse arcs of 0 m, but not below', () => {
    expect(arcsProblem([right, left], [null, 0, null])).toBeNull()
    expect(arcsProblem([right, left], [null, -1, null])).toBe('reconnect_arcs_gap')
    expect(arcsProblem([right, right], [null, -1, null])).toBeNull()
  })
})
