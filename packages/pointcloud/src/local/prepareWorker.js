// The local version's preparation of a cloud (decision 0030), in a worker of
// its own: only a dedicated worker may read a file synchronously
// (FileReaderSync) and write the origin's private file system through sync
// access handles, as the module asks.
//
// { type: 'prepare', file, projectId, cloud, levels, draco? } prepares `file`
// into the levels `levels`, its tiles and indexes in the cloud's folder
// (localClouds.js), where the service worker reads them, and answers
// { type: 'prepare', ready } — what the row then says of its levels —, with
// { type: 'progress', bytes, totalBytes, … } on the way. With `draco` ({ parts,
// layout }) `file` is a container's compressed cloud, its Draco parts back to
// back: made a LAZ file in the folder first (progress { type: 'progress',
// phase: 'draco', share }), prepared from it, and the LAZ file removed again.
// { type: 'error', message } where it fails; its files stay, and the page
// deletes the cloud, which removes them.
import moduleUrl from '../../wasm/rail_across_pointcloud.wasm?url'
import { LAZ_HEAD, lazFromDraco, loadPointCloudModule, prepareCloud } from '../native.js'
import { indexFile, localCloudFolder, tilesFile } from './localClouds.js'

/** The LAZ file made of Draco parts, while it is prepared. */
const FROM_DRACO = 'from-draco.laz'

/** The file, read synchronously as the module asks for it. */
function fileSource(file) {
  const reader = new self.FileReaderSync()
  return {
    size: file.size,
    readSync: (offset, length) => new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + length))),
  }
}

/** A file of the cloud's folder, opened for writing synchronously, emptied. */
async function syncFile(folder, name) {
  const handle = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle()
  handle.truncate(0)
  return handle
}

/** A writer appending at `from` on in `handle`: answers the offset from `from`, -1 where it could not write. */
function appender(handle, from = 0) {
  let at = 0
  return {
    append(bytes) {
      const offset = at
      if (handle.write(bytes, { at: from + at }) !== bytes.length) return -1
      at += bytes.length
      return offset
    },
  }
}

/** The Draco parts in `file` as a LAZ file in `folder`: the file. */
async function lazFile(folder, file, draco) {
  const handle = await syncFile(folder, FROM_DRACO)
  try {
    const { head } = lazFromDraco({
      source: fileSource(file), parts: draco.parts, draco: draco.layout, writer: appender(handle, LAZ_HEAD),
      onProgress: ({ share }) => self.postMessage({ type: 'progress', phase: 'draco', share }),
    })
    handle.write(head, { at: 0 })
    handle.flush()
  } finally {
    handle.close()
  }
  return (await folder.getFileHandle(FROM_DRACO)).getFile()
}

async function runPrepare({ file, projectId, cloud, levels, draco, base }) {
  const handles = []
  let answer, folder = null
  try {
    await loadPointCloudModule(new URL(moduleUrl, base))
    folder = await localCloudFolder(projectId, cloud.id, true)
    const source = draco ? await lazFile(folder, file, draco) : file
    const writers = {}
    for (const level of levels) {
      const handle = await syncFile(folder, tilesFile(level))
      handles.push(handle)
      writers[level] = appender(handle)
    }
    const row = { id: cloud.id, name: cloud.name, crs: cloud.crs, heightEpsg: cloud.heightEpsg, createdAt: cloud.createdAt, fileName: cloud.file.name, fileSize: cloud.file.size, format: cloud.file.format }
    const { indexes, ready } = prepareCloud({
      source: fileSource(source), levels, writers, cloud: row,
      onProgress: (p) => self.postMessage({ type: 'progress', ...p }),
    })
    // The indexes last: a level is there once its index is.
    const encoder = new TextEncoder()
    for (const level of levels) {
      const handle = await syncFile(folder, indexFile(level))
      handles.push(handle)
      handle.write(encoder.encode(JSON.stringify(indexes[level])), { at: 0 })
    }
    for (const handle of handles) handle.flush()
    answer = { type: 'prepare', ready }
  } catch (err) {
    answer = { type: 'error', message: String(err?.message ?? err) }
  }
  // Closed before the answer: the page may delete the folder at once.
  for (const handle of handles) {
    try { handle.close() } catch { /* closed already */ }
  }
  if (draco && folder) await folder.removeEntry(FROM_DRACO).catch(() => {})
  self.postMessage(answer)
}

self.onmessage = ({ data }) => {
  if (data?.type === 'prepare') runPrepare(data)
}
