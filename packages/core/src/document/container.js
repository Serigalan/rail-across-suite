import { inflateSync, strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { PayloadError } from './payloadError.js'

// The container `.railacross` (decision 0002): a file rail-across-1.0 zipped,
// as OpenDocument and EPUB are — its first entry `mimetype`, stored
// uncompressed and without an extra field, so the media type stands at byte
// 38 for a tool that tells files by their first bytes; then the file itself
// as `project.json`, compressed. Unzipped, the JSON is the file byte for byte.
//
// A container the server made may carry the project's point clouds besides:
// their files under `clouds/<id>/`, stored as they are (a LAZ file, or Draco
// parts), and `clouds.json`, which says what each cloud is and where its files
// lie. Such a container may be gigabytes: openContainer reads only its
// directory and the two JSON entries, and gives the clouds' files as slices of
// the chosen file, never read whole.

/** The container's extension, media type, and the entry that holds the file. */
export const CONTAINER_EXTENSION = '.railacross'
export const CONTAINER_TYPE = 'application/vnd.rail-across+zip'
export const CONTAINER_ENTRY = 'project.json'
/** The entry that says which point clouds a container carries, and its format. */
export const CLOUDS_ENTRY = 'clouds.json'
export const CLOUDS_FORMAT = 'rail-across-clouds'

// The local header of a zip entry is 30 bytes, its name follows.
const NAME_AT = 30
const TYPE_AT = NAME_AT + 'mimetype'.length

/** Whether the bytes are a container: a zip whose first entry names the container's media type. */
export function isContainer(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return b.length > TYPE_AT + CONTAINER_TYPE.length
    && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04
    && strFromU8(b.subarray(NAME_AT, TYPE_AT)) === 'mimetype'
    && strFromU8(b.subarray(TYPE_AT, TYPE_AT + CONTAINER_TYPE.length)) === CONTAINER_TYPE
}

/** A file rail-across-1.0 (projectFile) as a container's bytes. */
export function toContainer(file) {
  return zipSync({
    mimetype: [strToU8(CONTAINER_TYPE), { level: 0 }],
    [CONTAINER_ENTRY]: [strToU8(JSON.stringify(file)), { level: 9 }],
  })
}

/**
 * The JSON text of a chosen file's bytes: the file a container holds, else
 * the bytes themselves as UTF-8 — a `.railacross.json` and every other JSON
 * file read as before. Throws a PayloadError `invalid_payload` for a
 * container without its file.
 */
export function fileText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (!isContainer(b)) return strFromU8(b)
  let entry
  try {
    entry = unzipSync(b, { filter: (f) => f.name === CONTAINER_ENTRY })[CONTAINER_ENTRY]
  } catch (err) {
    throw new PayloadError('invalid_payload', [`container: ${err.message}`])
  }
  if (!entry) throw new PayloadError('invalid_payload', [`container: no ${CONTAINER_ENTRY}`])
  return strFromU8(entry)
}

// ── a container read in place ───────────────────────────────────────────────

const END = 0x06054b50, END64 = 0x06064b50, LOCATOR64 = 0x07064b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50
const MAX32 = 0xffffffff

const broken = (why) => new PayloadError('invalid_payload', [`container: ${why}`])

/** The entries of a zip's central directory: name → { method, size, compressedSize, header }. */
function centralEntries(dir, count) {
  const v = new DataView(dir.buffer, dir.byteOffset, dir.byteLength)
  const out = new Map()
  let at = 0
  for (let k = 0; k < count; k++) {
    if (at + 46 > dir.length || v.getUint32(at, true) !== CENTRAL) throw broken('a damaged directory')
    const nameLength = v.getUint16(at + 28, true), extraLength = v.getUint16(at + 30, true), commentLength = v.getUint16(at + 32, true)
    const e = {
      method: v.getUint16(at + 10, true),
      compressedSize: v.getUint32(at + 20, true),
      size: v.getUint32(at + 24, true),
      header: v.getUint32(at + 42, true),
    }
    const name = strFromU8(dir.subarray(at + 46, at + 46 + nameLength))
    // ZIP64: the sizes and the offset that did not fit, in this order, in extra field 1.
    for (let x = at + 46 + nameLength, end = x + extraLength; x + 4 <= end;) {
      const id = v.getUint16(x, true), length = v.getUint16(x + 2, true)
      if (id === 1) {
        let y = x + 4
        for (const key of ['size', 'compressedSize', 'header']) {
          if (e[key] === MAX32 && y + 8 <= x + 4 + length) { e[key] = Number(v.getBigUint64(y, true)); y += 8 }
        }
      }
      x += 4 + length
    }
    out.set(name, e)
    at += 46 + nameLength + extraLength + commentLength
  }
  return out
}

