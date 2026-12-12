// The Layout-Tool's one build (decision 0003): core and server. The server components dock onto
// core first — before anything renders — through the extension points they fill.
import './server/register'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { reloadOnStaleBuild } from '@rail-across/ui'
// The suite's look first (its buttons), then the app's own styles over it.
import '@rail-across/ui/ui.css'
import '@rail-across/plan/plan.css'
import './core/index.css'
import App from './server/App.jsx'
import { initStorage } from './core/storage'
import { initWorkingCopies } from './server/workingCopies'
import { loadNtv2Grid } from '@rail-across/core/geometry'
import { coreModuleUrl, loadNative } from '@rail-across/core/native'
import { EDITS_CIVIL, TOOL_NAME } from './core/tool'

// A part loaded later that a deploy took away loads the page again, from the new build.
reloadOnStaleBuild()

// One build, two tools (decision 0008): the page says which it is, by its
// name and its mark — the Civil-Tool's a bridge.
document.title = `${TOOL_NAME} · Rail-Across-Suite`
if (EDITS_CIVIL) document.querySelector('link[rel="icon"]')?.setAttribute('href', './civil-favicon.svg')

// The grid first, then the store — in that order, not side by side.
//
// Hydrating the store rebuilds every element's display geometry in WGS84
// (persistenceUtils.hydrateProjects → elementReconstruct → utmToWgs84), and for
// a DHDN track that conversion is the one thing in the app that depends on the
// grid being there. Loaded side by side, IndexedDB always won: the grid is a
// network fetch plus ~90 ms of GeoTIFF parsing, a store read is neither. Every
// DHDN track was then drawn from coordinates carrying the 7-parameter
// fallback's error — 0.94 m, for the whole session, however ready the grid
// became a moment later.
//
// The grid needs nothing from the store, so it simply goes first. Both were
// already awaited before the first render; this only makes them serial, and a
// 24 kB file is not what startup waits for.
//
// The 3D view of the point clouds (phase 13) is a window of its own,
// `#/cloud3d?…`: it opens no working copy and loads three.js as a chunk of its
// own, which the app itself never fetches.
// The core's Rust module (decision 0005) first, before anything renders; without it
// the core runs on its JavaScript.
const native = loadNative(coreModuleUrl(document.baseURI))

if (location.hash.startsWith('#/cloud3d')) {
  native.then(loadNtv2Grid).then(() => import('./server/cloud3d/Cloud3dApp.jsx')).then((mod) => {
    const Cloud3dApp = mod.default
    createRoot(document.getElementById('root')).render(<StrictMode><Cloud3dApp /></StrictMode>)
  })
} else {
  native.then(loadNtv2Grid).then(initStorage).then(initWorkingCopies).then(() => {
    createRoot(document.getElementById('root')).render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
}
