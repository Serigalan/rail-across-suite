// The simulation's results kept in this browser (IndexedDB), for the runs'
// worker (runsWorker.js): a timetable opened again simulates only what is
// new. A result depends on its request alone — and on the module that made
// it —: it is kept under the SHA-256 of the module's and the request's, so a
// new module, or a changed net, vehicle or stop, asks anew. The ones used
// least lately go when there are more than MAX.
//
// DB `rail-across-runs`, version 1:
//   results – keyPath `key`: { key, result }
//   used    – keyPath `key`, index `used`: { key, used } — when it was last asked for

const DB_NAME = 'rail-across-runs'
const MAX = 500

let opening = null

function openStore() {
  opening ??= new Promise((resolve, reject) => {
    const r = globalThis.indexedDB.open(DB_NAME, 1)
    r.onupgradeneeded = () => {
      const db = r.result
      db.createObjectStore('results', { keyPath: 'key' })
      db.createObjectStore('used', { keyPath: 'key' }).createIndex('used', 'used')
    }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  opening.catch(() => { opening = null })
  return opening
}

const done = (tx) => new Promise((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error) })
const answer = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error) })

/** The SHA-256 of bytes or a text, as hex. */
export async function sha256(data) {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, b => b.toString(16).padStart(2, '0')).join('')
}

async function stored(key) {
  const db = await openStore()
  const tx = db.transaction(['results', 'used'], 'readwrite')
  const hit = await answer(tx.objectStore('results').get(key))
  if (hit) tx.objectStore('used').put({ key, used: Date.now() })
  await done(tx)
  return hit?.result ?? null
}

let added = 0
async function store(key, result) {
  const db = await openStore()
  const tx = db.transaction(['results', 'used'], 'readwrite')
  tx.objectStore('results').put({ key, result })
  tx.objectStore('used').put({ key, used: Date.now() })
  await done(tx)
  // now and then: those used least lately given up, beyond MAX
  if (++added % 20 === 1) await prune(db)
}

async function prune(db) {
  const tx = db.transaction(['results', 'used'], 'readwrite')
  const used = tx.objectStore('used')
  let over = (await answer(used.count())) - MAX
  if (over > 0) {
    await new Promise((resolve, reject) => {
      const r = used.index('used').openCursor()
      r.onerror = () => reject(r.error)
      r.onsuccess = () => {
        const cursor = r.result
        if (!cursor || over-- <= 0) { resolve(); return }
        tx.objectStore('results').delete(cursor.primaryKey)
        cursor.delete()
        cursor.continue()
      }
    })
  }
  await done(tx)
}

/**
 * `simulate` with what it answered kept in this browser: `module` names the
 * module that answers (the SHA-256 of its bytes). Where the browser keeps
 * nothing — no IndexedDB, no room —, it simulates as it would.
 */
export function storedSimulation(simulate, module) {
  if (!globalThis.indexedDB || !globalThis.crypto?.subtle) return simulate
  return async (request) => {
    let key = null
    try {
      key = await sha256(`${module}\n${JSON.stringify(request)}`)
      const hit = await stored(key)
      if (hit) return hit
    } catch {
      // nothing kept to be had: simulated
    }
    const result = await simulate(request)
    if (key && !result?.error) store(key, result).catch(() => {})
    return result
  }
}
