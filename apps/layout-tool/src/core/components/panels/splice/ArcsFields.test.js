import { describe, expect, it } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { inGerman } from '../../../test/i18n'
import ArcsFields from './ArcsFields'

// The arcs between two straights as the panel shows them (decision 0024):
// radii with their sign, the straight between reverse arcs where there is one.

const render = (arcs, gaps) => renderToStaticMarkup(inGerman(createElement(ArcsFields, {
  arcs, transitions: arcs.map(() => 'regular').concat('regular'), forms: null, gaps, onChange: () => {},
})))

describe('the arcs laid between two straights', () => {
  it('show each radius with its sign and the way the arc turns', () => {
    const html = render([{ rMin: 480, rMax: 750 }, { rMin: -480, rMax: -750 }], [null, 0, null])
    expect(html).toContain('value="-480"')
    expect(html).toContain('value="750"')
    expect(html).toContain('Rechtsbogen')
    expect(html).toContain('Linksbogen')
  })

  it('offer the straight between only where two arcs turn opposite ways, 0 m kept as 0', () => {
    const reverse = render([{ rMin: 480, rMax: 750 }, { rMin: -480, rMax: -750 }], [null, 0, null])
    expect(reverse.match(/Zwischengerade \[m\]/g)).toHaveLength(1)
    expect(reverse).toMatch(/Zwischengerade \[m\]<\/label><input[^>]*value="0"/)
    const compound = render([{ rMin: 480, rMax: 750 }, { rMin: 300, rMax: 500 }], [null, null, null])
    expect(compound).not.toContain('Zwischengerade [m]')
  })
})
