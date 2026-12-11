import { CAP_CENTRE, PRIO, STYLE, circlePath, pageAngle, pageLeft, path, readable, text } from './planItems'

// The kilometrage on a sheet: where the kilometre line passes a whole
// kilometre, a half or a hectometre, a circle on it and its kilometre.

/** What `kmMarks` asks for: the step of the finest mark [m]. */
export const KM_MARK_STEPS = { km: 1000, half: 500, hecto: 100 }

/**
 * How each kind of mark is drawn: its circle's radius and pen, the type size
 * [mm] and its worth; a whole kilometre's circle with a dot in it.
 */
const LOOK = {
  km:    { r: 1.6, width: 0.4,  dot: 0.45, size: 2.5, bold: true,  prio: PRIO.km },
  half:  { r: 1.15, width: 0.3, dot: 0,    size: 2.2, bold: false, prio: PRIO.kmHalf },
  hecto: { r: 0.75, width: 0.25, dot: 0,   size: 1.8, bold: false, prio: PRIO.kmHecto },
}
const TEXT_GAP = 1.2

/** Compass bearing from one plane point to another. */
const bearing = (a, b) => (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360

/** 12300 → "12,3"; a whole kilometre "km 12,0". */
function kmText(km, kind, comma) {
  const s = (km / 1000).toFixed(1)
  const v = comma ? s.replace('.', ',') : s
  return kind === 'km' ? `km ${v}` : v
}

/**
 * The marks of the kilometrage on runs [[e, n, km]]: { point, bearing, km,
 * kind } — `kind` km, half or hecto, every `step` metres. A jump in the
 * kilometrage is no stretch of line to mark.
 */
export function kmMarksOnRuns(runs, step) {
  const out = []
  for (const run of runs) {
    for (let i = 1; i < run.length; i++) {
      const [ax, ay, akm] = run[i - 1]
      const [bx, by, bkm] = run[i]
      const length = Math.hypot(bx - ax, by - ay)
      const lo = Math.min(akm, bkm), hi = Math.max(akm, bkm)
      if (hi - lo < 1e-9 || hi - lo > 3 * length + 50) continue
      const up = bkm > akm
      const b = bearing(up ? [ax, ay] : [bx, by], up ? [bx, by] : [ax, ay])
      for (let h = Math.ceil(lo / step) * step; h <= hi + 1e-9; h += step) {
        // The mark on a joint of two segments belongs to the first.
        if (Math.abs(h - (up ? akm : bkm)) < 1e-9 && i > 1) continue
        const t = (h - akm) / (bkm - akm)
        const kind = h % 1000 === 0 ? 'km' : h % 500 === 0 ? 'half' : 'hecto'
        out.push({ point: [ax + (bx - ax) * t, ay + (by - ay) * t], bearing: b, km: h, kind })
      }
    }
  }
  return out
}

/**
 * The kilometrage of `runs` on a sheet, as `level` asks (km, half or hecto):
 * a circle on the line, white inside so the line does not run through it,
 * and, left of the way the kilometres grow, its kilometre, set across the line.
 */
export function kmMarkItems(sheet, runs, level, comma = true) {
  const step = KM_MARK_STEPS[level]
  if (!step) return []
  const items = []
  for (const mark of kmMarksOnRuns(runs, step)) {
    const look = LOOK[mark.kind]
    const [x, y] = sheet.transform(mark.point[0], mark.point[1])
    const angle = pageAngle(mark.bearing, sheet.rotDeg)
    const [nx, ny] = pageLeft(angle)
    items.push(path(circlePath(x, y, look.r), { width: look.width, fill: '#ffffff' }))
    if (look.dot) items.push(path(circlePath(x, y, look.dot), { stroke: null, fill: STYLE.ink }))
    const parts = [{ t: kmText(mark.km, mark.kind, comma) }]
    const across = readable(angle + 90)
    const reach = look.r + TEXT_GAP + (parts[0].t.length * 0.62 * look.size) / 2
    const r = across * Math.PI / 180
    const [dx, dy] = [Math.sin(r), Math.cos(r)]
    items.push(text(x + nx * reach + dx * CAP_CENTRE * look.size, y + ny * reach + dy * CAP_CENTRE * look.size, parts, {
      angle: across, size: look.size, align: 'center', bold: look.bold, prio: look.prio, color: STYLE.ink,
    }))
  }
  return items
}
