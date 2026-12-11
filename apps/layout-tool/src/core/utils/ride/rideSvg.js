import { niceStep, stepDecimals, ticks } from '../common'
import { compareRuns, limitRuns, panelsFor, switchZonesIn } from './ridePanels'

/**
 * The diagrams of a way of the physical figures as an SVG drawing to scale,
 * in millimetres, as the Trassenbänder give theirs (exchange/bandSvg.js): the
 * bands chosen under each other over one stretch of the way — a length scale,
 * how many millimetres a kilometre is, and for each band a height scale, how
 * many one unit is —, the limits dashed, the stretches passing them tinted,
 * those without a design speed hatched, the switches' stretches grey with
 * their own limits, the tracks' joints dashed with their
 * names along the top, the way's stations along the bottom.
 */

/** How many millimetres a kilometre of the way is drawn, unless another is given (1:10 000). */
export const RIDE_SVG_MM_PER_KM = 100

/** How many millimetres one unit of each band is high, unless another is given. */
export const RIDE_SVG_MM_PER_UNIT = {
  curvature: 15, cant: 0.1, vmaxModel: 0.15, vmaxRule: 0.15, lateral: 15, step: 30, jerk: 6, rollRate: 4, rollAcceleration: 100, force: 0.5, travel: 0.4, twist: 6, freightLateral: 15, freightForce: 0.3,
}

const COLORS = {
  track: '#333333', coach: '#303383', fast: '#b35c00', slow: '#e0a040', rigid: '#888888', wheelbase: '#0e7c86', pivots: '#e0a040',
  model: '#303383', point: '#0e7c86', rulePoint: '#7a7a7a', modelDashed: '#303383',
}
const THIN = new Set(['rigid', 'point', 'modelDashed'])
const DASHED = new Set(['rigid', 'modelDashed'])
const SHADE = { faster: '#2e7d32', slower: '#c0392b' }
const LEFT = 26, RIGHT = 12, TOP = 24, BOTTOM = 14, TITLE = 6, GAP = 5, MIN_PLOT = 8
const NAME_MIN_MM = 12

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const n = (v) => Math.round(v * 1000) / 1000

/** The values of a curve between two way stations. */
function valuesIn(xs, ys, from, to) {
  const out = []
  for (let i = 0; i < xs.length; i++) {
    const y = ys?.[i]
    if (y == null || !Number.isFinite(y)) continue
    if (xs[i] >= from - 1e-9 && xs[i] <= to + 1e-9) out.push(y)
  }
  return out
}

/** A band's value range over the stretch, its limits in it: [lo, hi]. */
function rangeOf(panel, answer, from, to) {
  const values = panel.lines.flatMap(([key]) => valuesIn(answer.series.x, answer.series[key], from, to))
  const limits = limitRuns(panel, answer, from, to).map(r => r.value)
  let lo = Math.min(0, ...values, ...limits), hi = Math.max(0, ...values, ...limits)
  if (panel.positive) lo = 0
  if (hi - lo < 1e-9) hi = lo + 1
  const pad = (hi - lo) * 0.05
  return [panel.positive ? lo : lo - pad, hi + pad]
}

/**
 * The frame of the drawing [mm]: `panels` the ids of the bands drawn,
 * `range` { from, to } [m along the way], `scale` { mmPerKm, mmPerUnit:
 * { band: mm } }. Each band with its value range, its plot's top and height;
 * the width `W` and height `H`.
 */
export function rideSvgSize(answer, { panels, range, scale }) {
  const { from, to } = range
  const mmPerKm = scale.mmPerKm || RIDE_SVG_MM_PER_KM
  const plotW = ((to - from) / 1000) * mmPerKm
  let y = TOP
  const bands = panelsFor(answer).filter(p => panels.includes(p.id)).map(p => {
    const [lo, hi] = rangeOf(p, answer, from, to)
    const mm = scale.mmPerUnit?.[p.id] || RIDE_SVG_MM_PER_UNIT[p.id]
    const plotH = Math.max((hi - lo) * mm, MIN_PLOT)
    const top = y + TITLE
    y = top + plotH + GAP
    return { panel: p, lo, hi, top, plotH, valueStep: niceStep(4, plotH / (hi - lo)) }
  })
  const stationStep = niceStep(18, mmPerKm / 1000)
  return { from, to, mmPerKm, plotW, bands, stationStep, W: LEFT + Math.max(plotW, 80) + RIGHT, H: y - GAP + BOTTOM }
}

