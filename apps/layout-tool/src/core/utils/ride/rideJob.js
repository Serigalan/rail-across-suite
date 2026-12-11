// One worker for the physical figures, kept between requests (the modules
// stay loaded in it). A request given up (`signal`) while the worker still
// computes takes the worker with it — a computation cannot be stopped
// otherwise —; the next request starts a fresh one.
import { coreModuleUrl } from '@rail-across/core/native'

let worker = null
const waiting = new Map()   // id → { resolve, reject, onProgress }
let next = 0

/** A request the worker could not answer: `code` 'core_missing', 'internal' or 'no_worker'. */
class RideError extends Error {
  constructor(code, detail) {
    super(detail || code)
    this.name = 'RideError'
    this.code = code
  }
}

function stopWorker(error) {
  worker?.terminate()
  worker = null
  for (const { reject } of waiting.values()) reject(error)
  waiting.clear()
}

function startWorker() {
  worker = new Worker(new URL('./rideWorker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, progress, answer } }) => {
    const job = waiting.get(id)
    if (!job) return
    if (progress) { job.onProgress?.(progress); return }
    waiting.delete(id)
    if (answer?.error) job.reject(new RideError(answer.error, answer.detail))
    else job.resolve(answer)
  }
  worker.onerror = (e) => stopWorker(new RideError('internal', e.message || 'worker failed'))
}

/** Where the page finds the two modules: the core's at the site's root (coreModuleUrl), the simulation's beside it. */
const moduleUrls = (base) => ({
  coreUrl: coreModuleUrl(base),
  simUrl: new URL('sim/rail_across_sim.wasm', base).href,
})

/**
 * The worker's answer to a request: `kind` 'all' (every way and its
 * figures), 'route' (one way with its curves) or 'vmax' (every track's highest
 * speed by the figures), `payload` { net, settings, route?, routes? }. `onProgress({ done, total })` is told while it goes.
 */
export function runRide(kind, payload, { signal, onProgress } = {}) {
  if (typeof Worker === 'undefined') return Promise.reject(new RideError('no_worker'))
  if (signal?.aborted) return Promise.reject(new DOMException('stopped', 'AbortError'))
  if (!worker) startWorker()
  const id = ++next
  return new Promise((resolve, reject) => {
    const abort = () => {
      if (waiting.has(id)) stopWorker(new DOMException('stopped', 'AbortError'))
    }
    signal?.addEventListener('abort', abort, { once: true })
    const done = (fn) => (value) => { signal?.removeEventListener('abort', abort); fn(value) }
    waiting.set(id, { resolve: done(resolve), reject: done(reject), onProgress })
    worker.postMessage({ id, kind, ...moduleUrls(document.baseURI), ...payload })
  })
}
