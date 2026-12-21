import { useCallback, useEffect, useRef, useState } from 'react'
import type { BuildingDetail, BuildingSummary } from './api'
import { BuildingCard } from './buildings/BuildingCard'
import { BuildingList } from './buildings/BuildingList'
import { UploadDialog } from './buildings/UploadDialog'
import { useBuildings } from './buildings/useBuildings'
import type { PlaceResult } from './geo/locatieserver'
import { BuildingsLayer } from './map/buildingsLayer'
import { flyToPoint } from './map/cameraControls'
import type { BaseLayer, MapHandles } from './map/createViewer'
import { MapControls } from './map/MapControls'
import { MapView } from './map/MapView'
import { onBuildingClick } from './map/picking'
import { PlacementPanel } from './placement/PlacementPanel'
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
  const [placingId, setPlacingId] = useState<string>()
  const layer = useRef<BuildingsLayer>(undefined)
  const [buildingsLayer, setBuildingsLayer] = useState<BuildingsLayer>()
  const placingRef = useRef<string>(undefined)

  const reportApiError = useCallback(() => toast(t.errors.apiUnavailable, 'error'), [toast])
  const { buildings, refresh } = useBuildings(reportApiError)

  const onReady = useCallback((handles: MapHandles) => {
    layer.current = new BuildingsLayer(handles.viewer, handles.pdok)
    ;(window as unknown as { nhBuildings: BuildingsLayer }).nhBuildings = layer.current
    setBuildingsLayer(layer.current)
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

  // Clicking a building on the map selects it (the placement tool handles its own clicks).
  useEffect(() => {
    if (!map || !layer.current) return
    const l = layer.current
    return onBuildingClick(map.viewer, (ts) => l.lookup(ts), (id) => {
      if (!placingRef.current) setSelectedId(id ?? undefined)
    })
  }, [map])
  useEffect(() => {
    placingRef.current = placingId
  }, [placingId])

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
    if (placingId) return
    setSelectedId(b.id)
    const summary = buildings.find((x) => x.id === b.id)
    // Buildings without a placement can't be flown to; the card offers "Place on map".
    if (summary && !summary.placement) return
    if (!layer.current?.flyTo(b.id)) toast(t.notOnMapYet)
  }
  const startPlacement = (id: string) => {
    setSelectedId(id)
    setPlacingId(id)
    layer.current?.flyTo(id)
  }
  const selected = buildings.find((b) => b.id === selectedId)
  const placing = buildings.find((b) => b.id === placingId)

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
      {map && buildingsLayer && placing && (
        <PlacementPanel
          key={placing.id}
          map={map}
          layer={buildingsLayer}
          building={placing}
          onSaved={async () => {
            const list = await refresh()
            // Put the saved placement on the map before the preview is dropped, so nothing jumps.
            if (list) layer.current?.sync(list)
          }}
          onClose={() => setPlacingId(undefined)}
        />
      )}
      {!placing && selected && (
        <BuildingCard building={selected} onPlace={() => startPlacement(selected.id)} onClose={() => setSelectedId(undefined)} />
      )}
      {uploadOpen && (
        <UploadDialog
          buildings={buildings}
          onClose={() => setUploadOpen(false)}
          onChanged={refresh}
          onGoTo={(b: BuildingDetail) => {
            setUploadOpen(false)
            // The list may not have the finished files yet; refresh, then fly or place.
            refresh().then((list) => {
              const fresh = list?.find((x) => x.id === b.id)
              if (fresh && !fresh.placement) startPlacement(b.id)
              else setTimeout(() => goToBuilding(b), 300)
            })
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
