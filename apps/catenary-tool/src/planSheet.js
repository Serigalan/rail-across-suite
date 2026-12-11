import { PRIO, STYLE, circlePath, line, path, readable, text } from '@rail-across/plan'
import { VOLTAGE_COLORS } from './model/electrification.js'

/**
 * What the Catenary-Tool draws of its own on a sheet of the suite's plan
 * export (@rail-across/plan): each contact wire's stretch as a band in its
 * voltage's colour under the track, its voltage written once at its middle;
 * the masts beside their tracks at their offset (at least a few millimetres
 * off the axis) with the cantilever to the track; the section insulators as
 * two strokes across it. The symbols keep their size in page millimetres.
 */

/** Sizes on the page [mm]. */
const SIZE = {
  band: 1.4,        // a wire's band
  side: 2.4,        // least distance of a mast from the axis
  mast: 0.7,        // half a mast's side
  arm: 0.2,
  insulator: 1.8,   // half an insulator's stroke across the track
  insulatorGap: 0.5,
  voltage: 2.4,     // type size of a voltage
  voltageGap: 3.6,
}

/** What can be shown, keyed as `draw` reads it: [key, label key]. */
export const CATENARY_CONTENT = [
  ['wires', 'section_wires'],
  ['masts', 'section_masts'],
  ['insulators', 'section_insulators'],
]

const axes = (angle) => {
  const r = angle * Math.PI / 180
  const u = [Math.cos(r), -Math.sin(r)]
  return { u, right: [-u[1], u[0]] }
}

/** A voltage as it is written: 15000V → "15 kV", 750V → "750 V". */
export const voltageText = (v) => {
  const n = Number(String(v).replace(/V$/, ''))
  if (!Number.isFinite(n)) return String(v)
  return n >= 1000 ? `${String(n / 1000).replace('.', ',')} kV` : `${n} V`
}

/** A wire's stretch: its band and, at its middle, its voltage. */
function stretchItems(ctx, s) {
  const pts = ctx.along(s.trackId, s.startStation, s.endStation)
  if (pts.length < 2) return []
  const color = VOLTAGE_COLORS[s.voltage] ?? STYLE.ink
  const items = [path(pts.map((p, i) => [i ? 'L' : 'M', p[0], p[1]]), { stroke: color, width: SIZE.band, opacity: 0.6 })]
  const mid = ctx.at(s.trackId, (s.startStation + s.endStation) / 2)
  if (mid) {
    const { right } = axes(mid.angle)
    items.push(text(mid.x - right[0] * SIZE.voltageGap, mid.y - right[1] * SIZE.voltageGap + SIZE.voltage * 0.35,
      [{ t: voltageText(s.voltage) }], { angle: readable(mid.angle), size: SIZE.voltage, align: 'center', color, bold: true, prio: PRIO.speed }))
  }
  return items
}

/** A mast: a square beside its track, the arm from it over the track. */
function mastItems(ctx, mast) {
  const at = mast.at
  if (at?.anchor !== 'station') return []
  const p = ctx.at(at.trackId, at.station)
  if (!p) return []
  const { u, right } = axes(p.angle)
  const side = at.side === 'left' ? -1 : 1
  const off = side * Math.max((at.offset ?? 0) * ctx.mmPerM, SIZE.side)
  const mx = p.x + right[0] * off, my = p.y + right[1] * off
  const h = SIZE.mast
  const corner = (a, b) => [mx + u[0] * a + right[0] * b, my + u[1] * a + right[1] * b]
  const sq = [corner(-h, -h), corner(h, -h), corner(h, h), corner(-h, h)]
  return [
    line(mx, my, p.x, p.y, { width: SIZE.arm }),
    path([...sq.map((q, i) => [i ? 'L' : 'M', q[0], q[1]]), ['Z']], { width: STYLE.mainTick, fill: STYLE.ink }),
  ]
}

/** A section insulator: two strokes across its track; a neutral section's with a circle between them. */
function insulatorItems(ctx, ins) {
  const at = ins.at
  if (at?.anchor !== 'station') return []
  const p = ctx.at(at.trackId, at.station)
  if (!p) return []
  const { u, right } = axes(p.angle)
  const stroke = (k) => {
    const cx = p.x + u[0] * SIZE.insulatorGap * k, cy = p.y + u[1] * SIZE.insulatorGap * k
    return line(cx - right[0] * SIZE.insulator, cy - right[1] * SIZE.insulator, cx + right[0] * SIZE.insulator, cy + right[1] * SIZE.insulator,
      { width: STYLE.switchLcs })
  }
  const items = [stroke(-1), stroke(1)]
  if (ins.kind === 'neutralSection') items.push(path(circlePath(p.x, p.y, SIZE.insulatorGap * 1.6), { width: STYLE.mainTick }))
  return items
}

/** The plan export's `extra`: what can be shown, and the drawing of what is on. */
export function catenaryPlanExtra(domain, stretches, t) {
  return {
    content: CATENARY_CONTENT.map(([key, labelKey]) => ({ key, label: t(labelKey) })),
    draw: (shown) => (ctx) => [
      ...(shown.wires ? stretches.flatMap(s => stretchItems(ctx, s)) : []),
      ...(shown.insulators ? domain.collections.sectionInsulators.flatMap(i => insulatorItems(ctx, i)) : []),
      ...(shown.masts ? domain.collections.masts.flatMap(m => mastItems(ctx, m)) : []),
    ],
  }
}
