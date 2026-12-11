import { optimizerModuleUrl } from './optimizerRun'

// Several workers for the optimizer at once (decision 0029): each its own
// module, the requests of one run shared out among them as each comes free.
// The workers are kept between runs (each module and catalogue stays loaded);
// a run given up (`signal`) or failing takes its workers with it — a
// computation cannot be stopped otherwise.

const FAILURES = new Set(['optimizer_missing', 'internal', 'invalid_request'])
const idle = []

/** How many workers a run takes at most: the cores less one for the page, 1 to 8. */
function poolSize() {
  const cores = globalThis.navigator?.hardwareConcurrency || 2
  return Math.max(1, Math.min(8, cores - 1))
}

function failure(code, detail) {
  const err = new Error(detail || code)
  err.name = 'OptimizerModuleError'
  err.code = code
  return err
}

/**
 * The optimizer module's answers to `requests` under `op`, in their order,
 * computed by up to `size` workers at once. `onDone(done, total)` after each
 * answer. Rejects where the module cannot answer one (an error with `code`
 * 'optimizer_missing', 'internal' or 'invalid_request'), with an AbortError
 * when `signal` aborts.
 */
export function runOptimizerPool(op, requests, { signal, onDone, size = poolSize() } = {}) {
  if (typeof Worker === 'undefined') return Promise.reject(failure('optimizer_missing', 'no workers here'))
  if (signal?.aborted) return Promise.reject(new DOMException('stopped', 'AbortError'))
  if (!requests.length) return Promise.resolve([])
  const url = optimizerModuleUrl(document.baseURI)
  const count = Math.max(1, Math.min(size, requests.length))
  const workers = []
  while (workers.length < count) {
    workers.push(idle.pop() ?? new Worker(new URL('./optimizerWorker.js', import.meta.url), { type: 'module' }))
  }
  return new Promise((resolve, reject) => {
    const answers = new Array(requests.length)
    let next = 0
    let done = 0
    let over = false
    const finish = (error) => {
      if (over) return
      over = true
      signal?.removeEventListener('abort', abort)
      for (const w of workers) { w.onmessage = null; w.onerror = null }
      if (error) {
        for (const w of workers) w.terminate()
        reject(error)
      } else {
        idle.push(...workers)
        resolve(answers)
      }
    }
    function abort() { finish(new DOMException('stopped', 'AbortError')) }
    signal?.addEventListener('abort', abort, { once: true })
    const give = (w) => {
      if (next >= requests.length) return
      const id = next++
      w.postMessage({ id, url, op, request: requests[id] })
    }
    for (const w of workers) {
      w.onmessage = ({ data: { id, answer } }) => {
        if (FAILURES.has(answer?.error)) { finish(failure(answer.error, answer.detail)); return }
        answers[id] = answer
        done += 1
        onDone?.(done, requests.length)
        if (done === requests.length) finish(null)
        else give(w)
      }
      w.onerror = (e) => finish(failure('internal', e.message || 'worker failed'))
      give(w)
    }
  })
}
