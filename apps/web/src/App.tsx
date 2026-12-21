import { useCallback, useEffect, useState } from 'react'
import { BuildingList } from './buildings/BuildingList'
import type { BuildingSummary } from './buildings/types'
import type { PlaceResult } from './geo/locatieserver'
import { flyToPoint } from './map/cameraControls'
import type { BaseLayer, MapHandles } from './map/createViewer'
import { MapControls } from './map/MapControls'
import { MapView } from './map/MapView'
import { t } from './strings'
import { LoadingBar } from './ui/LoadingBar'
import { TopBar } from './ui/TopBar'
import { ToastProvider } from './ui/Toasts'
import { useToast } from './ui/toastContext'

function MapApp() {
  const toast = useToast()
  const [map, setMap] = useState<MapHandles>()
  const [baseLayer, setBaseLayer] = useState<BaseLayer>('map')
  const [loading, setLoading] = useState(true)
  // Filled from the API in Phase 2.
  const [buildings] = useState<BuildingSummary[]>([])

  const onReady = useCallback((handles: MapHandles) => {
    setMap(handles)
    if (new URLSearchParams(location.search).has('spike')) {
      import('./spike').then((m) => m.runSpike(handles))
    }
  }, [])
  const onError = useCallback(
    (e: unknown) => {
      console.error(e)
      setLoading(false)
      toast(t.errors.mapFailed, 'error')
    },
    [toast],
  )

  useEffect(() => {
    if (!map) return
    const offLoading = map.onLoadingChange(setLoading)
    const offError = map.onTileError((source) => toast(t.errors.tileFailed(source), 'error'))
    return () => {
      offLoading()
      offError()
    }
  }, [map, toast])

  const changeBaseLayer = (layer: BaseLayer) => {
    setBaseLayer(layer)
    map?.setBaseLayer(layer)
  }
  const goToPlace = (place: PlaceResult) => {
    if (map) flyToPoint(map.viewer, place.lon, place.lat, place.type === 'adres' ? 250 : 1500)
  }
  const addBuilding = () => toast(t.addBuildingSoon)

  return (
    <div className="app">
      <MapView onReady={onReady} onError={onError} />
      <LoadingBar active={loading} />
      <TopBar
        baseLayer={baseLayer}
        onBaseLayerChange={changeBaseLayer}
        onPlaceSelect={goToPlace}
        onAddBuilding={addBuilding}
      />
      <BuildingList
        buildings={buildings}
        onSelect={() => undefined}
        onHover={() => undefined}
        onAddBuilding={addBuilding}
      />
      {map && <MapControls map={map} />}
    </div>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <MapApp />
    </ToastProvider>
  )
}
