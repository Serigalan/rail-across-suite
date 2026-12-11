import { describe, it, expect } from 'vitest'
import { angleBetween, describePlane, distanceToPlane, planeAxes, planeDistance, planeQuad } from './planes'

const unit = (v) => { const l = Math.hypot(...v); return v.map(x => x / l) }
// A ramp of 4 % falling toward east (100 gon): its normal leans east.
const ramp = { normal: unit([0.04, 0, 1]), centroid: [500010, 5700020, 100], extent: [3, 2], count: 1234, rms: 0.0021 }
const wall = { normal: [0, 1, 0], centroid: [500000, 5700025, 101], extent: [4, 2.5], count: 800, rms: 0.003 }
const floor = { normal: [0, 0, 1], centroid: [500000, 5700000, 99.5], extent: [2, 2], count: 500, rms: 0.001 }

describe('planes as a surveyor reads them', () => {
  it('says the tilt in degrees and per cent and the bearing it falls toward', () => {
    const d = describePlane(ramp)
    expect(d.slope).toBeCloseTo(4, 6)
    expect(d.tilt).toBeCloseTo(Math.atan(0.04) * 180 / Math.PI, 9)
    expect(d.toward).toBeCloseTo(100, 6)
    expect(d.upright).toBe(false)
    // A wall: upright, facing north (0 gon), no slope.
    expect(describePlane(wall)).toMatchObject({ upright: true, slope: null, toward: 0 })
    expect(describePlane(floor)).toMatchObject({ tilt: 0, toward: null })
  })
  it('measures angles between planes and distances from them', () => {
    expect(angleBetween(wall, floor)).toBeCloseTo(90, 9)
    expect(angleBetween(ramp, floor)).toBeCloseTo(Math.atan(0.04) * 180 / Math.PI, 9)
    expect(angleBetween(floor, { ...floor, normal: [0, 0, -1] })).toBe(0)
    expect(distanceToPlane([500003, 5700001, 100.25], floor)).toBeCloseTo(0.75, 9)
    expect(distanceToPlane([500000, 5700024, 0], wall)).toBeCloseTo(-1, 9)
  })
  it('draws a plane as the rectangle of its points, along its strike and dip', () => {
    const { strike, dip } = planeAxes(ramp.normal)
    expect(strike).toEqual([0, 1, 0].map((x, i) => (i === 1 ? 1 : x * 0)))
    expect(Math.abs(dip[2])).toBeGreaterThan(0.03)
    const q = planeQuad(ramp)
    expect(q).toHaveLength(4)
    for (const c of q) expect(distanceToPlane(c, ramp)).toBeCloseTo(0, 9)
    expect(Math.hypot(...[0, 1, 2].map(i => q[1][i] - q[0][i]))).toBeCloseTo(3, 9)
    expect(Math.hypot(...[0, 1, 2].map(i => q[2][i] - q[1][i]))).toBeCloseTo(2, 9)
    // A level plane is measured east and north.
    expect(planeAxes([0, 0, 1]).strike).toEqual([1, 0, 0])
  })
  it('measures the mean distance square between two planes over their own points only', () => {
    // Points of a plane as offsets from its centroid, on a grid `half` either side.
    const grid = (plane, half, z = () => 0) => {
      const { strike, dip } = planeAxes(plane.normal)
      const out = []
      for (let u = -half; u <= half + 1e-9; u += 0.25) {
        for (let v = -half; v <= half + 1e-9; v += 0.25) out.push(...[0, 1, 2].map(i => u * strike[i] + v * dip[i] + z(u, v) * plane.normal[i]))
      }
      return { ...plane, points: new Float32Array(out) }
    }
    // A platform 0.76 m above the rail head, found 3 m away: parallel, the distance everywhere the same.
    const rail = grid({ normal: [0, 0, 1], centroid: [500000, 5700000, 100] }, 1)
    const platform = grid({ normal: [0, 0, 1], centroid: [500003, 5700000, 100.76] }, 1)
    const d = planeDistance(rail, platform)
    expect(d.mean).toBeCloseTo(0.76, 6)
    expect(d.min).toBeCloseTo(0.76, 6)
    expect(d.max).toBeCloseTo(0.76, 6)
    expect(d.ab).toBeCloseTo(0.76, 9)
    expect(d.ba).toBeCloseTo(-0.76, 9)
    expect(d.foot).toEqual([500003, 5700000, 100])
    // Normals the other way round change nothing.
    expect(planeDistance({ ...rail, normal: [0, 0, -1] }, platform).mean).toBeCloseTo(0.76, 6)
    // Tilted by 2 %: the distance spreads over the points, its mean stays the centroid's.
    const tilted = grid({ normal: unit([0.02, 0, 1]), centroid: [500000, 5700000, 101] }, 2)
    const t = planeDistance(rail, tilted)
    expect(t.max - t.min).toBeGreaterThan(0.07)
    expect(t.ab).toBeCloseTo(1, 6)
    expect(t.mean).toBeGreaterThan(0.99)
    expect(t.mean).toBeLessThan(1.01)
    expect(planeDistance(rail, { ...platform, points: null })).toBeNull()
  })
})
