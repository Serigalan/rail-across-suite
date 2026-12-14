import { describe, it, expect, beforeAll, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { loadPointCloudModuleFile } from '../../../packages/pointcloud/src/nativeNode.js'
import { prepareCloud } from '../../../packages/pointcloud/src/native.js'
import { bytesSource, makeLas, memoryWriter } from '../../../packages/pointcloud/test/pointCloudFixture.js'
import { projectDocument } from '@rail-across/core/project'
import { BUILT_IN } from '@rail-across/vehicles'
import { createImported } from './createImported.js'
import { seedLocalTemplates } from './localTemplates.js'

// The local version's service worker (public/local-sw.js, decision 0028) with
// the router compiled to WebAssembly (crates/server-wasm, built by `npm run
// local-server`), its point clouds (decision 0030) in a private file system
// held in memory: made in the router, prepared as the Layout-Tool's worker does,
// read back through the worker, deleted, and cleared away with the database.

const WORKER = new URL('../public/local-sw.js', import.meta.url)
const MODULE = new URL('../public/local-server.wasm', import.meta.url)
const ORIGIN = 'https://rail.test'

// ── the browser around the worker ───────────────────────────────────────────

/** A directory of the origin's private file system, in memory. */
function directory() {
  const entries = new Map()   // name → directory | { kind: 'file', blob }
  const dir = {
    kind: 'directory', entries: () => entries[Symbol.iterator](),
    async getDirectoryHandle(name, { create } = {}) {
      if (!entries.has(name)) {
        if (!create) throw Object.assign(new Error(name), { name: 'NotFoundError' })
        entries.set(name, directory())
      }
      return entries.get(name)
    },
    async getFileHandle(name, { create } = {}) {
      if (!entries.has(name)) {
        if (!create) throw Object.assign(new Error(name), { name: 'NotFoundError' })
        entries.set(name, { kind: 'file', blob: new Blob([]) })
      }
      const entry = entries.get(name)
      return { kind: 'file', getFile: async () => entry.blob, put: (bytes) => { entry.blob = new Blob([bytes]) } }
    },
    async removeEntry(name) {
      if (!entries.delete(name)) throw Object.assign(new Error(name), { name: 'NotFoundError' })
    },
  }
  dir.entries = async function* () { yield* entries }
  dir.names = () => [...entries.keys()]
  return dir
}

/** IndexedDB as far as the worker uses it: one store, get and put. */
function indexedDb() {
  const stores = new Map()
  const later = (fn) => setTimeout(fn, 0)
  return {
    open() {
      const req = {}
      const db = {
        createObjectStore: (name) => stores.set(name, new Map()),
        close() {},
        transaction(name) {
          const tx = {
            objectStore: () => ({
              get(key) { const r = {}; later(() => { r.result = stores.get(name).get(key); r.onsuccess?.() }); return r },
              put(value, key) { stores.get(name).set(key, value); later(() => tx.oncomplete?.()) },
            }),
          }
          return tx
        },
      }
      later(() => {
        req.result = db
        if (!stores.size) req.onupgradeneeded?.()
        req.onsuccess()
      })
      return req
    },
  }
}

let worker = null
let opfs = null

/** The worker loaded as a browser would, its events caught. */
async function loadWorker() {
  const handlers = {}
  opfs = directory()
  const self = {
    location: new URL('/local/local-sw.js', ORIGIN),
    addEventListener: (type, fn) => { handlers[type] = fn },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  }
  const caches = { open: async () => ({ put: async () => {} }), match: async () => undefined, keys: async () => [], delete: async () => true }
  const fetchSite = async (path) => (String(path).endsWith('local-server.wasm')
    ? new Response(readFileSync(MODULE))
    : new Response('missing', { status: 404 }))
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => opfs } })
  const run = new Function('self', 'caches', 'indexedDB', 'fetch', readFileSync(WORKER, 'utf8'))
  run(self, caches, indexedDb(), fetchSite)
  worker = handlers
}

/** A request to the worker's /api, answered as the page gets it. */
async function call(method, path, body, headers = {}) {
  let answer = null
  const init = { method, headers: { ...headers } }
  if (body !== undefined) {
    init.body = typeof body === 'string' ? body : JSON.stringify(body)
    init.headers['content-type'] = 'application/json'
  }
  worker.fetch({ request: new Request(ORIGIN + path, init), respondWith: (p) => { answer = p } })
  return answer
}

/** A message to the worker, answered on its port. */
function message(data) {
  return new Promise((resolve) => {
    const port = { postMessage: resolve }
    worker.message({ data, ports: [port], waitUntil: () => {} })
  })
}

