import { describe, it, expect } from 'vitest'
import { headerFilled, normalizeHeader } from './planHeader'

describe('how much of the title block is filled in', () => {
  it('counts for the compact block its head and who drew and who checked it', () => {
    const header = normalizeHeader(null)
    expect(headerFilled(header)).toEqual({ filled: 0, of: 3 })
    expect(headerFilled({ ...header, staff: { ...header.staff, drawn: { date: '', name: 'Wolf' } } })).toEqual({ filled: 1, of: 3 })
    expect(headerFilled({ ...header, brand: { name: 'Deutsche Bahn', logo: null } })).toEqual({ filled: 1, of: 3 })
  })

  it('counts for the full block range, subtitle, code, the parties, the sketch and the staff', () => {
    const header = { ...normalizeHeader(null), style: 'full', code: 'MS-1', parties: { ...normalizeHeader(null).parties, owner: { address: 'DB InfraGO', logo: null, signs: true } } }
    expect(headerFilled(header)).toEqual({ filled: 2, of: 11 })
  })
})

describe('the head of the compact block', () => {
  it('is the suite until an own name or logo is given, and is kept', () => {
    expect(normalizeHeader(null).brand).toEqual({ name: '', logo: null, logoHeight: null, noName: false })
    expect(normalizeHeader({ brand: { name: 'Deutsche Bahn' } }).brand).toEqual({ name: 'Deutsche Bahn', logo: null, logoHeight: null, noName: false })
    expect(normalizeHeader({ brand: { name: 'DB', logoHeight: 6 } }).brand.logoHeight).toBe(6)
  })
})

describe('the EPSG codes', () => {
  it('are stated until switched off, and kept so', () => {
    expect(normalizeHeader(null).showEpsg).toBe(true)
    expect(normalizeHeader({ showEpsg: false }).showEpsg).toBe(false)
    expect(normalizeHeader({ showEpsg: 'x' }).showEpsg).toBe(true)
  })
})

describe('the compact block\'s rows', () => {
  it('are empty — their presets — until written, and kept as written', () => {
    expect(normalizeHeader(null).lines).toEqual(['', '', ''])
    expect(normalizeHeader({ lines: ['Ausbau', undefined, 'km {range}'] }).lines).toEqual(['Ausbau', '', 'km {range}'])
  })
})

describe('the pictures of the title block', () => {
  const png = 'data:image/png;base64,iVBORw0KGgo='
  it('are kept where they are a picture\'s data URL and size', () => {
    const logo = { dataUrl: png, w: 3, h: 1 }
    expect(normalizeHeader({ brand: { logo } }).brand.logo).toEqual(logo)
    expect(normalizeHeader({ sketch: logo }).sketch).toEqual(logo)
    expect(normalizeHeader({ parties: { owner: { logo } } }).parties.owner.logo).toEqual(logo)
  })

  it('are none where a member wrote anything else there', () => {
    const evil = { dataUrl: 'x" onerror="alert(1)', w: 3, h: 1 }
    expect(normalizeHeader({ brand: { logo: evil } }).brand.logo).toBeNull()
    expect(normalizeHeader({ sketch: evil }).sketch).toBeNull()
    expect(normalizeHeader({ parties: { owner: { logo: evil } } }).parties.owner.logo).toBeNull()
    expect(normalizeHeader({ brand: { logo: { dataUrl: 'javascript:alert(1)', w: 1, h: 1 } } }).brand.logo).toBeNull()
    expect(normalizeHeader({ brand: { logo: { dataUrl: png, w: 'x', h: 1 } } }).brand.logo).toBeNull()
  })
})
