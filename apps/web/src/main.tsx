import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Cesium loads workers and assets from here at runtime (copied by vite-plugin-static-copy).
;(window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = '/cesium/'

// No StrictMode: it mounts effects twice in development, which would create two Cesium viewers.
createRoot(document.getElementById('root')!).render(<App />)