/**
 * A chosen file (a Blob) as a container, read in place: null where it is
 * none; else `{ text, clouds, entries, slice, bytes }` — the file it holds as
 * JSON text, what its `clouds.json` says (null without one), the names of its
 * entries, a stored entry as a slice of the Blob (a cloud's file, to upload
 * as it is), and an entry's bytes (inflated). Throws a PayloadError
 * `invalid_payload` for a damaged container.
 */
export async function openContainer(blob) {
  const read = async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer())
  if (!isContainer(await read(0, TYPE_AT + CONTAINER_TYPE.length + 1))) return null
  // The end of the central directory: the last 22 bytes, or before a comment of up to 64 KiB.
  const tailLength = Math.min(blob.size, 22 + 0xffff + 20)
  const tail = await read(blob.size - tailLength, tailLength)
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength)
  let end = -1
  for (let i = tail.length - 22; i >= 0; i--) if (tv.getUint32(i, true) === END) { end = i; break }
  if (end < 0) throw broken('no directory')
  let count = tv.getUint16(end + 10, true), dirSize = tv.getUint32(end + 12, true), dirAt = tv.getUint32(end + 16, true)
  if (count === 0xffff || dirSize === MAX32 || dirAt === MAX32) {
    if (end < 20 || tv.getUint32(end - 20, true) !== LOCATOR64) throw broken('no ZIP64 directory')
    const record = await read(Number(tv.getBigUint64(end - 12, true)), 56)
    const rv = new DataView(record.buffer, record.byteOffset, record.byteLength)
    if (rv.getUint32(0, true) !== END64) throw broken('no ZIP64 directory')
    count = Number(rv.getBigUint64(32, true)); dirSize = Number(rv.getBigUint64(40, true)); dirAt = Number(rv.getBigUint64(48, true))
  }
  if (dirAt + dirSize > blob.size) throw broken('a directory beyond its end')
  const entries = centralEntries(await read(dirAt, dirSize), count)

  const dataAt = async (e) => {
    const h = await read(e.header, 30)
    const hv = new DataView(h.buffer, h.byteOffset, h.byteLength)
    if (h.length < 30 || hv.getUint32(0, true) !== LOCAL) throw broken('a damaged entry')
    const at = e.header + 30 + hv.getUint16(26, true) + hv.getUint16(28, true)
    if (at + e.compressedSize > blob.size) throw broken('an entry beyond its end')
    return at
  }
  const entry = (name) => {
    const e = entries.get(name)
    if (!e) throw broken(`no ${name}`)
    return e
  }
  const bytes = async (name) => {
    const e = entry(name)
    const raw = await read(await dataAt(e), e.compressedSize)
    if (e.method === 0) return raw
    if (e.method !== 8) throw broken(`${name} compressed as ${e.method}`)
    try { return inflateSync(raw, { out: new Uint8Array(e.size) }) } catch (err) { throw broken(`${name}: ${err.message}`) }
  }
  const slice = async (name) => {
    const e = entry(name)
    if (e.method !== 0) throw broken(`${name} is compressed`)
    const at = await dataAt(e)
    return blob.slice(at, at + e.size)
  }
  const text = strFromU8(await bytes(CONTAINER_ENTRY))
  let clouds = null
  if (entries.has(CLOUDS_ENTRY)) {
    try { clouds = JSON.parse(strFromU8(await bytes(CLOUDS_ENTRY))) } catch { throw broken(`${CLOUDS_ENTRY} is not JSON`) }
    if (clouds?.format !== CLOUDS_FORMAT || !Array.isArray(clouds.clouds)) throw broken(`${CLOUDS_ENTRY} of another format`)
  }
  return { text, clouds, entries: [...entries.keys()], slice, bytes }
}
