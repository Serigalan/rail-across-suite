import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { coreModuleUrl, loadNative } from '@rail-across/core/native'
import '@rail-across/ui/ui.css'
import '@rail-across/plan/plan.css'
import './tool.css'
import App from './App.jsx'

// The core's Rust module (decision 0005) before anything renders; without it
// the core runs on its JavaScript.
loadNative(coreModuleUrl(document.baseURI)).finally(() => {
  createRoot(document.getElementById('root')).render(<StrictMode><App /></StrictMode>)
})
