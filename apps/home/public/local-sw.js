// The service worker of the local version (decision 0028), at /local/local-sw.js
// with the scope /local/: Rail-Across in this browser alone.
//
// - Every request to /api from a page of the local version is answered here, by
//   the project server's router compiled to WebAssembly (crates/server-wasm,
//   local-server.wasm) in its local mode: one user, no sign-in. Its database
//   lies in memory and is kept in IndexedDB after every request that wrote to
//   it, so it is there again when the worker or the browser starts anew.
// - The suite's files come from the server, under /local/ with the header
//   X-RA-Local (Caddy then gives the page, not this worker's start), and are
//   kept in the cache: once loaded, the local version opens without a network.
// - The point clouds (decision 0030) lie in the origin's private file system,
//   local-clouds/<project>/<cloud>/, prepared there by the Layout-Tool's worker
//   (its localClouds.js names the same folder). The router answers a request for
//   one of their files with its path in X-RA-Local-File — for ranges, them,
//   checked, as the body — and this worker reads it; X-RA-Local-Remove asks it
//   to remove a deleted cloud's folder.
//
// No module syntax: a classic worker script, as every browser takes it.

const VERSION = 'v1'
const FILES = `rail-across-local-files-${VERSION}`
const STORE_DB = 'rail-across-local'
const STORE = 'database'
const KEY = 'main'
const MODULE = '/local/local-server.wasm'
const CLOUDS = 'local-clouds'
const LOCAL_FILE = 'x-ra-local-file'
const LOCAL_REMOVE = 'x-ra-local-remove'

self.addEventListener('install', (event) => {
  // The module is fetched now, so a first request does not wait for it as long.
  event.waitUntil(siteFile(MODULE).then(() => self.skipWaiting(), () => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('rail-across-local-files-') && name !== FILES) await caches.delete(name)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    event.respondWith(api(event.request, url))
    return
  }
  if (event.request.method !== 'GET' && event.request.method !== 'HEAD') return
  // A file of the site: under /local/ as asked, else the same file under /local/
  // (the start page names its files from the root).
  const path = url.pathname === '/local' || url.pathname.startsWith('/local/') ? url.pathname : `/local${url.pathname}`
  event.respondWith(site(event.request, path + url.search))
})

// The page asks for the database's bytes (a backup) or hands bytes in to take its place.
self.addEventListener('message', (event) => {
  // A page loaded past the worker (a forced reload) asks to be answered by it again.
  if (event.data?.type === 'claim') {
    event.waitUntil(self.clients.claim())
    return
  }
  const port = event.ports[0]
  if (!port) return
  const { type, bytes } = event.data ?? {}
  // In the queue of the requests: none writes into a database that is being replaced.
  event.waitUntil(queue = queue.then(async () => {
    try {
      if (type === 'export') {
        const server = await ready()
        port.postMessage({ ok: true, bytes: server.export() })
      } else if (type === 'import') {
        const fresh = await start(new Uint8Array(bytes))
        await keep(fresh.export())
        running = Promise.resolve(fresh)
        await pruneClouds(fresh)
        port.postMessage({ ok: true })
      } else if (type === 'reset') {
        const fresh = await start(new Uint8Array())
        await keep(fresh.export())
        running = Promise.resolve(fresh)
        await removeClouds()
        port.postMessage({ ok: true })
      } else {
        port.postMessage({ ok: false, error: 'unknown_message' })
      }
    } catch (err) {
      port.postMessage({ ok: false, error: String(err?.message ?? err) })
    }
  }))
})

// ---------------------------------------------------------------------------
// The suite's files

async function site(request, path) {
  const headers = new Headers({ 'x-ra-local': '1' })
  for (const name of ['accept', 'range']) {
    const value = request.headers.get(name)
    if (value) headers.set(name, value)
  }
  const ranged = headers.has('range')
  try {
    const res = await fetch(path, { headers, credentials: 'omit', cache: 'no-cache' })
    // A page whose address the server corrected (/local/layout → /local/layout/): the browser goes there itself.
    if (res.redirected && request.mode === 'navigate') return Response.redirect(res.url, 302)
    if (res.ok && res.status === 200 && !ranged && request.method === 'GET') {
      const copy = res.clone()
      caches.open(FILES).then(cache => cache.put(path, copy)).catch(() => {})
    }
    return res
  } catch {
    const kept = await caches.match(path, { cacheName: FILES })
    return kept ?? new Response('offline', { status: 503, headers: { 'content-type': 'text/plain; charset=utf-8' } })
  }
}

