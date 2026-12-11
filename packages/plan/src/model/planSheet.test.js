import { describe, it, expect } from 'vitest'
import { northArrowItems } from './planSheet'

const points = (item) => item.d.filter(c => c[0] !== 'Z').flatMap(c => {
  const out = []
  for (let k = 1; k < c.length; k += 2) out.push([c[k], c[k + 1]])
  return out
})
const box = (item) => {
  const p = points(item)
  const xs = p.map(([x]) => x), ys = p.map(([, y]) => y)
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) }
}

describe('the north arrow', () => {
  it('is an arrowhead in outline with its right half filled, 10 mm high, an N below it', () => {
    const [half, outline, n] = northArrowItems(0)
    expect(half).toMatchObject({ fill: '#000000', stroke: null })
    expect(outline).toMatchObject({ fill: null })
    const b = box(outline)
    expect(b.maxY - b.minY).toBeCloseTo(10, 1)
    expect(box(n).minY).toBeGreaterThan(b.maxY - 1)
    // The filled half right of the tip.
    expect(box(half).minX).toBeCloseTo((b.minX + b.maxX) / 2, 0)
  })

  it('turns with the sheet, the N going round with its foot but standing upright', () => {
    const [, upOutline, upN] = northArrowItems(0)
    const [, outline, n] = northArrowItems(90)
    // Turned a quarter clockwise the tip points right: the outline lies wider than high.
    const b = box(outline)
    expect(b.maxX - b.minX).toBeCloseTo(10, 1)
    // The N left of the arrow now, as high and wide as before.
    expect(box(n).maxX).toBeLessThan(b.minX + 1)
    const [w0, h0] = [box(upN).maxX - box(upN).minX, box(upN).maxY - box(upN).minY]
    expect(box(n).maxX - box(n).minX).toBeCloseTo(w0, 6)
    expect(box(n).maxY - box(n).minY).toBeCloseTo(h0, 6)
    expect(box(upOutline).maxY - box(upOutline).minY).toBeCloseTo(10, 1)
  })
})
