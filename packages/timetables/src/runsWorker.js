import { loadNative } from '@rail-across/core/native'
import { runWith } from '@rail-across/running-times'
import { computeRuns, GONE, portable } from './runsCompute.js'
import { sha256, storedSimulation } from './simStore.js'

// The runs of a timetable off the page's thread (useRuns, runsJob.js): the
// core's module and the simulation module loaded here the first time, from
// the URLs the page hands over, and kept; so are the runs made, by the net
// they were made on. A request:
//
//   { id, coreUrl, simUrl, recordId, record?, stations?, trains, entries, dispatch }
//
// `record` and its `stations` only where `recordId` is new to the worker. A newer request takes
// over from an older one at its next run; { cancel: true } stops the one at work. Answers { id, runs: [[trainId, run]] }
// while it goes — the trains run for themselves, a few at a time — and then
// { id, done: [[trainId, run]] }, the occupancy's; or { id, error } where a
// module cannot be loaded ('core_missing', 'sim_missing') or the work failed.
// The runs without their clocks (portable): the page makes them again. What
// the simulation answered is kept in this browser (simStore.js), so a
// timetable opened again simulates only what changed.

let core = null
let simulate = null   // the module's simulation, its results kept in this browser (simStore.js) — one function, so that runTrain knows its results again
let net = { id: null, record: null, stations: null, byKey: new Map() }
let latest = 0

async function loadSim(url) {
  const response = await fetch(url, { cache: 'no-cache' })
  if (!response.ok) throw new Error('sim_missing')
  const bytes = await response.arrayBuffer()
  const { instance } = await WebAssembly.instantiate(bytes)
  const module = await sha256(new Uint8Array(bytes)).catch(() => null)
  const run = async (request) => runWith(instance.exports, request)
  return module ? storedSimulation(run, module) : run
}

/** Lets the messages waiting in — a newer request, if one came —, every few runs: a timer each time would cost more than the runs. */
let paused = 0
const pause = () => {
  if (Date.now() - paused < 30) return null
  return new Promise(resolve => setTimeout(() => { paused = Date.now(); resolve() }, 0))
}

/** How often the runs made so far are sent [ms]. */
const EVERY = 150

self.onmessage = async ({ data }) => {
  if (data.cancel) { latest = 0; return }
  const { id, coreUrl, simUrl, recordId, record, stations, trains, entries, dispatch } = data
  latest = id
  try {
    core ??= (await loadNative(coreUrl)) ? true : null
  } catch {
    core = null
  }
  if (!core) { self.postMessage({ id, error: 'core_missing' }); return }
  try {
    simulate ??= await loadSim(simUrl)
  } catch {
    self.postMessage({ id, error: 'sim_missing' })
    return
  }
  if (net.id !== recordId) {
    if (!record) { self.postMessage({ id, error: 'record_missing' }); return }
    net = { id: recordId, record, stations, byKey: new Map() }
  }
  const byEntry = new Map(entries.map(e => [e.key, e]))
  let batch = []
  let sent = Date.now()
  const flush = () => {
    if (batch.length) self.postMessage({ id, runs: batch })
    batch = []
    sent = Date.now()
  }
  try {
    const placed = await computeRuns({
      record: net.record, stations: net.stations, trains, dispatch,
      entryOf: (train) => byEntry.get(train.vehicle) ?? null,
      simulate,
      byKey: net.byKey,
      onRun: (trainId, run) => {
        batch.push([trainId, portable(run)])
        if (Date.now() - sent >= EVERY) flush()
      },
      gone: () => latest !== id,
      pause,
    })
    flush()
    if (latest === id) self.postMessage({ id, done: [...placed].map(([trainId, run]) => [trainId, portable(run)]) })
  } catch (err) {
    if (err === GONE) return
    self.postMessage({ id, error: 'internal', detail: String(err?.message ?? err) })
  }
}
