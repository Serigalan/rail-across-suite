// The point clouds a container carries, taken into the project made of it in
// the browser's local version (decisions 0028, 0030): there the browser is the
// server, so each cloud is prepared in this browser, as a delivery loaded in
// the Layout-Tool is — its levels L1–L4 in the origin's private file system —,
// and reported ready to the router. A cloud saved compressed (Draco parts) is
// made a LAZ file of every point on the way, as the server makes it. One with
// more points than the local version prepares (the router's
// `cloud_local_limit`), or more than the browser has room for, is left out.
import { localCloudBytes, localSpace, prepareLocalCloud } from '@rail-across/pointcloud/local'
import { api } from './api.js'

/** The levels prepared: the voxel levels, as a delivery loaded without its original. */
const LEVELS = [1, 2, 3, 4]

/** Bytes a container's cloud takes while it is prepared: its levels, and for Draco the LAZ file on the way (some 3 a point). */
export const localImportBytes = (c) => localCloudBytes(c.points ?? 0, false) + (c.encoding === 'draco' ? 3 * (c.points ?? 0) : 0)

/** How far a cloud is, 0…1, from the worker's progress: for Draco the LAZ file made first, a fifth of the way. */
export function preparedShare(progress, draco) {
  const prepared = progress.totalBytes > 0 ? Math.min(1, progress.bytes / progress.totalBytes) : 0
  if (!draco) return prepared
  return progress.phase === 'draco' ? 0.2 * (progress.share ?? 0) : 0.2 + 0.8 * prepared
}

/**
 * The clouds of `container` (openContainer's) prepared into project
 * `projectId`, one after the other. `onProgress({ index, count, name, share })`
 * as it goes. Resolves `{ taken, tooBig, noRoom }`, the names of the clouds
 * prepared and of those left out; a cloud that fails is deleted again, and the
 * error thrown. `deps` stand in for the router, the worker and the room.
 */
export async function prepareContainerClouds({ projectId, container, onProgress, deps = {} }) {
  const { client = api, prepare = prepareLocalCloud, space = localSpace } = deps
  const list = container.clouds?.clouds ?? []
  const out = { taken: [], tooBig: [], noRoom: [] }
  for (const [index, c] of list.entries()) {
    const room = await space()
    if (room != null && localImportBytes(c) > room) { out.noRoom.push(c.name); continue }
    const files = c.files ?? []
    const blob = new Blob(await Promise.all(files.map(f => container.slice(f.path))))
    const draco = c.encoding === 'draco'
    let cloud
    try {
      // The file the levels are prepared from is a LAZ file, for Draco the one made of its parts.
      ({ cloud } = await client.createCloud(projectId, {
        name: c.name, fileName: `${c.name}.laz`, fileSize: blob.size, format: 'laz',
        crs: c.crs ?? null, heightEpsg: c.heightEpsg, pointCount: c.points ?? 0, rgb: !!c.rgb,
      }))
    } catch (err) {
      if (err?.code === 'cloud_local_limit') { out.tooBig.push(c.name); continue }
      throw err
    }
    try {
      const ready = await prepare(blob, {
        projectId, cloud, levels: LEVELS,
        ...(draco ? { draco: { parts: files.map(f => f.bytes), layout: c.draco } } : {}),
      }, { onProgress: (p) => onProgress?.({ index, count: list.length, name: c.name, share: preparedShare(p, draco) }) })
      await client.cloudReady(projectId, cloud.id, ready)
      // The transformation in force where the cloud was saved, in force here too.
      if (c.transform?.matrix && c.transform.crs != null) {
        await client.addCloudTransform(projectId, cloud.id, { matrix: c.transform.matrix, crs: c.transform.crs })
      }
    } catch (err) {
      await client.deleteCloud(projectId, cloud.id).catch(() => {})
      throw err
    }
    out.taken.push(c.name)
  }
  return out
}
