/**
 * Where the browser's local version keeps its clouds (decision 0030): in the
 * origin's private file system, `local-clouds/<project>/<cloud>/`, each level's
 * tiles and index as the server keeps them on its disk (`tiles-L1.bin`,
 * `index-L1.json`). The preparing worker writes them (prepareWorker.js); the
 * service worker reads them for the router (apps/home/public/local-sw.js, which
 * names the same folder). Nothing here is the online version's: its clouds lie
 * on the server.
 */

/** The folder of the local version's clouds in the origin's private file system. */
const LOCAL_CLOUDS = 'local-clouds'

export const tilesFile = (level) => `tiles-L${level}.bin`
export const indexFile = (level) => `index-L${level}.json`

/** The folder of one cloud, made where `create`; null where it is not there. */
export async function localCloudFolder(projectId, cloudId, create = false) {
  try {
    let dir = await navigator.storage.getDirectory()
    for (const name of [LOCAL_CLOUDS, projectId, cloudId]) dir = await dir.getDirectoryHandle(name, { create })
    return dir
  } catch (err) {
    if (create) throw err
    return null
  }
}

/**
 * Bytes the levels of a delivery of `points` points will about take: the
 * original some 4.2 a point (measured 4.1 on a mobile mapping run), the voxel
 * levels at most 4 a point (1.25 measured: a 2 cm voxel keeps fewer).
 */
export const localCloudBytes = (points, original) => Math.round(points * ((original ? 4.2 : 0) + 4))

/** Free bytes the origin may still use, as the browser estimates them; null where it does not say. */
export async function localSpace() {
  try {
    const { quota, usage } = await navigator.storage.estimate()
    return quota != null && usage != null ? quota - usage : null
  } catch {
    return null
  }
}
