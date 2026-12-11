import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { tracks, switches, platforms } from '@rail-across/core/test/schematicFixture.js'
import { SchematicNet, fitView, useSchematicNet } from './index.js'

function Net({ endMarks = [] }) {
  const net = useSchematicNet({ tracks, switches, platforms, endMarks })
  return <svg><SchematicNet net={net} isSwitchSelected={(id) => id === 'W1'} /></svg>
}

describe('the schematic view of a net', () => {
  it('draws the tracks, the switches with their numbers, the platform and a buffer stop', () => {
    const svg = renderToStaticMarkup(<Net endMarks={[{ id: 'b', kind: 'buffer_stop', type: 4, brakeLength: 4, trackId: 'S', endpoint: 'END' }]} />)
    expect(svg.match(/class="schema-track"/g).length).toBeGreaterThan(3)
    expect(svg).toContain('class="schema-wedge"')
    expect(svg).toContain('class="schema-platform"')
    expect(svg).toContain('class="schema-buffer"')
    expect(svg).toMatch(/schema-switch[^"]* is-selected/)
  })

  it('fits a stretch of the strip and all its lanes into a box', () => {
    const v = fitView({ w: 1000, h: 400 }, [0, 100], 52, { padX: 0, padY: 0 })
    expect(v.z).toBeCloseTo(400 / 156)
    expect(v.tx + 50 * v.z).toBeCloseTo(500)
    expect(v.ty).toBe(200)
    expect(fitView({ w: 1000, h: 400 }, [0, 10000], 0, { padX: 0, padY: 0 }).z).toBeCloseTo(0.1)
  })
})
