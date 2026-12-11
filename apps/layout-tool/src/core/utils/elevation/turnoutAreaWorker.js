// Weichenbereich bearbeiten off the main thread: one task after another — the
// planes of a part of the variants (switch turnoutArea with `ask.variants`), or
// one variant worked out whole (`ask.variant`) —, the page responsive, several
// workers sharing them out (turnoutAreaJob.js).
// The project and the page's Rust module come with the first task and are
// kept for the next.
import { turnoutArea } from '@rail-across/core/switch'
import { loadNative } from '@rail-across/core/native'

let project = null
let loaded = null

self.onmessage = async (e) => {
  const { tracks, switches, ask, native } = e.data
  try {
    if (tracks) project = { tracks, switches }
    // The page's Rust module, loaded once: the core's turnout area is worked out in it.
    if (native) loaded = loadNative(native)
    if (loaded && !(await loaded)) throw new Error('native_not_loaded')
    self.postMessage({ ok: true, result: turnoutArea(project.tracks, project.switches, ask) })
  } catch (err) {
    self.postMessage({ ok: false, message: err?.message ?? String(err) })
  }
}
