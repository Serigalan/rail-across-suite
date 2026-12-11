import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { SUITE_LOGO, SUITE_LOGO_SVG } from './suiteLogo'

const paths = (svg) => [...svg.matchAll(/<path d="([^"]+)"/g)].map(m => m[1])

describe('the suite logo on a plan', () => {
  it('is the drawing of the start page’s logo.svg', () => {
    const original = readFileSync(new URL('../../../../apps/home/public/logo.svg', import.meta.url), 'utf8')
    expect(paths(SUITE_LOGO_SVG)).toEqual(paths(original))
    expect(SUITE_LOGO_SVG).toContain('viewBox="160 40 320 220"')
    expect(SUITE_LOGO_SVG).not.toContain('non-scaling-stroke')
  })

  it('is an SVG logo, its data the same SVG', () => {
    expect(SUITE_LOGO).toMatchObject({ svg: true, w: 320, h: 220, markup: SUITE_LOGO_SVG })
    const text = Buffer.from(SUITE_LOGO.dataUrl.split(',')[1], 'base64').toString('utf8')
    expect(text).toBe(SUITE_LOGO_SVG)
  })
})
