import { turnoutArea, turnoutAreaBest, turnoutAreaNext, turnoutAreaVariants } from '@rail-across/core/switch'
import { nativeModule } from '@rail-across/core/native'

// At most this many workers at once — each holds the project and a Rust module.
const MAX_WORKERS = 6
// The planes of so many variants are one worker's task at a time.
const PART = 50

/**
 * The core's turnoutArea in workers (turnoutAreaWorker.js), with the page's
 * Rust module, so the page stays responsive for the seconds it takes — and
 * shared out among a few of them: first the variant that holds nothing worked
 * out whole (which tracks it couples, the others' planes take), then all
 * turnoutAreaVariants() variants judged by their planes, in parts of PART,
 * then the most promising worked out whole (turnoutAreaNext);
 * turnoutAreaBest brings it together. `onProgress({ stage, done, of })`
 * follows it: stage 'planes' (variants judged), then 'whole' (variants worked
 * out whole). Where workers are not to be had (the tests) it runs in place.
 * `signal` stops it.
 */
export async function turnoutAreaInWorker(tracks, switches, ask, { signal, onProgress } = {}) {
  if (typeof Worker === 'undefined') return turnoutArea(tracks, switches, ask)
  const of = turnoutAreaVariants()
  const cores = Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 1)
  const workers = Array.from({ length: Math.min(Math.ceil(of / PART), cores, MAX_WORKERS) },
    () => new Worker(new URL('./turnoutAreaWorker.js', import.meta.url), { type: 'module' }))
  const native = nativeModule()
  const started = new Set()
  let stop = null
  const stopped = new Promise((_, reject) => { stop = reject })
  stopped.catch(() => {})   // stopped after it was done: nobody waits for it
  signal?.addEventListener('abort', () => stop(new DOMException('stopped', 'AbortError')), { once: true })
  // One task for one worker: the project and the module go with its first, and it keeps them.
  const run = (worker, part) => new Promise((resolve, reject) => {
    worker.onmessage = (e) => (e.data.ok ? resolve(e.data.result) : reject(new Error(e.data.message)))
    worker.onerror = (e) => reject(new Error(e.message || 'worker failed'))
    const first = !started.has(worker)
    started.add(worker)
    worker.postMessage({ ...(first ? { tracks, switches, native } : {}), ask: { ...ask, ...part } })
  })
  // Tasks shared out: each worker takes the next as soon as it has handed in the one before.
  const share = (tasks, each) => {
    let next = 0
    const out = new Array(tasks.length)
    const go = async (worker) => {
      while (next < tasks.length) {
        const k = next++
        out[k] = await run(worker, tasks[k])
        each?.(out[k])
      }
    }
    return Promise.race([Promise.all(workers.slice(0, Math.max(1, Math.min(workers.length, tasks.length))).map(go)).then(() => out), stopped])
  }
  try {
    const [first] = await share([{ variant: 0 }])
    const coupled = first?.report?.coupled
    const parts = []
    for (let from = 0; from < of; from += PART) parts.push({ variants: [from, Math.min(of, from + PART)], ...(coupled ? { coupled } : {}) })
    let done = 0
    onProgress?.({ stage: 'planes', done, of })
    const planes = await share(parts, (p) => { done += p.variants?.length ?? PART; onProgress?.({ stage: 'planes', done, of }) })
    const wrong = planes.find(p => typeof p.error === 'string')
    if (wrong) return wrong
    const next = turnoutAreaNext(planes, [first], of)
    const whole = next.length + 1
    let worked = 1
    onProgress?.({ stage: 'whole', done: worked, of: whole })
    const results = [first, ...await share(next.map(variant => ({ variant })), () => onProgress?.({ stage: 'whole', done: ++worked, of: whole }))]
    return turnoutAreaBest(planes, results)
  } finally {
    workers.forEach(w => w.terminate())
  }
}