/** A polyline through the values within the stretch, broken where one is missing. */
function linePath(xs, ys, from, to, x, y) {
  let d = ''
  let pen = false
  for (let i = 0; i < xs.length; i++) {
    const v = ys?.[i]
    if (xs[i] < from - 1e-9 || xs[i] > to + 1e-9 || v == null || !Number.isFinite(v)) { pen = false; continue }
    d += `${pen ? 'L' : 'M'}${x(xs[i])},${y(v)}`
    pen = true
  }
  return d
}

/**
 * The drawing: `answer` as evaluateRide gives it with its series, `options`
 * as rideSvgSize takes them, `texts` { title, subtitle, band(id), legend(name),
 * station, tracks: the names of the way's tracks in running order }.
 */
export function rideSvg(answer, options, texts) {
  const size = rideSvgSize(answer, options)
  const { from, to, plotW, bands, stationStep, W, H } = size
  const x = (s) => n(LEFT + (s - from) / 1000 * size.mmPerKm)
  const right = n(LEFT + plotW)
  const xs = answer.series.x
  const clip = (a, b) => [Math.max(a, from), Math.min(b, to)]
  const offsets = answer.offsets ?? [0]
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${n(W)}mm" height="${n(H)}mm" viewBox="0 0 ${n(W)} ${n(H)}" font-family="sans-serif" font-size="2.8">`,
    '<defs><pattern id="hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="1.6" stroke="#dddddd" stroke-width="0.6"/></pattern></defs>',
    `<rect width="${n(W)}" height="${n(H)}" fill="#fff"/>`,
    `<text x="${LEFT}" y="8" font-size="4.2" font-weight="bold">${xml(texts.title)}</text>`,
    `<text x="${LEFT}" y="13" fill="#444">${xml(texts.subtitle ?? '')}</text>`,
  ]
  // the tracks' names over the first band, where there is room
  ;(texts.tracks ?? []).forEach((name, k) => {
    const [a, b] = clip(offsets[k] ?? 0, offsets[k + 1] ?? answer.length)
    if (b <= a || x(b) - x(a) < NAME_MIN_MM) return
    out.push(`<text x="${n((x(a) + x(b)) / 2)}" y="${TOP - 2}" text-anchor="middle" font-size="2.4" fill="#777">${xml(name)}</text>`)
  })
  const stations = ticks(from, to, stationStep)
  bands.forEach(({ panel, lo, hi, top, plotH, valueStep }, k) => {
    const base = n(top + plotH)
    const y = (v) => n(top + plotH - (v - lo) / (hi - lo) * plotH)
    const id = `plot${k}`
    const legend = panel.lines.length > 1
      ? panel.lines.map(([, name]) => `<tspan fill="${COLORS[name]}" dx="3">— ${xml(texts.legend(name))}</tspan>`).join('')
      : ''
    out.push(`<text x="${LEFT}" y="${n(top - 1.6)}" font-weight="bold">${xml(texts.band(panel.id))} <tspan font-weight="normal" fill="#666">[${xml(panel.unit)}]</tspan>${legend}</text>`)
    out.push(`<clipPath id="${id}"><rect x="${LEFT}" y="${n(top)}" width="${n(plotW)}" height="${n(plotH)}"/></clipPath>`)
    for (const s of stations) out.push(`<line x1="${x(s)}" y1="${n(top)}" x2="${x(s)}" y2="${base}" stroke="#e5e5e5" stroke-width="0.2"/>`)
    for (const v of ticks(lo, hi, valueStep)) {
      out.push(`<line x1="${n(LEFT - 1.2)}" y1="${y(v)}" x2="${LEFT}" y2="${y(v)}" stroke="#333" stroke-width="0.25"/>`,
        `<text x="${n(LEFT - 2)}" y="${n(y(v) + 1)}" text-anchor="end" fill="#444">${v.toFixed(stepDecimals(valueStep))}</text>`)
    }
    out.push(`<g clip-path="url(#${id})">`)
    if (panel.compare) {
      for (const c of compareRuns(xs, answer.series[panel.compare[0]], answer.series[panel.compare[1]])) {
        const [a, b] = clip(c.from, c.to)
        if (b > a) out.push(`<rect x="${x(a)}" y="${n(top)}" width="${n(x(b) - x(a))}" height="${n(plotH)}" fill="${SHADE[c.kind]}" fill-opacity="0.14"/>`)
      }
    }
    if (panel.switchLimits) {
      for (const [a, b] of switchZonesIn(answer, from, to)) {
        out.push(`<rect x="${x(a)}" y="${n(top)}" width="${n(x(b) - x(a))}" height="${n(plotH)}" fill="#eeeeee"/>`)
      }
    }
    if (!panel.everywhere) {
      for (const u of answer.unchecked ?? []) {
        const [a, b] = clip(u.from.offset, u.to.offset)
        if (b > a) out.push(`<rect x="${x(a)}" y="${n(top)}" width="${n(x(b) - x(a))}" height="${n(plotH)}" fill="url(#hatch)"/>`)
      }
    }
    for (const f of (answer.findings ?? []).filter(f => panel.criteria.includes(f.criterion))) {
      const [a, b] = clip(f.from.offset, f.to.offset)
      if (b >= a) out.push(`<rect x="${x(a)}" y="${n(top)}" width="${n(Math.max(0.4, x(b) - x(a)))}" height="${n(plotH)}" fill="#c0392b" fill-opacity="0.16"/>`)
    }
    for (const o of offsets.slice(1)) {
      if (o > from && o < to) out.push(`<line x1="${x(o)}" y1="${n(top)}" x2="${x(o)}" y2="${base}" stroke="#bbb" stroke-width="0.15" stroke-dasharray="1 1"/>`)
    }
    if (lo < 0 && hi > 0) out.push(`<line x1="${LEFT}" y1="${y(0)}" x2="${right}" y2="${y(0)}" stroke="#333" stroke-width="0.25"/>`)
    for (const r of limitRuns(panel, answer, from, to)) {
      out.push(`<line x1="${x(r.from)}" y1="${y(r.value)}" x2="${x(r.to)}" y2="${y(r.value)}" stroke="#c0392b" stroke-width="0.35" stroke-dasharray="2 1.4"/>`)
    }
    for (const [key, name] of panel.lines) {
      const d = linePath(xs, answer.series[key], from, to, x, y)
      if (d) out.push(`<path d="${d}" fill="none" stroke="${COLORS[name]}" stroke-width="${THIN.has(name) ? 0.3 : 0.5}"${DASHED.has(name) ? ' stroke-dasharray="1.2 0.8"' : ''} stroke-linejoin="round"/>`)
    }
    out.push('</g>')
    out.push(`<rect x="${LEFT}" y="${n(top)}" width="${n(plotW)}" height="${n(plotH)}" fill="none" stroke="#333" stroke-width="0.25"/>`)
    if (k === bands.length - 1) {
      for (const s of stations) {
        out.push(`<line x1="${x(s)}" y1="${base}" x2="${x(s)}" y2="${n(base + 1.2)}" stroke="#333" stroke-width="0.25"/>`,
          `<text x="${x(s)}" y="${n(base + 4.5)}" text-anchor="middle" fill="#333">${s.toFixed(stepDecimals(stationStep))}</text>`)
      }
    }
  })
  out.push(`<text x="${right}" y="${n(H - 2.5)}" text-anchor="end" fill="#666">${xml(texts.station)}</text>`, '</svg>')
  return out.join('\n') + '\n'
}
