import { FRAME, PAPER_FORMATS, TITLE_COLUMN_MM, drawingArea, makeTransform } from './planExport'
import { sheetFootprint } from './planSketch'
import { SWITCH_TEXT, planSpeeds, trackItems } from './planTrackItems'
import { speedScale } from './speedColors'
import { STYLE, cullItems, text } from './planItems'
import { fullTitleBlockItems, titleBlockItems } from './planTitleBlock'
import { frameItems, northArrowItems, scaleBarItems } from './planSheet'
import { trackPointAt } from './planGeometry'
import { pageAngle } from './planItems'
import { kmMarkItems } from './planKmItems'

/** A line along a track: a point every so many page millimetres, and at most so many. */
const ALONG_STEP_MM = 1
const ALONG_MAX_POINTS = 2000

/**
 * The plan as a list of drawing primitives per sheet, in page millimetres
 * (x right, y down, origin at the top left corner of the paper). A backend only
 * has to translate four types, so the same plan can be drawn into a PDF or an
 * SVG without either knowing anything about railways:
 *
 *   { type: 'path',  d, stroke, width, dash, fill, opacity }
 *   { type: 'text',  x, y, angle, size, align, parts: [{ t, sub, color }], color, prio, path, marks? }
 *
 * A text with a `path` — a page polyline — is set along it instead of at x/y,
 * so a label on a curve bends with the curve. SVG draws those with a real
 * <textPath>; the PDF backend walks the polyline and places the glyphs itself,
 * because PDF has no such operator. A text's `marks` are paths that belong to
 * the label — an arrow beside a number — and give way with it; culling hands
 * them on as paths of their own, so no backend has to know them.
 *   { type: 'image', dataUrl, x, y, w, h, opacity }
 *   { type: 'group', clip: { x, y, w, h, cut? }, items } — `cut`: boxes left out of the clip
 *
 * `angle` is counter-clockwise positive, as jsPDF takes it; SVG negates it.
 * Path commands are the same subset planGeometry produces, transformed here
 * from the track plane into page millimetres — which is an affine map, so
 * Bézier control points come along unchanged.
 */


/**
 * Build the whole plan.
 *
 * @param {object}  o
 * @param {Array}   o.tracks     project tracks (elements + epsg)
 * @param {Array}   o.switches   project switches
 * @param {Array}   o.sheets     from planLayout: { center, rotDeg, index, count }
 * @param {string}  o.paperKey   key of PAPER_FORMATS
 * @param {number}  o.scaleDen   scale denominator
 * @param {object}  o.titleBlock { title, rows: [[left, right]], legend }; {i}/{n} = sheet.
 *                          With `full`: { title, range, subtitle, scale, code, systems, parties,
 *                          staff, footer: [[lines] × 3], sketch | sketchImage, ...captions }
 * @param {object}  o.show       which annotations to draw
 * @param {Array}   o.basemaps   per sheet: { dataUrl, xMm, yMm, wMm, hMm } or null
 * @param {number}  o.basemapOpacity
 * @param {boolean} o.comma      German decimal comma
 * @param {number}  o.reserve    column on the right kept free of the drawing [mm];
 *                               either title block takes TITLE_COLUMN_MM by default
 * @param {Array}   o.kmRuns     the kilometre lines in the tracks' plane, runs of [e, n, km]
 * @param {Array}   o.underlays  per sheet, items drawn under the tracks (the vector backdrop), clipped with them
 * @param {string}  o.attribution  whose the backdrop is, written small at the foot of each sheet
 * @param {Array}   o.keepClear  boxes {x, y, w, h} over the drawing (the compact title block):
 *                               cut out of the drawing area, nothing drawn or written behind them
 * @param {Function} o.extras    what a tool draws of its own on a sheet — signals,
 *                               masts, walls: `extras(sheetContext)` → primitives,
 *                               given `sheetContext(…)` below; they are clipped and
 *                               their texts take part in the culling with the rest
 * @returns {{ pageW, pageH, sheets: Array<{ index, count, items }> }}
 */
