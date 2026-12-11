import { describe, it, expect } from 'vitest'
import { catenaryPlanExtra, voltageText } from './planSheet.js'

const t = (key) => key
// A sheet on which every track runs to the right along y = 50, 1 mm a metre.
const ctx = {
  mmPerM: 1,
  at: (trackId, station) => (trackId === 'a' ? { x: station, y: 50, angle: 0 } : null),
  along: (trackId, from, to) => (trackId === 'a' ? [[from, 50], [to, 50]] : []),
}
const domain = {
  fields: {},
  collections: {
    contactWires: [], suspensionPoints: [],
    masts: [{ id: 'm1', kind: 'cantilever', at: { anchor: 'station', trackId: 'a', station: 30, side: 'left', offset: 3.2 } }],
    sectionInsulators: [{ id: 'i1', kind: 'neutralSection', at: { anchor: 'station', trackId: 'a', station: 70 } }],
  },
}
const stretches = [{ contactWireId: 'w', trackId: 'a', startStation: 0, endStation: 100, voltage: '15000V' }]

describe('the electrification on a sheet of the plan', () => {
  it('writes a voltage as a plan does', () => {
    expect(voltageText('15000V')).toBe('15 kV')
    expect(voltageText('1500V')).toBe('1,5 kV')
    expect(voltageText('750V')).toBe('750 V')
  })

  it('draws a wire in its voltage\'s colour with its voltage once, the mast on its side, the insulator across the track', () => {
    const items = catenaryPlanExtra(domain, stretches, t).draw({ wires: true, masts: true, insulators: true })(ctx)
    expect(items.some(it => it.type === 'path' && it.stroke === '#d6336c')).toBe(true)
    expect(items.filter(it => it.type === 'text').map(it => it.parts[0].t)).toEqual(['15 kV'])
    // Left of the stationing — above the axis on this sheet.
    const mast = items.find(it => it.type === 'path' && it.fill)
    expect(Math.max(...mast.d.filter(c => c[0] !== 'Z').map(c => c[2]))).toBeLessThan(50)
    expect(catenaryPlanExtra(domain, stretches, t).draw({ wires: false, masts: false, insulators: false })(ctx)).toEqual([])
  })
})
