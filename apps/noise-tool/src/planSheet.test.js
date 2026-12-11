import { describe, it, expect } from 'vitest'
import { noisePlanExtra } from './planSheet.js'

const t = (key) => key
const ctx = { comma: true, toPage: (e, n) => [e - 1000, 2000 - n] }
const domain = {
  collections: {
    receivers: [
      { id: 'r1', use: 'detachedHouse', position: [1010, 1990], epsg: 25832 },
      { id: 'r2', use: 'commercial', position: [1020, 1980], epsg: 25833 },
    ],
  },
}

describe('the receivers on a sheet of the plan', () => {
  it('draws a receiver in the tracks\' plane where it stands, named, with its levels once computed', () => {
    const levels = new Map([['r1', { day: 55.24, night: 47.0 }]])
    const items = noisePlanExtra(domain, { epsg: 25832, levels, name: (r) => r.id, t })
      .draw({ receivers: true, levels: true })(ctx)
    const label = items.find(it => it.type === 'text')
    expect(label.parts.map(p => p.t).join('')).toBe('r1  period_day 55,2 · period_night 47,0 dB(A)')
    // One in another plane is not drawn.
    expect(items.filter(it => it.type === 'text')).toHaveLength(1)
    expect(items.find(it => it.type === 'path').fill).toBe('#1c7ed6')
  })

  it('draws nothing where the receivers are off', () => {
    expect(noisePlanExtra(domain, { epsg: 25832, name: (r) => r.id, t }).draw({ receivers: false, levels: true })(ctx)).toEqual([])
  })
})
