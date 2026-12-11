import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { SLEEPER_CLEARANCE, sleeperMask } from './model'

// A sleeper 2.6 m long (x), 0.3 m wide (y), 0.2 m high (z), turned 30° about the vertical.
const turn = Math.PI / 6
const along = [Math.cos(turn), Math.sin(turn), 0], across = [-Math.sin(turn), Math.cos(turn), 0]
const sleeper = { o: [10, 20, 100], x: along.map(v => 2.6 * v), y: across.map(v => 0.3 * v), z: [0, 0, 0.2] }
/** A point at `a` along, `c` across and `h` up from the sleeper's corner. */
const at = (a, c, h) => [0, 1, 2].map(i => sleeper.o[i] + a * along[i] + c * across[i] + [0, 0, h][i])

describe('the points left out at the sleepers', () => {
  const mask = sleeperMask([sleeper])
  it('reaches 40 cm to the side and 2 m above and below', () => {
    expect(SLEEPER_CLEARANCE).toEqual({ side: 0.4, height: 2 })
    expect(mask.near(...at(1.3, 0.15, 0.1))).toBe(true)        // in it
    expect(mask.near(...at(1.3, -0.39, 0.1))).toBe(true)       // beside its edge
    expect(mask.near(...at(1.3, -0.41, 0.1))).toBe(false)
    expect(mask.near(...at(2.99, 0.15, 0.1))).toBe(true)       // beyond its end
    expect(mask.near(...at(3.01, 0.15, 0.1))).toBe(false)
    expect(mask.near(...at(1.3, 0.15, 2.19))).toBe(true)       // above: 1.99 m over its top
    expect(mask.near(...at(1.3, 0.15, 2.21))).toBe(false)
    expect(mask.near(...at(1.3, 0.15, -1.99))).toBe(true)      // below
    expect(mask.near(...at(1.3, 0.15, -2.01))).toBe(false)
    expect(mask.near(...at(1.3, -0.39, 1.9))).toBe(true)       // beside and above at once
  })
  it('rounds the corners of its footprint', () => {
    const d = 0.4 / Math.SQRT2
    expect(mask.near(...at(-d + 0.01, -d + 0.01, 0.1))).toBe(true)
    expect(mask.near(...at(-0.35, -0.35, 0.1))).toBe(false)
  })
  it('answers for a tile through its matrix', () => {
    const m = new THREE.Matrix4().makeTranslation(...sleeper.o)
    const pts = new Float32Array([...at(1.3, -0.39, 0.1), ...at(1.3, 0.15, 2.5)].map((v, i) => v - sleeper.o[i % 3]))
    expect(Array.from(mask.of(pts, 2, m))).toEqual([1, 0])
  })
})
