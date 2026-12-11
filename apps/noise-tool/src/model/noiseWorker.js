import { loadNative } from '@rail-across/core/native'
import { runWith } from '@rail-across/running-times'
import { BUILT_IN } from '@rail-across/vehicles'
import { studyOf } from './study.js'

// The noise study off the page's thread: the core's module and the
// simulation module loaded here the first time (from the URLs the page hands
// over), kept for the requests after. A request { id, coreUrl, simUrl, record,
// domain, settings } is answered { id, answer } — or { id, answer: { error } }:
// `core_missing` where the core's module cannot be loaded, `internal` with its
// `detail` where the study failed. Without the simulation module the design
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

self.onmessage = async ({ data: { id, coreUrl, simUrl, record, domain, settings } }) => {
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
  try {
    const simulate = sim ? (request) => runWith(sim, request) : null
    self.postMessage({ id, answer: studyOf(record, domain, settings, BUILT_IN, simulate) })
  } catch (err) {
    self.postMessage({ id, answer: { error: 'internal', detail: err.message ?? String(err) } })
  }
}
