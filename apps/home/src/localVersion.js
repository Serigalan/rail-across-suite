// The local version's data (decision 0028): the database of the project
// server that runs in this browser's service worker (public/local-sw.js) —
// saved as one file, loaded from one, or emptied. The worker answers on a
// message channel.

/** Ask the service worker of this page: resolves its answer, rejects its error. */
async function askWorker(message, transfer = []) {
  const worker = navigator.serviceWorker?.controller
  if (!worker) throw Object.assign(new Error('no_worker'), { code: 'local_no_worker' })
  const channel = new MessageChannel()
  const answer = new Promise((resolve, reject) => {
    channel.port1.onmessage = ({ data }) => (data?.ok ? resolve(data) : reject(Object.assign(new Error(data?.error ?? 'failed'), { code: 'local_failed' })))
  })
  worker.postMessage(message, [channel.port2, ...transfer])
  return answer
}

/** The name the saved database goes by: the day it was saved. */
export const databaseFileName = (date = new Date()) => `rail-across-lokal-${date.toISOString().slice(0, 10)}.sqlite`

/** Have the browser save the local database as one file. */
export async function saveDatabase() {
  const { bytes } = await askWorker({ type: 'export' })
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.sqlite3' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: databaseFileName() })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** SQLite's files begin so. */
const SQLITE_MAGIC = 'SQLite format 3\u0000'

/** Whether `bytes` are an SQLite database. */
export const isDatabase = (bytes) => bytes.length >= 16 && String.fromCharCode(...bytes.subarray(0, 16)) === SQLITE_MAGIC

/** Put the database in `file` in the place of the local one. */
export async function loadDatabase(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (!isDatabase(bytes)) throw Object.assign(new Error('not_a_database'), { code: 'local_not_database' })
  await askWorker({ type: 'import', bytes: bytes.buffer }, [bytes.buffer])
}

/** Empty the local database: every project of this browser gone. */
export const resetDatabase = () => askWorker({ type: 'reset' })