/** A file of the site, from the server or else from the cache. */
async function siteFile(path) {
  const res = await site(new Request(new URL(path, self.location.href)), path)
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  return res
}

// ---------------------------------------------------------------------------
// The project server

let running = null

/** The server, started once with the database kept. */
function ready() {
  if (!running) {
    running = load().then(start).catch((err) => { running = null; throw err })
  }
  return running
}

let compiled = null
function module() {
  if (!compiled) {
    compiled = siteFile(MODULE)
      .then(res => res.arrayBuffer())
      .then(bytes => WebAssembly.compile(bytes))
      .catch((err) => { compiled = null; throw err })
  }
  return compiled
}

/** A server on the database `bytes` (none: a new one). */
async function start(bytes) {
  let memory = null
  const instance = await WebAssembly.instantiate(await module(), {
    env: {
      ra_host_now: () => Date.now(),
      ra_host_random: (ptr, len) => {
        // getRandomValues takes at most 65536 bytes at a time.
        for (let at = 0; at < len; at += 65536) {
          crypto.getRandomValues(new Uint8Array(memory.buffer, ptr + at, Math.min(65536, len - at)))
        }
      },
    },
  })
  const x = instance.exports
  memory = x.memory
  const put = (u8) => {
    const ptr = x.alloc(u8.length)
    new Uint8Array(memory.buffer, ptr, u8.length).set(u8)
    return ptr
  }
  const take = (ptr) => {
    const len = x.result_len()
    const out = new Uint8Array(memory.buffer, ptr, len).slice()
    x.dealloc(ptr, len)
    return out
  }
  if (x.start(put(bytes), bytes.length) !== 0) {
    throw new Error(new TextDecoder().decode(take(x.last_error())))
  }
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  return {
    call(method, url, headers, body) {
      const head = encoder.encode(JSON.stringify({ method, url, headers }))
      const req = new Uint8Array(4 + head.length + body.length)
      new DataView(req.buffer).setUint32(0, head.length, true)
      req.set(head, 4)
      req.set(body, 4 + head.length)
      const out = take(x.call(put(req), req.length))
      const view = new DataView(out.buffer)
      const status = view.getUint32(0, true)
      const length = view.getUint32(4, true)
      return { status, headers: JSON.parse(decoder.decode(out.subarray(8, 8 + length))), body: out.subarray(8 + length) }
    },
    changed: () => x.changed() === 1,
    export: () => take(x.export()),
  }
}

/** Requests one after the other: a write is kept before the next is answered. */
let queue = Promise.resolve()

function api(request, url) {
  const answer = queue.then(() => callServer(request, url))
  queue = answer.catch(() => {})
  // A cloud's files are read after the queue: tiles do not wait for one another's reading.
  return answer.then(res => respond(request, res)).catch(err => failed('local_server_failed', err))
}

/** The router's answer to one request; a write kept before the next. */
async function callServer(request, url) {
  const server = await ready()
  const body = request.method === 'GET' || request.method === 'HEAD' ? new Uint8Array() : new Uint8Array(await request.arrayBuffer())
  const headers = [...request.headers]
  const res = server.call(request.method, url.pathname + url.search, headers, body)
  if (server.changed()) await keep(server.export())
  return res
}

const failed = (error, err, status = 500) => new Response(JSON.stringify({ error, detail: String(err?.message ?? err ?? '') }), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
})

/** The router's answer as a response — a cloud's file read, a deleted cloud's folder removed. */
async function respond(request, res) {
  const find = (name) => res.headers.find(([k]) => k.toLowerCase() === name)?.[1]
  const file = find(LOCAL_FILE)
  const remove = find(LOCAL_REMOVE)
  const headers = res.headers.filter(([k]) => ![LOCAL_FILE, LOCAL_REMOVE].includes(k.toLowerCase()))
  if (remove) await removeCloudFolder(remove)
  if (file && res.status === 200) return cloudFileResponse(request, file, res.body, headers)
  const empty = res.status === 204 || res.status === 304 || request.method === 'HEAD'
  return new Response(empty ? null : res.body, { status: res.status, headers })
}

// ---------------------------------------------------------------------------
// The point clouds in the origin's private file system

