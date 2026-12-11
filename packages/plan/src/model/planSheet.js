import { FRAME, FRAME_WIDTH, drawingArea } from './planExport'
import { STYLE, fmtNum, line, mapPath, path, text } from './planItems'
import { parseSvgPath } from './svgPath'

// The sheet furniture: frame and fold mark, scale bar, north arrow.

/** A fold mark this far from the right page edge, where the sheet folds to A4 (DIN 824). */
const FOLD_FROM_RIGHT = 190

/**
 * The sheet frame and the fold mark in the margin below it. The column a
 * title block keeps free has no rule of its own: the block closes it at the
 * foot and the legend heads it, as on the DB sheet. Drawn after everything
 * else, so no white ground of a title block eats into it and it runs the
 * same width all the way round.
 */
export function frameItems(pageW, pageH) {
  const { x, y, w, h } = drawingArea(pageW, pageH)
  return [
    path([['M', x, y], ['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['Z']], { width: FRAME_WIDTH }),
    line(pageW - FOLD_FROM_RIGHT, y + h, pageW - FOLD_FROM_RIGHT, pageH, { width: 0.265 }),
  ]
}


export function scaleBarItems(pageH, scaleDen, comma) {
  const mmPerM = 1000 / scaleDen
  // Four segments of some 20 mm at the overview's scales, as at the site plan's.
  const segM = scaleDen <= 500 ? 10 : scaleDen <= 1000 ? 20 : scaleDen <= 5000 ? 100 : 200
  const segMm = segM * mmPerM
  const x0 = FRAME.left + 6
  const y0 = pageH - FRAME.bottom - 6
  const items = []
  for (let i = 0; i < 4; i++) {
    items.push(path([
      ['M', x0 + i * segMm, y0], ['L', x0 + (i + 1) * segMm, y0],
      ['L', x0 + (i + 1) * segMm, y0 + 2], ['L', x0 + i * segMm, y0 + 2], ['Z'],
    ], { width: STYLE.frame, fill: i % 2 ? '#ffffff' : STYLE.ink }))
  }
  items.push(text(x0 - 1, y0 - 1, [{ t: '0' }], { size: STYLE.sizeField }))
  items.push(text(x0 + 4 * segMm, y0 - 1, [{ t: `${fmtNum(segM * 4, 0, comma)} m` }],
    { size: STYLE.sizeField, align: 'right' }))
  return items
}

/*
 * The north arrow, in its drawing's units (226 × 348): an arrowhead drawn in
 * outline, its right half filled, and an N below it.
 */
const NORTH_OUTLINE = 'M5.53,240.17l108.38-113.54,106.91,112.07-106.91-229.3z'
const NORTH_HALF = 'm113.91,9.2162,0,117.41,106.36,111.33z'
const NORTH_N = 'm145.05,321.47-10.375,0-44.125-74.375,0.125,5.625c0.12498,2.1251,0.18748,3.9167,0.1875,5.375v63.375h-8.625v-85.312h13.375l41.25,69.562-0.125-5.9375c-0.0834-2.3333-0.12506-4.3958-0.125-6.1875v-57.438h8.4375z'
/** The arrowhead turns about its inner corner; the N's middle. */
const NORTH_PIVOT = [113.91, 126.63]
const NORTH_N_MIDDLE = [113.8, 278.8]
/** The arrowhead's height on the sheet [mm], from its tip to its foot. */
const NORTH_HEIGHT = 10
const NORTH_HEAD = 240.17 - 9.2162
const NORTH_LINE = 6

/**
 * The north arrow in the drawing's top left corner. North is up at rotDeg 0
 * and turns clockwise with the content; the N goes round with the arrow's
 * foot but stays upright.
 */
export function northArrowItems(rotDeg) {
  const cx = FRAME.left + 10
  const cy = FRAME.top + 10
  const k = NORTH_HEIGHT / NORTH_HEAD
  const a = rotDeg * Math.PI / 180
  const [cos, sin] = [Math.cos(a), Math.sin(a)]
  const turned = (x, y) => {
    const dx = (x - NORTH_PIVOT[0]) * k, dy = (y - NORTH_PIVOT[1]) * k
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]
  }
  // The N upright, its middle where the turned arrow puts it.
  const [nx, ny] = turned(...NORTH_N_MIDDLE)
  const upright = (x, y) => [nx + (x - NORTH_N_MIDDLE[0]) * k, ny + (y - NORTH_N_MIDDLE[1]) * k]
  return [
    path(mapPath(parseSvgPath(NORTH_HALF), turned), { stroke: null, fill: STYLE.ink }),
    path(mapPath(parseSvgPath(NORTH_OUTLINE), turned), { width: NORTH_LINE * k }),
    path(mapPath(parseSvgPath(NORTH_N), upright), { stroke: null, fill: STYLE.ink }),
  ]
}
