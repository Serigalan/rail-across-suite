// Reading a chosen point cloud file off the main thread, before it is loaded
// onto the server: the Rust module (crates/pointcloud-wasm, decision 0005)
// reads the file synchronously, through FileReaderSync, which only a worker
// has. Messages in and out:
//   { type: 'header', file } answers { type: 'header', header }
//   { type: 'preview', file, count } answers { type: 'preview', header, points }
// with the file's first points (lasText); { type: 'resolution', file } answers
// { type: 'resolution', header, resolution } (readResolution); { type: 'thin',
// file, voxel } answers { type: 'thin', header, thinned } (thinFile, the file as a
// Blob), with { type: 'progress', share } on the way; { type: 'error', message } when the
// file cannot be read.
//
// The local version's preparation runs in a worker of its own
// (@rail-across/pointcloud/local, prepareWorker.js).
import moduleUrl from '@rail-across/pointcloud/wasm/rail_across_pointcloud.wasm?url'
import { loadPointCloudModule, readCloudHeader, readFirstPoints, readResolution, thinFile } from '@rail-across/pointcloud'

/** The file, read synchronously as the module asks for it. */
function fileSource(file) {
  const reader = new self.FileReaderSync()
  return {
    size: file.size,
    readSync: (offset, length) => new Uint8Array(reader.readAsArrayBuffer(file.slice(offset, offset + length))),
  }
}

/** The header of a file, or its first points too. */
async function runRead({ type, file, count, voxel, base }) {
  try {
    await loadPointCloudModule(new URL(moduleUrl, base))
    const source = fileSource(file)
    const header = readCloudHeader(source)
    if (type === 'header') self.postMessage({ type, header })
    else if (type === 'resolution') self.postMessage({ type, header, resolution: readResolution(source) })
    else if (type === 'thin') {
      const thinned = thinFile({ source, voxel, onProgress: (p) => self.postMessage({ type: 'progress', ...p }) })
      self.postMessage({ type, header, thinned })
    }
    else self.postMessage({ type, header, points: readFirstPoints(source, count) })
  } catch (err) {
    self.postMessage({ type: 'error', message: String(err?.message ?? err) })
  }
}

self.onmessage = ({ data }) => {
  if (['header', 'preview', 'resolution', 'thin'].includes(data?.type)) runRead(data)
}
