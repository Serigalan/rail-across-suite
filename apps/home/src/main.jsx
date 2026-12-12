import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { coreModuleUrl, loadNative } from '@rail-across/core/native'
import App from './App'

// The core's Rust module (decision 0005) before anything renders; without it
// the core runs on its JavaScript.
// Under its content's name, as the deploy built the page (coreModuleUrl, VITE_RA_CORE): the plain name is gone.
loadNative(coreModuleUrl(document.baseURI)).finally(() => {
  createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
})
