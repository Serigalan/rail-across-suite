import { describe, it, expect } from 'vitest'
import { renderSvg } from './planSvg'

const sheetOf = (items) => renderSvg({ pageW: 100, pageH: 100, sheets: [{ items }] }, 0)

describe('the SVG of a sheet', () => {
  it('sets a picture\'s data URL as an image', () => {
    const svg = sheetOf([{ type: 'image', dataUrl: 'data:image/png;base64,AAAA', opacity: 1, x: 1, y: 1, w: 2, h: 2 }])
    expect(svg).toContain('<image href="data:image/png;base64,AAAA"')
  })

  it('sets nothing else as an image: no attribute can be left (the preview is markup in the page)', () => {
    const svg = sheetOf([{ type: 'image', dataUrl: 'x" onerror="alert(1)', opacity: 1, x: 1, y: 1, w: 2, h: 2 }])
    expect(svg).not.toContain('<image')
    expect(svg).not.toContain('onerror')
  })

  it('keeps colours inside their attribute', () => {
    const svg = sheetOf([
      { type: 'path', d: [['M', 0, 0], ['L', 1, 1]], stroke: 'red" onload="x', width: 1, opacity: 1 },
      { type: 'text', parts: [{ t: '<b>' }], x: 1, y: 1, size: 3, color: '#000" onclick="x' },
    ])
    expect(svg).not.toMatch(/" on(load|click)=/)
    expect(svg).toContain('&lt;b&gt;')
  })
})
