import { describe, it, expect } from 'vitest'
import { signallingPlanExtra } from './planSheet.js'
import { emptyDomain } from '../model/domain.js'

const t = (key) => key
// A sheet on which every track runs to the right along y = 50, 1 mm a metre.
const ctx = { mmPerM: 1, at: (trackId, station) => (trackId === 'a' ? { x: station, y: 50, angle: 0 } : null) }
const domainWith = (collections) => {
  const d = emptyDomain()
  return { ...d, collections: { ...d.collections, ...collections } }
}
const mainSignal = {
  id: 's1', name: 'A', at: { anchor: 'station', trackId: 'a', station: 100, direction: 'up', side: 'right', offset: 3.5 },
  logicalSignals: [{ type: 'main', frames: [{ kind: 'screen', aspects: [{ aspect: 'Hp_0' }] }] }],
}

describe('the signalling on a sheet of the plan', () => {
  it('offers its objects to show, all of them on at first', () => {
    const extra = signallingPlanExtra(domainWith({}), t)
    expect(extra.content.map(c => c.key)).toEqual(['signals', 'names', 'detection', 'balises'])
  })

  it('draws a signal on its side, its screen ahead, its name beside it', () => {
    const items = signallingPlanExtra(domainWith({ signals: [mainSignal] }), t)
      .draw({ signals: true, names: true, detection: true, balises: true })(ctx)
    const name = items.find(it => it.type === 'text')
    expect(name.parts[0].t).toBe('A')
    // On the right of the stationing — below the axis on this sheet —, at least its offset off it.
    expect(name.y).toBeGreaterThan(53.5)
    const screen = items.find(it => it.type === 'path' && it.fill)
    expect(screen.fill).toBe('#c0392b')
    const xs = screen.d.filter(c => c[0] !== 'Z').map(c => c.at(-2))
    expect(Math.min(...xs)).toBeGreaterThan(100)
  })

  it('draws train detection and balises on their tracks, nothing off the net, and what is switched off not at all', () => {
    const domain = domainWith({
      signals: [mainSignal, { ...mainSignal, id: 's2', at: { ...mainSignal.at, trackId: 'gone' } }],
      detectionPoints: [{ id: 'd1', at: { anchor: 'station', trackId: 'a', station: 40 } }],
      balises: [{ id: 'b1', system: 'etcs', at: { anchor: 'station', trackId: 'a', station: 60 } }],
    })
    const extra = signallingPlanExtra(domain, t)
    const all = extra.draw({ signals: true, names: false, detection: true, balises: true })(ctx)
    expect(all.filter(it => it.type === 'text')).toEqual([])
    expect(all.some(it => it.fill === '#e2a600')).toBe(true)
    const none = extra.draw({ signals: false, names: true, detection: false, balises: false })(ctx)
    expect(none).toEqual([])
  })
})