/** A file laid in the private file system at `path` (`a/b/name`). */
async function lay(path, bytes) {
  const parts = path.split('/')
  let dir = opfs
  for (const name of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(name, { create: true })
  ;(await dir.getFileHandle(parts.at(-1), { create: true })).put(bytes)
}

const LAS = makeLas(Array.from({ length: 3000 }, (_, k) => ({
  x: 690000 + (k % 60) * 0.05, y: 5335000 + Math.floor(k / 60) * 0.07, z: 400 + (k % 11) * 0.1, intensity: (k * 31) % 65536,
})), { offset: [690000, 5335000, 400] })

describe.skipIf(!existsSync(MODULE))('the local version\'s worker and its point clouds (decision 0030)', () => {
  let project, cloud, prepared, writers
  beforeAll(async () => {
    loadPointCloudModuleFile()
    await loadWorker()
    const made = await (await call('POST', '/api/projects', { title: 'Bahnhof' })).json()
    project = made.projectId
  })

  it('makes a cloud in the router, prepared by the page, and reads its files from the private file system', async () => {
    const res = await call('POST', `/api/projects/${project}/clouds`, {
      name: 'Fahrt', fileName: 'fahrt.las', fileSize: LAS.length, format: 'las', crs: 25832, heightEpsg: 7837, pointCount: 3000,
    })
    expect(res.status).toBe(201)
    cloud = (await res.json()).cloud
    // As the Layout-Tool's worker does (pointCloudWorker.js): tiles, then indexes, in the cloud's folder.
    writers = { 1: memoryWriter(), 2: memoryWriter() }
    const row = { id: cloud.id, name: cloud.name, crs: cloud.crs, heightEpsg: cloud.heightEpsg, createdAt: cloud.createdAt, fileName: cloud.file.name, fileSize: cloud.file.size, format: cloud.file.format }
    prepared = prepareCloud({ source: bytesSource(LAS), levels: [1, 2], writers, cloud: row })
    for (const level of [1, 2]) {
      await lay(`local-clouds/${project}/${cloud.id}/tiles-L${level}.bin`, writers[level].bytes())
      await lay(`local-clouds/${project}/${cloud.id}/index-L${level}.json`, JSON.stringify(prepared.indexes[level]))
    }
    const ready = await call('POST', `/api/projects/${project}/clouds/${cloud.id}/ready`, prepared.ready)
    expect(ready.status).toBe(200)
    const list = await (await call('GET', `/api/projects/${project}/clouds`)).json()
    expect(list.local).toEqual({ points: 100000000 })
    expect(list.clouds[0]).toMatchObject({ id: cloud.id, status: 'ready', points: prepared.ready.points })

    const index = await call('GET', `/api/projects/${project}/clouds/${cloud.id}/L1/index`)
    expect(index.status).toBe(200)
    expect(index.headers.get('x-ra-local-file')).toBeNull()
    expect(await index.json()).toEqual(prepared.indexes[1])

    const tiles = writers[1].bytes()
    const segs = prepared.indexes[1].tiles.flatMap(([, , s]) => s).slice(0, 3).map(([at, length]) => [at, length])
    const ranges = await call('POST', `/api/projects/${project}/clouds/${cloud.id}/L1/ranges`, { ranges: segs })
    expect(ranges.status).toBe(200)
    const expected = new Uint8Array(segs.flatMap(([at, length]) => [...tiles.subarray(at, at + length)]))
    expect(new Uint8Array(await ranges.arrayBuffer())).toEqual(expected)
    // Past the file's end, and a range of the whole tile file.
    const past = await call('POST', `/api/projects/${project}/clouds/${cloud.id}/L1/ranges`, { ranges: [[tiles.length - 1, 10]] })
    expect(past.status).toBe(416)
    const part = await call('GET', `/api/projects/${project}/clouds/${cloud.id}/L1/tiles`, undefined, { range: 'bytes=4-11' })
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 4-11/${tiles.length}`)
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(tiles.subarray(4, 12))
  })

  it('answers a level whose files are gone, and removes a deleted cloud\'s folder', async () => {
    const level3 = await call('GET', `/api/projects/${project}/clouds/${cloud.id}/L3/index`)
    expect([level3.status, (await level3.json()).error]).toEqual([404, 'local_cloud_gone'])
    const gone = await call('DELETE', `/api/projects/${project}/clouds/${cloud.id}`, '{}')
    expect(gone.status).toBe(204)
    expect(gone.headers.get('x-ra-local-remove')).toBeNull()
    const folder = await (await opfs.getDirectoryHandle('local-clouds')).getDirectoryHandle(project)
    expect(folder.names()).toEqual([])
  })

  it('keeps the folders of the clouds a database loaded knows, and clears the rest away; emptied, every one', async () => {
    const res = await call('POST', `/api/projects/${project}/clouds`, {
      name: 'Zweite', fileName: 'zweite.las', fileSize: LAS.length, format: 'las', crs: 25832, heightEpsg: 7837, pointCount: 3000,
    })
    const kept = (await res.json()).cloud
    await lay(`local-clouds/${project}/${kept.id}/tiles-L1.bin`, new Uint8Array(4))
    await lay(`local-clouds/${project}/00000000-0000-0000-0000-00000000dead/tiles-L1.bin`, new Uint8Array(4))
    await lay('local-clouds/00000000-0000-0000-0000-00000000beef/x/tiles-L1.bin', new Uint8Array(4))
    const { bytes } = await message({ type: 'export' })
    expect((await message({ type: 'import', bytes: bytes.buffer })).ok).toBe(true)
    const root = await opfs.getDirectoryHandle('local-clouds')
    expect(root.names()).toEqual([project])
    expect((await root.getDirectoryHandle(project)).names()).toEqual([kept.id])
    expect((await message({ type: 'reset' })).ok).toBe(true)
    expect(opfs.names()).toEqual([])
  })
})

describe.skipIf(!existsSync(MODULE))('the local version\'s templates on its own router (localTemplates.js)', () => {
  /** A request's answer as JSON, refused where it failed. */
  const json = async (method, path, body) => {
    const res = await call(method, path, body)
    if (res.status >= 300) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
    return res.status === 204 ? null : res.json()
  }
  // As the start page asks (api.js, vehicleCatalogue.js), through the worker instead of the network.
  const create = (incoming, options) => createImported(incoming, options, {
    createProject: (body) => json('POST', '/api/projects', { ...body, payload: projectDocument({ id: 'new', ...body.payload }) }),
    uploadImage: (mime, data) => json('PUT', '/api/blobs', { mime, data }),
    entries: async () => [...BUILT_IN],
    create: (data) => json('POST', '/api/vehicles', { data }).then(r => r.vehicle),
  })
  const memory = () => {
    const kept = new Map()
    return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)) }
  }
  const deps = (storage) => ({
    storage, create, lock: (fn) => fn(),
    fetchBytes: async (path) => new Uint8Array(readFileSync(new URL(`../public/${path}`, import.meta.url))),
  })
  const state = async () => ({ user: (await json('GET', '/api/me')).user, list: (await json('GET', '/api/projects')).projects })

  beforeAll(async () => {
    if (!worker) await loadWorker()
    expect((await message({ type: 'reset' })).ok).toBe(true)
  })

  it('makes the test data a template on a new database, its picture and timetables with it — once', async () => {
    const storage = memory()
    expect(await seedLocalTemplates(await state(), deps(storage))).toBe(1)
    const { list } = await state()
    const template = list.find(p => p.template)
    expect(template).toMatchObject({ title: 'PEK Halle-Könnern (Testdaten)' })
    expect(template.description).toMatch(/^Testdaten/)
    expect(template.imageHash).toMatch(/^[0-9a-f]{64}$/)
    expect(template.variants.map(v => v.name)).toEqual(['Bestand'])
    const { timetables } = await json('GET', `/api/projects/${template.id}/timetables`)
    expect(timetables.length).toBeGreaterThan(0)
    // Again on the same database: nothing to do; deleted, it stays deleted.
    expect(await seedLocalTemplates(await state(), deps(storage))).toBe(false)
    expect((await call('DELETE', `/api/projects/${template.id}`, '{}')).status).toBe(204)
    expect(await seedLocalTemplates(await state(), deps(storage))).toBe(false)
    expect((await state()).list.filter(p => p.template)).toEqual([])
  })

  it('makes it again on a database emptied; leaves one of its title as it is, and makes the file\'s once that is gone', async () => {
    const storage = memory()
    expect((await message({ type: 'reset' })).ok).toBe(true)
    expect(await seedLocalTemplates(await state(), deps(storage))).toBe(1)
    // A database that has one of the title from before (the desktop app's older one): left as it is.
    const other = memory()
    expect(await seedLocalTemplates(await state(), deps(other))).toBe(false)
    const [old] = (await state()).list.filter(p => p.template)
    expect((await call('DELETE', `/api/projects/${old.id}`, '{}')).status).toBe(204)
    expect(await seedLocalTemplates(await state(), deps(other))).toBe(1)
    expect((await state()).list.filter(p => p.template)).toHaveLength(1)
  })
})
