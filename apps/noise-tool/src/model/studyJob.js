// One worker for the noise study, kept between requests (the modules stay
// loaded in it). A new request while the worker still computes takes the
// worker with it — a computation cannot be stopped otherwise —, and starts a
// fresh one.
import { coreModuleUrl } from '@rail-across/core/native'

let worker = null
let waiting = null   // { id, resolve, reject }
let next = 0

/** A request the worker could not answer: `code` 'core_missing', 'internal' or 'no_worker'. */
export class StudyError extends Error {
  constructor(code, detail) {
    super(detail || code)
    this.name = 'StudyError'
    this.code = code
  }
}

function stopWorker(error) {
  worker?.terminate()
  worker = null
  waiting?.reject(error)
  waiting = null
}

function startWorker() {
  worker = new Worker(new URL('./noiseWorker.js', import.meta.url), { type: 'module' })
  worker.onmessage = ({ data: { id, answer } }) => {
    if (!waiting || waiting.id !== id) return
    const job = waiting
    waiting = null
    if (answer?.error) job.reject(new StudyError(answer.error, answer.detail))
    else job.resolve(answer)
  }
  worker.onerror = (e) => stopWorker(new StudyError('internal', e.message || 'worker failed'))
}

/** The study of `record` with its layer `domain` and the assumptions `settings`, computed in the worker. */
export function runStudy({ record, domain, settings }) {
  if (typeof Worker === 'undefined') return Promise.reject(new StudyError('no_worker'))
  if (waiting) stopWorker(new DOMException('stopped', 'AbortError'))
  if (!worker) startWorker()
  const id = ++next
  const base = document.baseURI
  return new Promise((resolve, reject) => {
    waiting = { id, resolve, reject }
    worker.postMessage({
      id, record, domain, settings,
      coreUrl: coreModuleUrl(base),
      simUrl: new URL('sim/rail_across_sim.wasm', base).href,
    })
  })
}
