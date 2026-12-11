import { loadNative } from '@rail-across/core/native'
import { runWith } from '@rail-across/running-times'
import { BUILT_IN } from '@rail-across/vehicles'
import { evaluateRoute, runAll } from './rideCompute'
import { trackMaxSpeeds } from './rideSpeedCompute'

// The physical figures off the page's thread: the core's module and the
// simulation module loaded here the first time (from the URLs the page
// hands over), kept for the requests after. A request:
//
//   { id, kind: 'all', net, settings }            every way and its figures
//   { id, kind: 'route', net, settings, route }    one way with its curves
//   { id, kind: 'vmax', net, settings, routes? }   every track's highest speed by the figures
//
// Answers { id, progress: { done, total } } while it goes and then
// { id, answer } — or { id, answer: { error } }: `core_missing` where the
// core's module cannot be loaded. Without the simulation module the design
// speeds stand in for the trains' runs (answer.simulated false).

let core = null
let sim = undefined   // the simulation's exports, null where there is none

async function loadSim(url) {
  try {
    const response = await fetch(url, { cache: 'no-cache' })
    if (!response.ok) return null
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer())
    return instance.exports
  } catch {
    return null
  }
}

self.onmessage = async ({ data: { id, kind, coreUrl, simUrl, net, settings, route, routes } }) => {
  try {
    core ??= await loadNative(coreUrl).then(ok => (ok ? true : null))
  } catch {
    core = null
  }
  if (!core) {
    self.postMessage({ id, answer: { error: 'core_missing' } })
    return
  }
  if (sim === undefined) sim = await loadSim(simUrl)
  const simulate = sim ? (request) => runWith(sim, request) : null
  try {
    if (kind === 'vmax') {
      let last = 0
      const answer = trackMaxSpeeds(net, settings, routes ?? null, (done, total) => {
        const now = Date.now()
        if (done === total || now - last > 150) {
          last = now
          self.postMessage({ id, progress: { done, total } })
        }
      })
      self.postMessage({ id, answer })
      return
    }
    if (kind === 'route') {
      self.postMessage({ id, answer: { ...evaluateRoute(net, route, settings, BUILT_IN, simulate, true), simulated: !!sim } })
      return
    }
    let last = 0
    const answer = runAll(net, settings, BUILT_IN, simulate, (done, total) => {
      const now = Date.now()
      if (done === total || now - last > 150) {
        last = now
        self.postMessage({ id, progress: { done, total } })
      }
    })
    self.postMessage({ id, answer: { ...answer, simulated: !!sim } })
  } catch (err) {
    self.postMessage({ id, answer: { error: 'internal', detail: err.message ?? String(err) } })
  }
}
