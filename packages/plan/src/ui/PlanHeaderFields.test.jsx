import { describe, it, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import PlanHeaderFields from './PlanHeaderFields.jsx'
import { normalizeHeader } from '../model'
import { planTexts } from './texts'

describe('the head’s fields', () => {
  const { t } = planTexts('de')
  const html = (brand) => renderToStaticMarkup(
    <PlanHeaderFields simple header={{ ...normalizeHeader(null), brand }} onChange={() => {}} t={t} />)

  it('ask for the logo’s height once there is a logo, the name’s capitals its placeholder', () => {
    expect(html({ name: 'DB', logo: null })).not.toContain('Höhe des Logos')
    const with6 = html({ name: 'DB', logo: { dataUrl: 'data:image/png;base64,AA', w: 3, h: 1 }, logoHeight: 6 })
    expect(with6).toContain('Höhe des Logos [mm]')
    expect(with6).toMatch(/type="number"[^>]*value="6"/)
    expect(with6).toContain('placeholder="3,3"')
    expect(with6).toContain('min="1"')
    expect(with6).toContain('max="9"')
  })

  it('offer to leave the name out once there is a logo, and say what an empty name does', () => {
    const logo = { dataUrl: 'data:image/png;base64,AA', w: 3, h: 1 }
    const none = html({ name: '', logo: null })
    expect(none).toContain('placeholder="leer: Rail-Across-Suite"')
    expect(none).not.toContain('Kein Name')
    const withLogo = html({ name: '', logo })
    expect(withLogo).toContain('placeholder="leer: nur das Logo"')
    expect(withLogo).toContain('Kein Name – nur das Logo')
    const left = html({ name: 'DB', logo, noName: true })
    expect(left).toMatch(/type="checkbox" checked=""/)
    expect(left).toMatch(/<input type="text" disabled=""[^>]*value="DB"/)
  })

  it('switch the EPSG code on and off, in the simple and the full block', () => {
    const at = (over, simple) => renderToStaticMarkup(
      <PlanHeaderFields simple={simple} header={{ ...normalizeHeader(null), ...over }} onChange={() => {}} t={t} />)
    expect(at({}, true)).toMatch(/<input type="checkbox" checked=""\/><span>EPSG-Code angeben/)
    expect(at({ showEpsg: false }, true)).toMatch(/<input type="checkbox"\/><span>EPSG-Code angeben/)
    expect(at({ style: 'full' }, false)).toContain('EPSG-Code angeben')
  })
})
