/**
 * The 3D viewer (decision 0018): the layout tool's window `#/cloud3d` — the
 * variant's model with rails, sleepers and ballast each to be shown on its
 * own, and the project's point clouds. Every tool opens the same window for
 * a project; without the layout tool's main window open, it shows the
 * variant's checked-in head.
 */

/** The viewer's address for a project and variant, the layout tool beside the tool it is opened from. */
export function viewerUrl({ projectId, variantId = null, base = document.baseURI }) {
  const q = new URLSearchParams({ project: projectId })
  if (variantId) q.set('variant', variantId)
  return `${new URL('../layout/', base).href}#/cloud3d?${q}`
}

/** Open the project's 3D viewer, or bring it forward where it is open. */
export function openViewer({ projectId, variantId = null }) {
  const win = window.open(viewerUrl({ projectId, variantId }), `olt-cloud3d-${projectId}`)
  win?.focus()
  return win
}
