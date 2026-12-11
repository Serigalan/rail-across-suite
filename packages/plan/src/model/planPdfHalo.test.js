import { describe, it, expect } from 'vitest'
import { renderPdf } from './planPdf'
import { text } from './planItems'

describe('a text with a rim in the PDF', () => {
  it('is stroked white first, then filled black over it', async () => {
    const plan = { pageW: 200, pageH: 100, sheets: [{ items: [
      text(50, 50, 'Hürth', { size: 3, color: '#000000', halo: { color: '#ffffff', width: 0.35 } }),
      text(50, 60, 'ohne Rand', { size: 3 }),
    ] }] }
    const out = (await renderPdf(plan)).output()
    const stroke = out.indexOf('1 Tr')
    expect(stroke).toBeGreaterThan(-1)
    // Filled again after the rim, and the next text plainly filled.
    expect(out.indexOf('0 Tr', stroke)).toBeGreaterThan(stroke)
    expect(out).toContain('1. G')
  })
})

// A 1 × 1 PNG, the picture an SVG logo keeps beside it.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const SVG = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="10"><rect width="30" height="10" fill="red"/></svg>')}`

describe('an SVG logo in the PDF', () => {
  it('falls back on its picture where no browser is there to draw it as vectors', async () => {
    const plan = { pageW: 200, pageH: 100, sheets: [{ items: [
      { type: 'image', dataUrl: SVG, svg: true, fallback: PNG, x: 10, y: 10, w: 30, h: 10, opacity: 1 },
    ] }] }
    const out = (await renderPdf(plan)).output()
    expect(out).toContain('/Subtype /Image')
  })
})
