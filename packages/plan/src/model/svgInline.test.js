import { describe, it, expect } from 'vitest'
import { inlineSvg, renameRefs, scopeCss, svgText } from './svgInline'

describe('an uploaded SVG logo set into a plan’s SVG', () => {
  const rename = new Map([['g1', 'logo0-g1'], ['c', 'logo0-c']])

  it('keeps its style sheet to it: every rule under the logo, its ids renamed, at-rules left out', () => {
    const css = '/* Illustrator */ .cls-1{fill:#e30613;} path , #c{stroke:url(#g1)} svg .x{opacity:.5} :root{color:red}'
      + ' @import url(http://x/y.css); @font-face{font-family:F;src:url(http://x/f.woff)} @media print{.a{fill:red}} .b{fill:blue}'
    expect(scopeCss(css, 'logo0', rename)).toBe(
      '#logo0 .cls-1{fill:#e30613;}#logo0 path,#logo0 #logo0-c{stroke:url(#logo0-g1)}#logo0 .x{opacity:.5}#logo0{color:red}#logo0 .b{fill:blue}')
  })

  it('names its own parts by their new ids, and nothing outside', () => {
    expect(renameRefs('url(#g1)', rename)).toBe('url(#logo0-g1)')
    expect(renameRefs("fill:url('#g1');stroke:url(http://evil/x.svg#a)", rename)).toBe('fill:url(#logo0-g1);stroke:none')
    expect(renameRefs('url(#unknown)', rename)).toBe('url(#unknown)')
  })

  it('reads its data URL, base64 or not', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><title>Ä</title></svg>'
    const b64 = Buffer.from(svg, 'utf8').toString('base64')
    expect(svgText(`data:image/svg+xml;base64,${b64}`)).toBe(svg)
    expect(svgText(`data:image/svg+xml,${encodeURIComponent(svg)}`)).toBe(svg)
    expect(svgText('data:image/png;base64,AA')).toBeNull()
  })

  it('is no SVG where there is no browser to clean it, and stays an image of its data', async () => {
    expect(inlineSvg('<svg xmlns="http://www.w3.org/2000/svg"/>', { x: 0, y: 0, w: 1, h: 1 }, 'logo0')).toBeNull()
    const { renderSvg } = await import('./planSvg')
    const own = { type: 'image', svg: true, dataUrl: 'data:image/svg+xml;base64,AA', x: 1, y: 2, w: 3, h: 4, opacity: 1 }
    expect(renderSvg({ pageW: 10, pageH: 10, sheets: [{ items: [own] }] }, 0, { standalone: true }))
      .toContain('<image href="data:image/svg+xml;base64,AA"')
  })
})
