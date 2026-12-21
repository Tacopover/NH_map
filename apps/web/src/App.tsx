import { useCallback } from 'react'
import type { MapHandles } from './map/createViewer'
import { MapView } from './map/MapView'

export default function App() {
  const onReady = useCallback((handles: MapHandles) => {
    if (new URLSearchParams(location.search).has('spike')) {
      import('./spike').then((m) => m.runSpike(handles))
    }
  }, [])
  return (
    <div className="app">
      <MapView onReady={onReady} />
    </div>
  )
}
