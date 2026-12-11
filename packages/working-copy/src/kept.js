// What is committed in this browser and not checked in yet, of the things a
// project keeps on the server beside its variants — its timetables — and of
// the suite's vehicles (decision 0017): the working copy of what has no
// revisions. One entry per thing changed, in IndexedDB beside the working
// copies of the variants, but in a database of its own, so that a tab open on
// the old database is not in the way.
//
// DB `rail-across-kept`, version 1, one object store:
//   kept – keyPath `key` (`<kind>:<id>`), one entry per thing committed:
//          { key, kind, id, projectId, version, value, updatedAt } — `id` the
//          server's (one made here for a thing new here, `isNew`), `version`
//          the server's version it rests on (null for a new one), `value` the
//          thing as committed.
//
// A tool commits into it, checks in from it — the entry goes when the server
// took it — and reads it over what the server holds, so the next tool, and
// the start page, see what is committed.

const DB_NAME = 'rail-across-kept'
const DB_VERSION = 1
const KEPT = 'kept'

let dbPromise = null

function openKept() {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    const r = globalThis.indexedDB.open(DB_NAME, DB_VERSION)
    r.onupgradeneeded = () => {
      const db = r.result
      if (!db.objectStoreNames.contains(KEPT)) db.createObjectStore(KEPT, { keyPath: 'key' })
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  dbPromise.catch(() => { dbPromise = null })
  return dbPromise
}

const asPromise = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })
const finished = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error) })

/** The key of a thing of a kind. */
export const keptKey = (kind, id) => `${kind}:${id}`

/** An id for a thing made here, until the server gives it its own. */
export const newKeptId = () => `new-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(16).slice(2)}`}`

/** Whether an id is one made here. */
export const isNewKeptId = (id) => typeof id === 'string' && id.startsWith('new-')

/** Every entry of a kind — of a project where `projectId` is given —, [] where the browser keeps none. */
export async function keptOf(kind, projectId = undefined) {
  try {
    const db = await openKept()
    const tx = db.transaction(KEPT, 'readonly')
    const all = await asPromise(tx.objectStore(KEPT).getAll())
    await finished(tx)
    return all.filter(e => e.kind === kind && (projectId === undefined || e.projectId === projectId))
  } catch {
    return []
  }
}

/** Every entry, of all kinds. */
export async function allKept() {
  try {
    const db = await openKept()
    const tx = db.transaction(KEPT, 'readonly')
    const all = await asPromise(tx.objectStore(KEPT).getAll())
    await finished(tx)
    return all
  } catch {
    return []
  }
}

/** Commit a thing: { kind, id, projectId, version, value }. The entry as kept. */
export async function keep({ kind, id, projectId = null, version = null, value }) {
  const entry = { key: keptKey(kind, id), kind, id, projectId, version, value, isNew: isNewKeptId(id), updatedAt: new Date().toISOString() }
  const db = await openKept()
  const tx = db.transaction(KEPT, 'readwrite')
  tx.objectStore(KEPT).put(entry)
  await finished(tx)
  return entry
}

/** Throw a committed thing away — checked in, or discarded. */
export async function unkeep(kind, id) {
  const db = await openKept()
  const tx = db.transaction(KEPT, 'readwrite')
  tx.objectStore(KEPT).delete(keptKey(kind, id))
  await finished(tx)
}
