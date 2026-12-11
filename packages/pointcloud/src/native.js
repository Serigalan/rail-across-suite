// The point cloud import in Rust (crates/pointcloud-wasm; decision 0005): LAS, LAZ and E57 read, converted to the project's plane and tiled
// as the server's jobs do. The module is loaded once — in the browser's import
// worker (loadPointCloudModule), in Node from its file (./nativeNode.js) — and
// from then on every call is synchronous: the file is read through
// `source.readSync(offset, length)` (a worker's FileReaderSync, bytes in a
// test) and each level's tiles go to `writers[level].append(bytes)` (an OPFS
// sync access handle), which answers where it put them. `bytes` is a view into
// the module's memory, valid during the call only.

let exports_ = null
let current = null
const decoder = new TextDecoder()
const encoder = new TextEncoder()

const memory = () => exports_.memory.buffer

/** What the module calls back into: the call's file, tiles, progress, and the clock. */
const imports = {
  ra: {
    read(offset, length, ptr) {
      const bytes = current.source.readSync(offset, length)
      new Uint8Array(memory(), ptr, bytes.length).set(bytes)
      return bytes.length
    },
    write(level, ptr, length) {
      const writer = current.writers[level]
      return writer ? writer.append(new Uint8Array(memory(), ptr, length)) : -1
    },
    progress(ptr, length) {
      current.onProgress?.(JSON.parse(decoder.decode(new Uint8Array(memory(), ptr, length))))
    },
    now: () => performance.now(),
  },
}

/** Whether the module is loaded. */
export const pointCloudModuleReady = () => exports_ != null

/** The module's instance, from a compiled WebAssembly.Module. */
export function usePointCloudModule(module) {
  exports_ = new WebAssembly.Instance(module, imports).exports
  return true
}

/** Load the module from a URL, a Response, bytes or a compiled module. */
export async function loadPointCloudModule(source) {
  if (exports_) return true
  let module
  if (source instanceof WebAssembly.Module) module = source
  else if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) module = await WebAssembly.compile(source)
  else {
    const response = source instanceof Response ? source : await fetch(source, { cache: 'no-cache' })
    if (!response.ok) throw new Error(`the point cloud module: ${response.status} ${response.statusText}`)
    module = await WebAssembly.compile(await response.arrayBuffer())
  }
  return usePointCloudModule(module)
}

/** Operation `op` of the module on `input`, with the call's file, tiles and progress. */
function run(op, input, call = {}) {
  if (!exports_) throw new Error('the point cloud module is not loaded')
  const { alloc, dealloc, run: runOp, result_len: resultLen } = exports_
  const bytes = encoder.encode(JSON.stringify({ op, input }))
  const ptr = alloc(bytes.length)
  new Uint8Array(memory(), ptr, bytes.length).set(bytes)
  current = call
  let out
  try {
    out = runOp(ptr, bytes.length)
  } finally {
    current = null
  }
  const len = resultLen()
  const answer = JSON.parse(decoder.decode(new Uint8Array(memory(), out, len)))
  dealloc(out, len)
  if (answer && 'ok' in answer) return answer.ok
  throw new Error(answer?.error ?? 'the point cloud module gave no answer')
}

/** The header of the file behind `source` — LAS, LAZ or E57, told apart by its first bytes. */
export const readCloudHeader = (source) => run('header', { size: source.size }, { source })

/** The first `n` points of the file, as `[{ x, y, z, intensity }]` (lasText). */
export const readFirstPoints = (source, n) => run('firstPoints', { size: source.size, n }, { source })

/**
 * How fine the file is and how big its export file would be (from its first
 * 200 000 points): `{ sample, grid, spacing, duplicates, estimates: [{ voxel,
 * share, points, laz, draco }] }` — lengths in metres, `voxel` null for every
 * point, sizes in bytes.
 */
export const readResolution = (source) => run('resolution', { size: source.size }, { source })

/**
 * The file thinned to `voxel` [m] (null: every point, packed as LAZ): the
 * export file the server would make, made before an upload. Its bytes come as
 * they are written, kept as pieces (never one buffer); `onProgress({ share })`.
 * Resolves `{ blob, points, bytes, voxel, pointFormat }`, the blob a LAZ file.
 */
