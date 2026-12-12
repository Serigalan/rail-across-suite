import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { reloadOnStaleBuild } from '@rail-across/ui'
import { coreModuleUrl, loadNative } from '@rail-across/core/native'
import App from './App'

// A part loaded later that a deploy took away loads the page again, from the new build.
reloadOnStaleBuild()

// The core's Rust module (decision 0005) before anything renders; without it
// the core runs on its JavaScript.
// Under its content's name, as the deploy built the page (coreModuleUrl, VITE_RA_CORE): the plain name is gone.
loadNative(coreModuleUrl(document.baseURI)).finally(() => {
  createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
})
