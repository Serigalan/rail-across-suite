/**
 * A cloud prepared for the browser's local version (decision 0030), in a
 * worker of its own (prepareWorker.js): `file` into the levels `levels` of
 * `cloud` (its row as the router made it, status `uploading`), in the cloud's
 * folder of the origin's private file system. `draco` ({ parts, layout }):
 * `file` is a container's compressed cloud, its Draco parts back to back.
 * Resolves `ready`, what the row then says of its levels, to report to the
 * router; `onProgress` hears the worker's progress — `{ bytes, totalBytes,
 * remaining, … }` while preparing, `{ phase: 'draco', share }` before —;
 * `signal` ends the worker, and the call with an AbortError.
 */
export function prepareLocalCloud(file, { projectId, cloud, levels, draco = null }, { onProgress, signal } = {}) {
  const worker = new Worker(new URL('./prepareWorker.js', import.meta.url), { type: 'module' })
  return new Promise((resolve, reject) => {
    const abort = () => { worker.terminate(); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort)
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') { onProgress?.(data); return }
      worker.terminate()
      if (data.type === 'prepare') resolve(data.ready)
      else reject(new Error(data.message))
    }
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'worker failed')) }
    worker.postMessage({ type: 'prepare', file, projectId, cloud, levels, draco, base: document.baseURI })
  })
}