export function thinFile({ source, voxel = null, onProgress }) {
  const pieces = []
  let at = 0
  const writer = {
    append(bytes) {
      pieces.push(bytes.slice())
      const offset = at
      at += bytes.length
      return offset
    },
  }
  const r = run('thin', { size: source.size, voxel }, { source, writers: { 0: writer }, onProgress })
  const head = Uint8Array.from(atob(r.head), c => c.charCodeAt(0))
  const blob = new Blob([head, ...pieces], { type: 'application/vnd.laszip' })
  if (blob.size !== r.bytes) throw new Error(`the thinned file has ${blob.size} bytes, not ${r.bytes}`)
  return { blob, points: r.points, bytes: r.bytes, voxel: r.voxel, pointFormat: r.pointFormat }
}

/** The bytes before its points a LAZ file made of Draco parts keeps for its header (lazFromDraco). */
export const LAZ_HEAD = 4096

/**
 * A container's compressed cloud — its Draco parts back to back behind
 * `source`, `parts` their lengths, laid out as `draco` (its clouds.json) — as
 * one LAZ file of every point, as the server makes it before it prepares such a
 * cloud: for the browser's local version, which prepares files only. The
 * file's bytes from `head` on go to `writer.append` as they come; its first
 * `head` bytes are answered last. `onProgress({ share })`. Resolves `{ head,
 * points, bytes, pointFormat }`, `head` a Uint8Array.
 */
export function lazFromDraco({ source, parts, draco, writer, head = LAZ_HEAD, onProgress }) {
  const r = run('fromDraco', { size: source.size, parts, draco, head }, { source, writers: { 0: writer }, onProgress })
  return { head: Uint8Array.from(atob(r.head), c => c.charCodeAt(0)), points: r.points, bytes: r.bytes, pointFormat: r.pointFormat }
}

/**
 * The planes in a patch of points (RANSAC, crates/pointcloud/src/planes.rs),
 * the largest first: `points` x, y, z one after the other (a Float64Array, in
 * metres, best near the origin). `options`: `threshold` [m] how far a point
 * may lie from its plane (1 cm), `minPoints` (100), `maxPlanes` (8), `link`
 * [m] how far apart its points may lie and still hang together (10 cm).
 * Returns `{ planes: [{ normal, d, centroid, count, rms, extent }], labels }`,
 * `labels[i]` the plane of point i (1, 2, …; 0 none); n·p = d, the normal up.
 */
export function detectPlanes(points, options = {}) {
  const bytes = new Uint8Array(points.buffer, points.byteOffset, points.byteLength)
  const source = { size: bytes.length, readSync: (offset, length) => bytes.subarray(offset, offset + length) }
  let labels = new Uint8Array(0)
  const writer = { append(b) { labels = b.slice(); return 0 } }
  const planes = run('planes', { size: bytes.length, ...options }, { source, writers: { 0: writer } })
  return { planes, labels }
}

/** A grid proj4js has read (`{ key, subgrids }`), for converting on it. */
export const loadPointCloudGrid = (grid) => run('loadGrid', grid)

/**
 * The levels `levels` of the file in one pass, each into `writers[level]`, the
 * points converted from `sourceCrs` to `targetCrs` (the original level stays in
 * the file's plane). `onProgress({ bytes, totalBytes, points, totalPoints,
 * kept, bytesWritten, elapsed, remaining })` a few times a second. Returns each
 * level's index body, by level.
 */
export function importLevels({ source, levels, writers, sourceCrs = 0, targetCrs = sourceCrs, idlePoints, onProgress }) {
  return run('importLevels', { size: source.size, levels, sourceCrs: Number(sourceCrs), targetCrs: Number(targetCrs), idlePoints }, {
    source, writers, onProgress,
  })
}

/**
 * The levels `levels` of the file as the server prepares them, for the
 * browser's local version (decision 0030): in the file's own plane, each into
 * `writers[level]`, each level's index made whole for `cloud` (the row: `{ id,
 * name, crs, heightEpsg, createdAt, fileName, fileSize, format }`).
 * `onProgress` as importLevels'. Returns `{ indexes: { level: index }, ready }`,
 * `ready` what the row then says of its levels — `{ points, bytes, rgb, bounds,
 * levels }`, the body of `POST …/clouds/:cid/ready`.
 */
export function prepareCloud({ source, levels, writers, cloud, onProgress }) {
  return run('prepare', { size: source.size, levels, cloud }, { source, writers, onProgress })
}

/** One level of the file — the original (0) or the first voxel level (1) — into `writer`; its index body. */
export function importPointCloud({ writer, original = false, ...rest }) {
  const level = original ? 0 : 1
  return importLevels({ ...rest, levels: [level], writers: { [level]: writer } })[level]
}
