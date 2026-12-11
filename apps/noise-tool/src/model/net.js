import { utmToWgs84, wgs84ToUTM } from '@rail-across/core/geometry'
import { pointAtStation, trackLength } from '@rail-across/core/track'

/**
 * The net as the map draws it: every track a line of [lng, lat], looked at
 * every few metres and at every element's ends, each point with its station —
 * so a range is drawn from its stations, and a click finds the track and the
 * station nearest it.
 */

/** A track is looked at every this much [m] along a curve. */
const STEP = 8
/** WGS84's semi-major axis [m]: metres per degree, near enough for picking. */
const A = 6378137

/** The drawing of the tracks: Map id → { id, track, length, points: [{ s, ll: [lng, lat] }] }. */
export function netLines(tracks) {
  const out = new Map()
  for (const track of tracks ?? []) {
    const length = trackLength(track)
    if (!(length > 0)) continue
    const stations = new Set([0, length])
    let s = 0
    for (const el of track.elements ?? []) {
      const n = el.elementType === 'straight' ? 1 : Math.max(2, Math.ceil(el.length / STEP))
      for (let i = 0; i <= n; i++) stations.add(Math.min(length, s + el.length * i / n))
      s += el.length
    }
    const points = [...stations].sort((a, b) => a - b).map(st => ({ s: st, ll: lngLatAt(track, st) })).filter(p => p.ll)
    if (points.length >= 2) out.set(track.id, { id: track.id, track, length, points })
  }
  return out
}

/** The point of a track at a station, as [lng, lat], or null. */
export function lngLatAt(track, station) {
  const p = pointAtStation(track, station)
  return p ? utmToWgs84(p.utm.easting, p.utm.northing, track.epsg) : null
}

/** The part of a track between two stations, as a line of [lng, lat]. */
export function stretch(lines, trackId, from, to) {
  const t = lines.get(trackId)
  if (!t) return []
  const a = Math.max(0, Math.min(from, to)), b = Math.min(t.length, Math.max(from, to))
  return [lngLatAt(t.track, a), ...t.points.filter(p => p.s > a && p.s < b).map(p => p.ll), lngLatAt(t.track, b)].filter(Boolean)
}

/** The bounds of the net: [[west, south], [east, north]], or null. */
export function boundsOf(lines) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity
  for (const t of lines.values()) {
    for (const { ll: [x, y] } of t.points) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
  }
  return Number.isFinite(w) ? [[w, s], [e, n]] : null
}

/**
 * The track and station nearest a point [lng, lat], within `reach` [m]: {
 * trackId, station, d } or null.
 */
export function nearest(lines, ll, reach = Infinity) {
  const kx = A * Math.cos(ll[1] * Math.PI / 180) * Math.PI / 180, ky = A * Math.PI / 180
  const xy = ([x, y]) => [(x - ll[0]) * kx, (y - ll[1]) * ky]
  let best = null
  for (const t of lines.values()) {
    for (let i = 1; i < t.points.length; i++) {
      const a = xy(t.points[i - 1].ll), b = xy(t.points[i].ll)
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const len2 = dx * dx + dy * dy
      const u = len2 ? Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / len2)) : 0
      const d = Math.hypot(a[0] + u * dx, a[1] + u * dy)
      if (d <= reach && (!best || d < best.d)) {
        best = { trackId: t.id, station: t.points[i - 1].s + u * (t.points[i].s - t.points[i - 1].s), d }
      }
    }
  }
  return best
}

/**
 * A noise barrier as the map draws it: beside its track on its side (right
 * where it names none) at its offset, every few metres — as the study lays it.
 */
export function barrierLine(lines, barrier, defaultOffset = 3.8) {
  const at = barrier?.at
  const t = at && lines.get(at.trackId)
  if (!t) return []
  const lo = Math.max(0, Math.min(at.startStation, at.endStation)), hi = Math.min(t.length, Math.max(at.startStation, at.endStation))
  if (!(hi - lo > 1e-6)) return []
  const offset = barrier.offset >= 0 ? barrier.offset : defaultOffset
  const left = at.side === 'left'
  const n = Math.max(1, Math.ceil((hi - lo) / 5))
  const out = []
  for (let i = 0; i <= n; i++) {
    const p = pointAtStation(t.track, lo + (hi - lo) * i / n)
    if (!p) continue
    const b = p.bearing * Math.PI / 180
    // the right of the direction of stationing is (cos, −sin) for a bearing from grid north, clockwise
    const [nx, ny] = left ? [-Math.cos(b), Math.sin(b)] : [Math.cos(b), -Math.sin(b)]
    const ll = utmToWgs84(p.utm.easting + offset * nx, p.utm.northing + offset * ny, t.track.epsg)
    if (ll) out.push(ll)
  }
  return out
}

/** A way over the net ([{ trackId, start, end }]) as lines of [lng, lat], one a piece. */
export const pathLines = (lines, path) => (path ?? []).map(p => stretch(lines, p.trackId, p.start, p.end)).filter(l => l.length >= 2)

/** The plane a click is put in: the nearest track's, within `reach` [m], else the first track's; null without tracks. */
export function planeAt(lines, ll, reach = 5000) {
  const near = nearest(lines, ll, reach)
  const t = (near && lines.get(near.trackId)) ?? lines.values().next().value
  return t?.track?.epsg ?? null
}

/** A point [lng, lat] in the plane `epsg`: [easting, northing]. */
export function planePoint(ll, epsg) {
  const p = wgs84ToUTM(ll, epsg)
  return [p.easting, p.northing]
}