export function buildPlan({
  tracks, switches = [], kmLines = [], endMarks = [], sheets, paperKey, scaleDen, titleBlock,
  show = {}, basemaps = [], basemapOpacity = 0.4, comma = true, switchText = {},
  reserve = titleBlock ? TITLE_COLUMN_MM : 0, extras = null, kmRuns = [], keepClear = [],
  underlays = [], attribution = '',
}) {
  const swText = { ...SWITCH_TEXT, ...switchText }
  const [pageW, pageH] = PAPER_FORMATS[paperKey]
  const shown = {
    labels: true, switches: true, trackNames: true, mainPoints: true,
    kilometrage: false, ...show,
  }
  // The drawing area, less what lies over it (the compact title block): nothing is drawn behind it.
  const clip = { ...drawingArea(pageW, pageH, reserve), ...(keepClear.length ? { cut: keepClear } : {}) }
  // The speeds' colours over every speed of the plan, so a speed has one colour on every sheet.
  const speedColor = shown.speeds ? speedScale(planSpeeds(tracks)) : null

  const built = sheets.map((sheet, i) => {
    const withTransform = {
      ...sheet,
      transform: makeTransform(sheet.center, pageW, pageH, scaleDen, sheet.rotDeg, reserve),
    }
    const items = []

    const bm = basemaps[i]
    if (bm?.dataUrl) {
      items.push({
        type: 'image', dataUrl: bm.dataUrl,
        x: bm.xMm, y: bm.yMm, w: bm.wMm, h: bm.hMm, opacity: basemapOpacity,
      })
    }

    // The backdrop marked as such, so a drawing program can hold it apart (renderSvgPages).
    const drawn = [...(underlays[i] ?? []).map(it => ({ ...it, role: 'backdrop' })), ...trackItems(withTransform,
      { tracks, switches, kmLines, endMarks, show: shown, comma, scaleDen, switchText: swText, speedColor })]
    if (shown.kmMarks && shown.kmMarks !== 'none') drawn.push(...kmMarkItems(withTransform, kmRuns, shown.kmMarks, comma))
    if (extras) drawn.push(...extras(sheetContext(withTransform, tracks, scaleDen, comma)))
    items.push({ type: 'group', clip, items: cullItems(drawn, clip) })

    items.push(...scaleBarItems(pageH, scaleDen, comma))
    if (attribution) {
      items.push(text(FRAME.left + 6, pageH - FRAME.bottom - 1.6, [{ t: attribution }], { size: STYLE.sizeAttribution }))
    }
    items.push(...northArrowItems(sheet.rotDeg))
    if (titleBlock) {
      const focus = titleBlock.sketch && sheet.center
        ? { ring: sheetFootprint(sheet, clip, scaleDen) }
        : null
      items.push(...(titleBlock.full
        ? fullTitleBlockItems(pageW, pageH, titleBlock, { ...sheet, focus })
        : titleBlockItems(pageW, pageH, titleBlock, sheet)))
    }
    items.push(...frameItems(pageW, pageH))

    return { index: sheet.index ?? i, count: sheet.count ?? sheets.length, items }
  })

  return { pageW, pageH, sheets: built }
}

/**
 * What a tool needs to draw its own objects on a sheet: `at(trackId, station)`
 * the page point there with the track's direction as a page angle
 * (counter-clockwise, degrees) or null where the track has no such station;
 * `along(trackId, from, to)` the track between two stations as a page
 * polyline, a point every millimetre of the page, [] where it has none;
 * `toPage(e, n)` a plane point on the page; `mmPerM` the scale in page
 * millimetres per metre; `comma` the decimal comma.
 */
export function sheetContext(sheet, tracks, scaleDen, comma = true) {
  const byId = new Map(tracks.map(tr => [tr.id, tr]))
  const toPage = sheet.transform
  const mmPerM = 1000 / scaleDen
  const at = (trackId, station) => {
    const track = byId.get(trackId)
    const hit = track && (track.elements ?? []).length ? trackPointAt(track, station) : null
    if (!hit) return null
    const [x, y] = toPage(hit.point[0], hit.point[1])
    return { x, y, angle: pageAngle(hit.bearing, sheet.rotDeg) }
  }
  const along = (trackId, from, to) => {
    const a = Math.min(from, to), b = Math.max(from, to)
    const n = Math.min(ALONG_MAX_POINTS, Math.max(1, Math.ceil((b - a) * mmPerM / ALONG_STEP_MM)))
    return Array.from({ length: n + 1 }, (_, i) => at(trackId, a + (b - a) * i / n)).filter(Boolean).map(p => [p.x, p.y])
  }
  return { toPage, comma, rotDeg: sheet.rotDeg, mmPerM, at, along }
}
