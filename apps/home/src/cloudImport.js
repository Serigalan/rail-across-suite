// The point clouds a container carries, uploaded into the project made of
// it: each cloud's file as the container stores it — a LAZ file, or its Draco
// parts back to back —, a slice of the chosen file, never read whole; in
// pieces of 8 MB, each with its SHA-256, a broken connection tried again a few
// times. The server prepares each as it prepares a delivery.
import { api } from './api.js'

const PIECE = 8 * 1024 * 1024
/** Waits between tries after a failed piece [s]. */
const RETRIES = [2, 5, 10, 20]

const hex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
const wait = (s) => new Promise(resolve => setTimeout(resolve, s * 1000))

/** `blob` into `cloud` (created already), piece by piece from the server's mark; `onSent(bytes)` after each. */
async function upload(projectId, cloud, blob, onSent) {
  let at = cloud.received ?? 0
  while (at < blob.size) {
    const piece = new Uint8Array(await blob.slice(at, Math.min(blob.size, at + PIECE)).arrayBuffer())
    const sum = hex(await crypto.subtle.digest('SHA-256', piece))
    for (let tries = 0; ; tries++) {
      try {
        at = (await api.uploadCloudPiece(projectId, cloud.id, at, piece, sum)).received
        break
      } catch (err) {
        if (!(err.status === 0 || err.status >= 500) || tries >= RETRIES.length) throw err
        await wait(RETRIES[tries])
      }
    }
    onSent?.(at)
  }
  return (await api.completeCloud(projectId, cloud.id)).cloud
}

/** The bytes of all clouds a container carries. */
export const cloudBytes = (clouds) => (clouds?.clouds ?? []).reduce((n, c) => n + (c.files ?? []).reduce((m, f) => m + (f.bytes ?? 0), 0), 0)

/**
 * The clouds of `container` (openContainer's) uploaded into project
 * `projectId`. `onProgress({ sent, total })` as it goes. Resolves the number
 * uploaded; a cloud that cannot be is deleted again, and the error thrown.
 */
export async function uploadContainerClouds({ projectId, container, onProgress }) {
  const list = container.clouds?.clouds ?? []
  const total = cloudBytes(container.clouds)
  let done = 0
  for (const c of list) {
    const files = c.files ?? []
    const blob = new Blob(await Promise.all(files.map(f => container.slice(f.path))))
    const draco = c.encoding === 'draco'
    const { cloud } = await api.createCloud(projectId, {
      name: c.name, fileName: `${c.name}${draco ? '.drc' : '.laz'}`, fileSize: blob.size,
      format: draco ? 'draco' : 'laz', crs: c.crs ?? null, heightEpsg: c.heightEpsg, pointCount: c.points ?? 0, rgb: !!c.rgb,
      // At the resolution it was kept at (null: every point), so that it is not thinned again to another.
      exportVoxel: c.voxel ?? null,
      // A cloud saved compressed stays so: its export file is made Draco again once prepared.
      ...(draco ? { parts: files.map(f => f.bytes), draco: c.draco, compressed: true } : {}),
      ...(c.transform ? { transform: c.transform } : {}),
    })
    try {
      await upload(projectId, cloud, blob, (at) => onProgress?.({ sent: done + at, total }))
    } catch (err) {
      await api.deleteCloud(projectId, cloud.id).catch(() => {})
      throw err
    }
    done += blob.size
  }
  return list.length
}
