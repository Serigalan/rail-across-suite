import { pointAtStation, trackLength } from '@rail-across/core/track'
import { transformPlanePoint } from '@rail-across/core/geometry'

/**
 * Measuring on the map (MapMeasure): a path clicked point by point — its
 * length, its pieces, the area it closes — and the distance between two
 * tracks along the first. Everything in a plane ([easting, northing] in m);
 * the map hands its clicks over converted into the project's plane.
 */

/** A path's pieces and its whole length [m]: `{ total, pieces }`. */
export function pathLength(points) {
  const pieces = []
  for (let i = 1; i < points.length; i++) {
    pieces.push(Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  }
  return { total: pieces.reduce((s, d) => s + d, 0), pieces }
}

/** The area the path closes, last point back to the first [m²]; 0 below three points. */
export function closedArea(points) {
  if (points.length < 3) return 0
  let twice = 0
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i], [x2, y2] = points[(i + 1) % points.length]
    twice += x1 * y2 - x2 * y1
  }
  return Math.abs(twice) / 2
}

/** How far apart two tracks' points lie along the first: its stations at most this many. */
const MAX_SAMPLES = 4000
/** The second track walked in pieces this long [m] — the search's net, refined after. */
const NET = 0.5
/** Track spacing farther than this is not looked for [m]. */
const SPACING_MAX = 100

/**
 * The distance between track `b` and track `a`, measured square to `a` (as a
 * track spacing is): at stations of `a` every metre (more coarsely along a
 * track longer than 4 km), where the line square to `a` there meets `b`
 * within `max`. Each sample is `{ station, offset, stationB, a, b }` —
 * `offset` signed, > 0 with `b` to the right of `a`, `a` and `b` the two
 * points [e, n] in a's plane — or `{ station, offset: null }` where `b` is
 * not beside `a`. Of several crossings the nearest counts.
 */
export function trackSpacing(a, b, { max = SPACING_MAX, step = null } = {}) {
  const la = trackLength(a), lb = trackLength(b)
  if (!(la > 0) || !(lb > 0) || !a.epsg || !b.epsg) return []
  const same = Number(a.epsg) === Number(b.epsg)
  const inA = (utm) => (same ? [utm.easting, utm.northing] : transformPlanePoint(utm.easting, utm.northing, b.epsg, a.epsg))
  // b as a polyline in a's plane, every vertex with its station.
  const nb = Math.max(1, Math.ceil(lb / NET))
  const sb = new Float64Array(nb + 1), xb = new Float64Array(nb + 1), yb = new Float64Array(nb + 1)
  for (let i = 0; i <= nb; i++) {
    sb[i] = (lb * i) / nb
    const p = pointAtStation(b, sb[i])
    ;[xb[i], yb[i]] = inA(p.utm)
  }
  const dt = step ?? Math.max(1, la / MAX_SAMPLES)
  const n = Math.max(1, Math.round(la / dt))
  const out = []
  const g = new Float64Array(nb + 1)
  for (let k = 0; k <= n; k++) {
    const station = (la * k) / n
    const p = pointAtStation(a, station)
    const rad = (p.bearing * Math.PI) / 180
    const t = [Math.sin(rad), Math.cos(rad)], r = [Math.cos(rad), -Math.sin(rad)]
    const px = p.utm.easting, py = p.utm.northing
    // Where b crosses the line square to a: the along-a distance changes sign.
    for (let i = 0; i <= nb; i++) g[i] = (xb[i] - px) * t[0] + (yb[i] - py) * t[1]
    let best = null
    for (let i = 0; i < nb; i++) {
      if ((g[i] > 0 && g[i + 1] > 0) || (g[i] < 0 && g[i + 1] < 0) || g[i] === g[i + 1]) continue
      const f = g[i] / (g[i] - g[i + 1])
      const x = xb[i] + f * (xb[i + 1] - xb[i]), y = yb[i] + f * (yb[i + 1] - yb[i])
      const u = (x - px) * r[0] + (y - py) * r[1]
      if (Math.abs(u) <= max && (!best || Math.abs(u) < Math.abs(best.u))) best = { u, s: sb[i] + f * (sb[i + 1] - sb[i]), x, y }
    }
    if (!best) { out.push({ station, offset: null }); continue }
    // The net's chord refined onto b's own curve: Newton on the along-a distance.
    let { s, x, y } = best
    for (let it = 0; it < 3; it++) {
      const q = pointAtStation(b, s)
      ;[x, y] = inA(q.utm)
      const qr = (q.bearing * Math.PI) / 180
      const slope = Math.sin(qr) * t[0] + Math.cos(qr) * t[1]
      const along = (x - px) * t[0] + (y - py) * t[1]
      if (Math.abs(slope) < 1e-6 || Math.abs(along) < 1e-7) break
      s = Math.min(lb, Math.max(0, s - along / slope))
    }
    const along = (x - px) * t[0] + (y - py) * t[1]
    // A refinement that ran off b's end keeps the net's point.
    if (Math.abs(along) > 0.01) ({ s, x, y } = best)
    out.push({ station, offset: (x - px) * r[0] + (y - py) * r[1], stationB: s, a: [px, py], b: [x, y] })
  }
  return out
}

/** The smallest, largest and mean distance of a spacing where `b` is beside `a`, or null. */
export function spacingSummary(samples) {
  const d = samples.filter(x => x.offset != null).map(x => Math.abs(x.offset))
  if (!d.length) return null
  return { min: Math.min(...d), max: Math.max(...d), mean: d.reduce((s, x) => s + x, 0) / d.length, n: d.length }
}

/** The sample nearest a station of `a`, or null. */
export function spacingAt(samples, station) {
  let best = null
  for (const x of samples) if (!best || Math.abs(x.station - station) < Math.abs(best.station - station)) best = x
  return best
}
