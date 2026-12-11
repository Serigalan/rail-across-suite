import { prepareLocalCloud } from '@rail-across/pointcloud/local'

/** A worker that reads a chosen file (pointCloudWorker): the Rust module reads files only there, synchronously. */
const readWorker = () => new Worker(new URL('./pointCloudWorker.js', import.meta.url), { type: 'module' })

/**
 * A file chosen to be loaded onto the server, read in the browser only so far
 * as the form needs it: its header (format, points, box, the system it
 * states), sent along with the file, and its first points, to read the
 * coordinates before choosing their system. The tiles are the server's — in
 * the browser's local version the page's, prepared here (prepareLocally).
 */

/**
 * One question to a worker of its own, answered once: `{ type, header, … }`;
 * `{ type: 'progress' }` on the way goes to `onProgress`. `signal` ends the
 * worker, and the question with an AbortError.
 */
function ask(message, { onProgress, signal } = {}) {
  const worker = readWorker()
  return new Promise((resolve, reject) => {
    const abort = () => { worker.terminate(); reject(Object.assign(new Error('aborted'), { name: 'AbortError' })) }
    if (signal?.aborted) return abort()
    signal?.addEventListener('abort', abort)
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') { onProgress?.(data); return }
      worker.terminate()
      if (data.type === message.type) resolve(data)
      else reject(new Error(data.message))
    }
    worker.onerror = (e) => { worker.terminate(); reject(new Error(e.message || 'worker failed')) }
    worker.postMessage({ ...message, base: document.baseURI })
  })
}

/** The header of a file — LAS, LAZ or E57 — read in a worker. */
export const readFileHeader = async (file) => (await ask({ type: 'header', file })).header

/**
 * How fine a file is and how big its export file would be at each resolution
 * offered, from its first points, read in a worker (readResolution).
 */
export const readFileResolution = async (file) => (await ask({ type: 'resolution', file })).resolution

/**
 * The file thinned to `voxel` [m] (null: every point) and packed as LAZ, in a
 * worker, before it is uploaded — the export file the server would make:
 * resolves `{ blob, points, bytes, voxel, pointFormat }`; `onProgress({ share })`.
 */
export const thinDelivery = async (file, voxel, { onProgress, signal } = {}) =>
  (await ask({ type: 'thin', file, voxel }, { onProgress, signal })).thinned

/**
 * The delivery prepared in a worker for the browser's local version (decision
 * 0030): its levels `levels` into the cloud's folder of the origin's private
 * file system. `cloud` is its row as the router made it. Resolves `ready`, what
 * the row then says of its levels; `onProgress({ bytes, totalBytes, remaining,
 * … })`; `signal` ends the worker.
 */
export const prepareLocally = (file, { projectId, cloud, levels }, { onProgress, signal } = {}) =>
  prepareLocalCloud(file, { projectId, cloud, levels }, { onProgress, signal })

/** The first `count` points of a file, read in a worker: resolves to `{ header, points }`. */
export async function previewPoints(file, count) {
  const { header, points } = await ask({ type: 'preview', file, count })
  return { header, points }
}
