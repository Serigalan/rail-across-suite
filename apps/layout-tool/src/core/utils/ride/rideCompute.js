import { evaluateRide, findRideRoutes } from '@rail-across/core/ride'
import { rideRequests, profileOf } from './rideProfiles'
import { tracksOf } from './rideNet'

/**
 * The run of the physical figures, off the page's thread or in a test: the
 * ways over the net, for each the trains' runs (`simulate(request)` → the
 * simulation's answer, or null where there is no simulation: the design
 * speeds stand in) and its figures. Plain functions of what they are given;
 * the worker (rideWorker.js) loads the modules and hands them in.
 */

/** The speeds of the three runs over a way, as evaluateRide takes them. */
function profilesFor(net, route, settings, vehicles, simulate) {
  if (!simulate) return {}
  const requests = rideRequests({ tracks: tracksOf(net, route), switches: net.switches }, route, settings, vehicles)
  const out = {}
  for (const kind of ['coach', 'fast', 'slow']) {
    const r = requests[kind]
    if (!r) continue
    let answer = null
    try {
      answer = simulate(r.request)
    } catch {
      answer = null
    }
    const p = profileOf(answer, r.vehicle)
    if (p) out[kind] = p
  }
  return out
}

/** The figures of one way; `series` the curves for its diagrams too. */
export function evaluateRoute(net, route, settings, vehicles, simulate, series = false) {
  const profiles = profilesFor(net, route, settings, vehicles, simulate)
  return evaluateRide(tracksOf(net, route), route, profiles, settings, { series })
}

/**
 * Every way over `net` and its figures, `onProgress(done, total)` told as it
 * goes: { routes: [{ index, pieces, junctions, end, length, summary, findings, unchecked, trains }], truncated }.
 */
export function runAll(net, settings, vehicles, simulate, onProgress = () => {}) {
  const { routes, truncated } = findRideRoutes(net.tracks, net.switches, settings)
  onProgress(0, routes.length)
  const out = []
  routes.forEach((route, index) => {
    let r
    try {
      r = evaluateRoute(net, route, settings, vehicles, simulate, false)
    } catch (err) {
      r = { error: err.message ?? String(err), summary: {}, findings: [], unchecked: [], length: 0 }
    }
    out.push({ index, pieces: route.pieces, junctions: route.junctions, end: route.end, ...r })
    onProgress(index + 1, routes.length)
  })
  return { routes: out, truncated }
}
