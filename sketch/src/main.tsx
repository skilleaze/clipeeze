import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App'
import { initStore } from './store'

// Load saved projects first (and move any old ones out of the small browser storage).
initStore().catch(() => {}).finally(() => createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>))
