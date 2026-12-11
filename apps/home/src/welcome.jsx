import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import WelcomePage from './Welcome'
import '@rail-across/ui/ui.css'
import './home.css'
import './welcome.css'

createRoot(document.getElementById('root')).render(<StrictMode><WelcomePage /></StrictMode>)
