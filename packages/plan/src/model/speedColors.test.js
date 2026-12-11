import { describe, it, expect } from 'vitest'
import { gradientColor, speedScale } from './speedColors'

describe('the colours of the speeds', () => {
  it('run blue, green, yellow, red', () => {
    expect(gradientColor(0)).toBe('#1c5fd6')
    expect(gradientColor(1 / 3)).toBe('#2e9e3a')
    expect(gradientColor(2 / 3)).toBe('#f2c200')
    expect(gradientColor(1)).toBe('#d7261e')
  })

  it('are laid over the speeds shown: 60, 70 and 80 km/h three colours plainly apart, the slowest blue, the fastest red', () => {
    const color = speedScale([80, 60, 70, 70])
    expect(color(60)).toBe('#1c5fd6')
    expect(color(80)).toBe('#d7261e')
    expect(color(70)).toBe(gradientColor(0.5))
    expect(new Set([60, 70, 80].map(color)).size).toBe(3)
  })

  it('keep speeds far apart in order and near ones apart as well', () => {
    const color = speedScale([60, 70, 160, 300])
    expect([60, 70, 160, 300].map(color)).toEqual([0, 1 / 3, 2 / 3, 1].map(gradientColor))
    // One alone is green; a speed between two of them between their colours.
    expect(speedScale([100])(100)).toBe('#2e9e3a')
    expect(color(65)).toBe(gradientColor(1 / 6))
  })
})
