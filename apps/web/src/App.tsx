import { useCallback, useEffect, useRef, useState } from 'react'
import type { BuildingDetail, BuildingSummary } from './api'
import { BuildingList } from './buildings/BuildingList'
import { UploadDialog } from './buildings/UploadDialog'
import { useBuildings } from './buildings/useBuildings'
import type { PlaceResult } from './geo/locatieserver'
import { BuildingsLayer } from './map/buildingsLayer'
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
  const [uploadOpen, setUploadOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<string>()
  const layer = useRef<BuildingsLayer>(undefined)

  const reportApiError = useCallback(() => toast(t.errors.apiUnavailable, 'error'), [toast])
  const { buildings, refresh } = useBuildings(reportApiError)

  const onReady = useCallback((handles: MapHandles) => {
    layer.current = new BuildingsLayer(handles.viewer)
    ;(window as unknown as { nhBuildings: BuildingsLayer }).nhBuildings = layer.current
    setMap(handles)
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

  // Keep the models on the map in step with the list.
  useEffect(() => {
    if (map) layer.current?.sync(buildings)
  }, [map, buildings])

  const changeBaseLayer = (next: BaseLayer) => {
    setBaseLayer(next)
    map?.setBaseLayer(next)
  }
  const goToPlace = (place: PlaceResult) => {
    if (map) flyToPoint(map.viewer, place.lon, place.lat, place.type === 'adres' ? 250 : 1500)
  }
  const goToBuilding = (b: Pick<BuildingSummary, 'id'>) => {
    setSelectedId(b.id)
    if (!layer.current?.flyTo(b.id)) toast(t.notOnMapYet)
  }

  return (
    <div className="app">
      <MapView onReady={onReady} onError={onError} />
      <LoadingBar active={loading} />
      <TopBar
        baseLayer={baseLayer}
        onBaseLayerChange={changeBaseLayer}
        onPlaceSelect={goToPlace}
        onAddBuilding={() => setUploadOpen(true)}
      />
      <BuildingList
        buildings={buildings}
        selectedId={selectedId}
        onSelect={goToBuilding}
        onHover={() => undefined}
        onAddBuilding={() => setUploadOpen(true)}
      />
      {map && <MapControls map={map} />}
      {uploadOpen && (
        <UploadDialog
          buildings={buildings}
          onClose={() => setUploadOpen(false)}
          onChanged={refresh}
          onGoTo={(b: BuildingDetail) => {
            setUploadOpen(false)
            // The list may not have the finished files yet; refresh, then fly.
            refresh().then(() => setTimeout(() => goToBuilding(b), 300))
          }}
        />
      )}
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
