import { PRIO, STYLE, circlePath, line, path, readable, text } from '@rail-across/plan'
import { labelOf } from '../model/domain.js'
import { signalTone, TONE_FILL } from './symbols.js'

/**
 * What the Signalling-Tool draws of its own on a sheet of the suite's plan
 * export (@rail-across/plan): signals by their kind, boards and clearance
 * markers, train detection points, balises and magnets — each where it
 * stands, on its track at its station, a signal on its side at its offset
 * (at least a few millimetres off the axis, so it stays apart from it at
 * 1:1000), pointing the way it acts, its name beside it. The symbols keep
 * their size in page millimetres at every scale, as a plan's symbols do.
 */

/** Sizes on the page [mm]. */
const SIZE = {
  side: 3.2,        // least distance of a signal on a side from the axis
  mast: 2.6,        // a signal's mast, along the track
  head: 0.9,        // radius of its screen
  stem: 0.2,
  tick: 1.6,        // half a detection point's stroke across the track
  balise: 0.7,      // half a balise's side
  name: 2.0,        // type size of a name
  nameGap: 1.6,
}

/** What can be shown, keyed as `draw` reads it: [key, label key]. */
export const SIGNALLING_CONTENT = [
  ['signals', 'section_signals'],
  ['names', 'plan_signal_names'],
  ['detection', 'section_detection'],
  ['balises', 'section_balises'],
]

/** Unit vectors on the page (y down) of a page angle (counter-clockwise degrees): along and to the right of it. */
function axes(angle) {
  const r = angle * Math.PI / 180
  const u = [Math.cos(r), -Math.sin(r)]
  return { u, right: [-u[1], u[0]] }
}

/** The page place of a location: its point on the track, the track's angle, the way it acts. Null off the net. */
function placed(ctx, loc) {
  if (!loc || loc.anchor === 'plane' || loc.trackId == null) return null
  const p = ctx.at(loc.trackId, loc.station)
  if (!p) return null
  return { ...p, acts: loc.direction === 'down' ? p.angle + 180 : p.angle }
}

/** A signal: a stem out to its side, the mast along the track, the screen at its head the way it acts, the name. */
function signalItems(ctx, signal, { names, t }) {
  const p = placed(ctx, signal.at)
  if (!p) return []
  const { right } = axes(p.angle)
  const { u } = axes(p.acts)
  const side = signal.at.side === 'left' ? -1 : signal.at.side === 'right' ? 1 : 0
  const off = side * Math.max((signal.at.offset ?? 0) * ctx.mmPerM, SIZE.side)
  const sx = p.x + right[0] * off, sy = p.y + right[1] * off
  const tone = signalTone(signal)
  const fill = TONE_FILL[tone]
  const items = []
  if (side) items.push(line(p.x, p.y, sx, sy, { width: SIZE.stem }))
  // The mast from its foot behind to its screen ahead.
  const hx = sx + u[0] * SIZE.mast / 2, hy = sy + u[1] * SIZE.mast / 2
  items.push(line(sx - u[0] * SIZE.mast / 2, sy - u[1] * SIZE.mast / 2, hx, hy, { width: STYLE.axis }))
  items.push(path(circlePath(hx + u[0] * SIZE.head, hy + u[1] * SIZE.head, SIZE.head), {
    width: STYLE.mainTick, fill: fill === 'none' ? '#ffffff' : fill, dash: tone === 'virtual' ? [0.5, 0.4] : null,
  }))
  if (names) {
    const name = labelOf('signals', signal, t)
    const away = side || 1
    const gap = SIZE.nameGap + SIZE.head
    items.push(text(sx + right[0] * gap * away, sy + right[1] * gap * away + SIZE.name * 0.35, [{ t: name }], {
      angle: readable(p.angle), size: SIZE.name, align: 'center', prio: PRIO.switch,
    }))
  }
  return items
}

/** A train detection point: a stroke across the track with a dot on it. */
function detectionItems(ctx, point) {
  const p = placed(ctx, point.at)
  if (!p) return []
  const { right } = axes(p.angle)
  return [
    line(p.x - right[0] * SIZE.tick, p.y - right[1] * SIZE.tick, p.x + right[0] * SIZE.tick, p.y + right[1] * SIZE.tick,
      { width: STYLE.switchLcs }),
    path(circlePath(p.x + right[0] * SIZE.tick, p.y + right[1] * SIZE.tick, 0.45), { width: STYLE.mainTick, fill: STYLE.ink }),
  ]
}

/** A balise or magnet: a small square on the track, an ETCS balise in yellow, a PZB magnet black. */
function baliseItems(ctx, balise) {
  const p = placed(ctx, balise.at)
  if (!p) return []
  const { u, right } = axes(p.angle)
  const h = SIZE.balise
  const corner = (a, b) => [p.x + u[0] * a + right[0] * b, p.y + u[1] * a + right[1] * b]
  const pts = [corner(-h, -h), corner(h, -h), corner(h, h), corner(-h, h)]
  const d = [...pts.map((q, i) => [i ? 'L' : 'M', q[0], q[1]]), ['Z']]
  return [path(d, { width: STYLE.mainTick, fill: balise.system === 'etcs' ? TONE_FILL.distant : STYLE.ink })]
}

/**
 * The plan export's `extra` for the domain: what can be shown, and the
 * drawing of what is on. `t` the tool's texts.
 */
export function signallingPlanExtra(domain, t) {
  return {
    content: SIGNALLING_CONTENT.map(([key, labelKey]) => ({ key, label: t(labelKey) })),
    draw: (shown) => (ctx) => {
      const c = domain.collections
      return [
        ...(shown.detection ? c.detectionPoints.flatMap(d => detectionItems(ctx, d)) : []),
        ...(shown.balises ? c.balises.flatMap(b => baliseItems(ctx, b)) : []),
        ...(shown.signals ? c.signals.flatMap(s => signalItems(ctx, s, { names: shown.names, t })) : []),
      ]
    },
  }
}
