// The planes of a patch of points, found by RANSAC in the point cloud module
// (crates/pointcloud/src/planes.rs) in a worker of their own, so the view
// keeps turning: { id, points (Float64Array), options, base } answers
// { id, planes, labels } or { id, error }.
import moduleUrl from '@rail-across/pointcloud/wasm/rail_across_pointcloud.wasm?url'
import { loadPointCloudModule, detectPlanes } from '@rail-across/pointcloud'

self.onmessage = async ({ data }) => {
  try {
    await loadPointCloudModule(new URL(moduleUrl, data.base))
    const { planes, labels } = detectPlanes(data.points, data.options)
    self.postMessage({ id: data.id, planes, labels }, [labels.buffer])
  } catch (err) {
    self.postMessage({ id: data.id, error: String(err?.message ?? err) })
  }
}
