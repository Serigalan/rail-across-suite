import { findRideRoutes, maxSpeedRide } from '@rail-across/core/ride'
import { tracksOf } from './rideNet'

/**
 * The highest speed by the figures, off the page's thread: every way over
 * the net read for it (maxSpeedRide), and its speed laid back onto the
 * tracks it runs along — on each track at every metre the lowest any way
 * allows there, in either direction, with the criterion that governs it.
 */

const trackLength = (t) => (t.elements ?? []).reduce((s, e) => s + (e.length ?? 0), 0)

/** Runs of one value over a per-metre array: [{ from, to, speed, criterion }]; speed 0 where no speed holds. */
function runsOf(speed, why) {
  const out = []
  for (let i = 0; i < speed.length; i++) {
    const v = Number.isFinite(speed[i]) ? speed[i] : null
    const c = v === null ? null : why[i] ?? null
    const last = out[out.length - 1]
    if (last && last.speed === v && last.criterion === c) last.to = i + 1
    else out.push({ from: i, to: i + 1, speed: v, criterion: c })
  }
  return out
}

/**
 * Every track's highest speed: { tracks: { [trackId]: { length, runs } },
 * routes } — `runs` [{ from, to, speed, criterion }] in metres along the track,
 * `speed` [km/h] (0 where no speed holds every limit, null where no way read
 * it), `criterion` what stops the next step up. `routes` as findRideRoutes
 * gives them, or found here; `onProgress(done, total)` told after every way.
 * A way the core cannot read is left out and listed in `failed` ({ way,
 * tracks, error }).
 */
export function trackMaxSpeeds(net, settings, routes = null, onProgress = () => {}) {
  const ways = routes ?? findRideRoutes(net.tracks, net.switches, settings).routes
  const grids = new Map()
  for (const t of net.tracks) {
    const n = Math.max(1, Math.ceil(trackLength(t)))
    grids.set(t.id, { length: trackLength(t), speed: new Array(n).fill(Infinity), why: new Array(n).fill(null) })
  }
  const failed = []
  ways.forEach((route, k) => {
    let r
    try {
      r = maxSpeedRide(tracksOf(net, route), route, settings)
    } catch (err) {
      // a way that cannot be read says nothing; the others still count
      failed.push({ way: k, tracks: (route.pieces ?? []).map(p => p?.trackId).filter(Boolean), error: err?.message ?? String(err) })
      onProgress(k + 1, ways.length)
      return
    }
    // unread, or where the train was held to a turnout's speed: nothing of the track
    const unchecked = [...(r.unchecked ?? []).map(u => [u.from.offset, u.to.offset]), ...(r.held ?? [])]
    const offsets = r.offsets ?? [0]
    let piece = 0
    for (let i = 0; i < r.vmax.length; i++) {
      const x = i * r.grid
      if (unchecked.some(([a, b]) => x >= a && x <= b)) continue
      while (piece + 1 < route.pieces.length && x >= offsets[piece + 1]) piece++
      const p = route.pieces[piece]
      const g = grids.get(p.trackId)
      if (!g) continue
      const s = p.end >= p.start ? p.start + (x - offsets[piece]) : p.start - (x - offsets[piece])
      const at = Math.min(g.speed.length - 1, Math.max(0, Math.floor(s)))
      const v = r.vmax[i] ?? 0
      if (v < g.speed[at]) {
        g.speed[at] = v
        g.why[at] = r.governing[i] ?? null
      }
    }
    onProgress(k + 1, ways.length)
  })
  const tracks = {}
  for (const [id, g] of grids) tracks[id] = { length: g.length, runs: runsOf(g.speed, g.why) }
  return { tracks, routes: ways.length, failed }
}
