import { describe, it, expect } from 'vitest'
import { speedFeatures } from './speedsOnMap'
import { speedScale } from '@rail-across/plan/colors'

// A straight track along the x axis, a station s at [s, 0].
const pointAt = (s) => (s >= 0 && s <= 1000 ? [s, 0] : null)

describe('speedFeatures', () => {
  const { lines, labels } = speedFeatures([
    { from: 0, to: 300, v: 70 }, { from: 300, to: 340, v: 0 }, { from: 340, to: 1000, v: 80 },
  ], pointAt)

  it('draws each run with a speed as a line over its stretch, in its colour', () => {
    expect(lines.features.map(f => f.properties.speed)).toEqual([70, 80])
    const [a, b] = lines.features.map(f => f.geometry.coordinates)
    expect(a[0]).toEqual([0, 0])
    expect(a[a.length - 1]).toEqual([300, 0])
    expect(b[0]).toEqual([340, 0])
    expect(b[b.length - 1]).toEqual([1000, 0])
    // The two speeds of the track: the slower blue, the faster red.
    expect(lines.features.map(f => f.properties.color)).toEqual([speedScale([70, 80])(70), speedScale([70, 80])(80)])
    expect(lines.features[0].properties.color).toBe('#1c5fd6')
    expect(lines.features[1].properties.color).toBe('#d7261e')
  })

  it('labels each run once, at its middle', () => {
    expect(labels.features.map(f => [f.properties.label, f.geometry.coordinates])).toEqual([
      ['70 km/h', [150, 0]], ['80 km/h', [670, 0]],
    ])
  })
})
