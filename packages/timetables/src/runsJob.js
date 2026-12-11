import { coreModuleUrl } from '@rail-across/core/native'

// The page's side of the runs' worker (runsWorker.js): one worker for the
// page, kept between requests — its modules and the runs it made stay loaded
// in it. The net crosses once for each record (by an id the page gives it),
// the trains, vehicles and rules with every request; a newer request takes
// over from the one before.

let worker = null
let broken = false
let next = 0
let current = null   // { id, onRuns, resolve, reject }
const recordIds = new WeakMap()
let lastRecordId = 0
let sentRecord = null

/** Whether the runs can be made in a worker here: a browser that has them, and one that did not fail before. */
export const runsInWorker = () => typeof Worker !== 'undefined' && !broken

function stop(error) {
  worker?.terminate()
  worker = null
  sentRecord = null
  current?.reject(error)
  current = null
}

function start() {
  worker = new Worker(new URL('./runsWorker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data }) => {
    if (!current || data.id !== current.id) return
    if (data.runs) { current.onRuns(data.runs); return }
    const job = current
    current = null
    if (data.error) {
      // a module the worker cannot load is not there for the page either: it runs them itself
      broken = true
      job.reject(Object.assign(new Error(data.detail || data.error), { code: data.error }))
    } else job.resolve(data.done)
  }
  worker.onerror = (e) => { broken = true; stop(Object.assign(new Error(e.message || 'worker failed'), { code: 'no_worker' })) }
}

const recordIdOf = (record) => {
  if (!recordIds.has(record)) recordIds.set(record, ++lastRecordId)
  return recordIds.get(record)
}

/** The work for request `id` (runsOfWorker's promise's `id`) given up, where it is still at work: the page that asked is gone. */
export function cancelRuns(id) {
  if (!worker || current?.id !== id) return
  worker.postMessage({ cancel: true })
  current.resolve(null)
  current = null
}

/**
 * The runs of a timetable made in the worker: { stations, trains, entries,
 * dispatch } on `record`; `onRuns([[trainId, run]])` told of the trains run
 * for themselves as they come. Resolves to [[trainId, run]], the occupancy's
 * — the runs without their clocks (runsCompute.js, withClock) —, or to null
 * where a newer request took over or it was given up (cancelRuns, by the
 * promise's `id`); rejects where the worker failed.
 */
export function runsOfWorker(record, { stations, trains, entries, dispatch }, onRuns) {
  if (!worker) start()
  current?.resolve(null)
  const id = ++next
  const recordId = recordIdOf(record)
  const fresh = sentRecord !== recordId
  sentRecord = recordId
  const promise = new Promise((resolve, reject) => {
    current = { id, onRuns, resolve, reject }
    const base = document.baseURI
    try {
      worker.postMessage({
        id, coreUrl: coreModuleUrl(base), simUrl: new URL('sim/rail_across_sim.wasm', base).href,
        recordId, ...(fresh ? { record, stations } : {}), trains, dispatch,
        entries: entries.map(e => ({ key: e.key, version: e.version ?? null, vehicle: e.vehicle })),
      })
    } catch (err) {
      // what does not cross (a function in the net, say): the page runs them itself
      broken = true
      stop(Object.assign(new Error(err.message), { code: 'no_worker' }))
    }
  })
  promise.id = id
  return promise
}