/** A path under the clouds' folder, as the router gives it, in parts; null where it is not one. */
function cloudPath(path) {
  const parts = path.split('/')
  return parts.length >= 2 && parts.every(p => /^[\w.-]+$/.test(p) && p !== '.' && p !== '..') ? parts : null
}

/** The clouds' folder, or null where there is none. */
async function cloudsFolder(create = false) {
  try {
    return await (await navigator.storage.getDirectory()).getDirectoryHandle(CLOUDS, { create })
  } catch {
    return null
  }
}

/**
 * A cloud's file: an index whole, a tile file whole or in the range asked for,
 * or — `body` the ranges the router checked — those ranges back to back.
 */
async function cloudFileResponse(request, path, body, headers) {
  const parts = cloudPath(path)
  let file
  try {
    let dir = await cloudsFolder()
    if (!dir || !parts) throw new Error(path)
    for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name)
    file = await (await dir.getFileHandle(parts.at(-1))).getFile()
  } catch (err) {
    return failed('local_cloud_gone', err, 404)
  }
  const out = new Headers(headers)
  if (body.length) {
    const ranges = JSON.parse(new TextDecoder().decode(body))
    if (ranges.some(([o, l]) => o + l > file.size)) return failed('range_past_end', null, 416)
    out.set('content-type', 'application/octet-stream')
    return new Response(new Blob(ranges.map(([o, l]) => file.slice(o, o + l))), { status: 200, headers: out })
  }
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '')
  out.set('accept-ranges', 'bytes')
  if (!range || (range[1] === '' && range[2] === '')) {
    return new Response(request.method === 'HEAD' ? null : file, { status: 200, headers: out })
  }
  const size = file.size
  let start = range[1] === '' ? size - Number(range[2]) : Number(range[1])
  const end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1)
  if (!(start >= 0) || start > end) {
    out.set('content-range', `bytes */${size}`)
    return new Response(null, { status: 416, headers: out })
  }
  start = Math.max(0, start)
  out.set('content-range', `bytes ${start}-${end}/${size}`)
  return new Response(request.method === 'HEAD' ? null : file.slice(start, end + 1), { status: 206, headers: out })
}

const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * A deleted cloud's folder removed. The worker that prepared it may just have
 * been ended and still hold its files a moment: tried again a few times.
 */
async function removeCloudFolder(path) {
  const parts = cloudPath(path)
  if (!parts) return
  for (const wait of [0, 200, 1000, 3000]) {
    if (wait) await pause(wait)
    try {
      let dir = await cloudsFolder()
      if (!dir) return
      for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name)
      await dir.removeEntry(parts.at(-1), { recursive: true })
      return
    } catch (err) {
      if (err?.name === 'NotFoundError') return
    }
  }
}

/** Every cloud's folder removed: the database emptied. */
async function removeClouds() {
  try {
    await (await navigator.storage.getDirectory()).removeEntry(CLOUDS, { recursive: true })
  } catch { /* none there */ }
}

/**
 * The folders of clouds the database `server` does not know removed: another
 * database loaded in its place. Clouds it knows keep their files — the backup
 * of this browser loaded again.
 */
async function pruneClouds(server) {
  const root = await cloudsFolder()
  if (!root) return
  for await (const [project, dir] of root.entries()) {
    if (dir.kind !== 'directory') continue
    const res = server.call('GET', `/api/projects/${encodeURIComponent(project)}/clouds`, [], new Uint8Array())
    const known = res.status === 200 ? new Set(JSON.parse(new TextDecoder().decode(res.body)).clouds.map(c => c.id)) : new Set()
    if (!known.size) {
      await root.removeEntry(project, { recursive: true }).catch(() => {})
      continue
    }
    for await (const [cloud] of dir.entries()) {
      if (!known.has(cloud)) await dir.removeEntry(cloud, { recursive: true }).catch(() => {})
    }
  }
}

// ---------------------------------------------------------------------------
// The database in IndexedDB

function opened() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(STORE_DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** The database's bytes kept last, or none. */
async function load() {
  const db = await opened()
  try {
    return await new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY)
      req.onsuccess = () => resolve(req.result ? new Uint8Array(req.result) : new Uint8Array())
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

/** Keep the database's bytes. */
async function keep(bytes) {
  const db = await opened()
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite')
      tx.objectStore(STORE).put(bytes, KEY)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}
