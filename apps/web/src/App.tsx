import { useCallback, useEffect, useRef, useState } from 'react'
import type { BuildingDetail, BuildingSummary } from './api'
import { BuildingList } from './buildings/BuildingList'
import { InfoCard } from './buildings/InfoCard'
import { UploadDialog } from './buildings/UploadDialog'
import { useBuildings } from './buildings/useBuildings'
import type { PlaceResult } from './geo/locatieserver'
import { BuildingsLayer } from './map/buildingsLayer'
import { flyToPoint } from './map/cameraControls'
import type { BaseLayer, MapHandles } from './map/createViewer'
import { MapControls } from './map/MapControls'
import { MapView } from './map/MapView'
import { InspectPanel, type SelectedElement } from './inspect/InspectPanel'
import { onMapClick, onMapHover, type MapHit } from './map/picking'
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
  /** Upload dialog: closed, or open (optionally for adding files to one building). */
  const [upload, setUpload] = useState<{ buildingId?: string }>()
  const [selectedId, setSelectedId] = useState<string>()
  const [placingId, setPlacingId] = useState<string>()
  const [inspectingId, setInspectingId] = useState<string>()
  const [element, setElement] = useState<SelectedElement>()
  const [seeThrough, setSeeThrough] = useState(false)
  const layer = useRef<BuildingsLayer>(undefined)
  const [buildingsLayer, setBuildingsLayer] = useState<BuildingsLayer>()
  // Latest click/hover handlers, so the Cesium event handlers never see stale state.
  const onClickRef = useRef<(hit: MapHit | null) => void>(() => undefined)
  const onHoverRef = useRef<(hit: MapHit | null) => void>(() => undefined)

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
    if (map.softwareRendering) toast(t.errors.softwareRendering, 'error')
    const offLoading = map.onLoadingChange(setLoading)
    const offError = map.onTileError((source) => toast(t.errors.tileFailed(source), 'error'))
    return () => {
      offLoading()
      offError()
    }
  }, [map, toast])

  useEffect(() => {
    if (!map || !buildingsLayer) return
    const offClick = onMapClick(map.viewer, buildingsLayer, (hit) => onClickRef.current(hit))
    const offHover = onMapHover(map.viewer, buildingsLayer, (hit) => onHoverRef.current(hit))
    return () => {
      offClick()
      offHover()
    }
  }, [map, buildingsLayer])

  // Keep the models on the map in step with the list.
  useEffect(() => {
    if (map) layer.current?.sync(buildings)
  }, [map, buildings])

  // Coming back from the viewer (/?building=<id>): select that building and go to it as
  // soon as its model is there.
  const [returnTo, setReturnTo] = useState(() => new URLSearchParams(location.search).get('building'))
  const returning = !!returnTo && !!buildingsLayer && buildings.some((b) => b.id === returnTo)
  if (returning && selectedId !== returnTo) setSelectedId(returnTo)
  useEffect(() => {
    if (!returning) return
    history.replaceState(null, '', '/')
    const started = Date.now()
    const timer = setInterval(() => {
      if (!buildingsLayer!.flyTo(returnTo!) && Date.now() - started < 15_000) return
      clearInterval(timer)
      setReturnTo(null)
    }, 200)
    return () => clearInterval(timer)
  }, [returning, returnTo, buildingsLayer])

  const changeBaseLayer = (next: BaseLayer) => {
    setBaseLayer(next)
    map?.setBaseLayer(next)
  }
  const goToPlace = (place: PlaceResult) => {
    if (map) flyToPoint(map.viewer, place.lon, place.lat, place.type === 'adres' ? 250 : 1500)
  }
  const goToBuilding = (b: Pick<BuildingSummary, 'id'>) => {
    if (placingId) return
    if (inspectingId && inspectingId !== b.id) stopInspecting(false)
    setSelectedId(b.id)
    const summary = buildings.find((x) => x.id === b.id)
    // Buildings without a placement can't be flown to; the card offers "Place on map".
    if (summary && !summary.placement) return
    if (!layer.current?.flyTo(b.id)) toast(t.notOnMapYet)
  }
  const startPlacement = (id: string) => {
    layer.current?.setHovered(undefined)
    setSelectedId(id)
    setPlacingId(id)
    layer.current?.flyTo(id)
  }
  const selectElement = (next: SelectedElement | undefined) => {
    setElement(next)
    layer.current?.setHighlightedElement(next)
  }
  const startInspecting = (id: string) => {
    layer.current?.setHovered(undefined)
    layer.current?.setInspected(id)
    layer.current?.flyTo(id, true)
    setInspectingId(id)
    setElement(undefined)
  }
  function stopInspecting(flyBack = true) {
    const id = inspectingId
    layer.current?.setInspected(undefined) // also clears the element highlight and hidden files
    map?.setGroundSeeThrough(false)
    setSeeThrough(false)
    setElement(undefined)
    setInspectingId(undefined)
    if (flyBack && id) layer.current?.flyTo(id)
  }

  // Keep the Cesium click/hover handlers pointed at the latest state.
  useEffect(() => {
    onClickRef.current = (hit) => {
      if (placingId) return // the placement tool handles its own clicks
      if (inspectingId) {
        const own = hit?.buildingId === inspectingId && hit.modelId && hit.globalId
        selectElement(own ? { modelId: hit.modelId!, globalId: hit.globalId! } : undefined)
        return
      }
      if (!hit) {
        setSelectedId(undefined)
        return
      }
      if (hit.group) {
        layer.current?.flyToGroup(hit.group)
        return
      }
      setSelectedId(hit.buildingId)
      // A pin is clicked from far away: fly in.
      if (!hit.modelId) layer.current?.flyTo(hit.buildingId)
    }
    onHoverRef.current = (hit) => {
      if (!map || placingId) return
      const clickable = inspectingId ? hit?.buildingId === inspectingId && !!hit.globalId : !!hit
      map.viewer.scene.canvas.style.cursor = clickable ? 'pointer' : ''
      if (!inspectingId) layer.current?.setHovered(hit?.buildingId)
    }
  })

  // Escape: clear the selected element, then leave inspect mode.
  useEffect(() => {
    if (!inspectingId) return
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLInputElement
      const typing = el.tagName === 'INPUT' && el.type !== 'checkbox' && el.type !== 'radio'
      if (e.key !== 'Escape' || typing) return
      if (element) selectElement(undefined)
      else stopInspecting()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const selected = buildings.find((b) => b.id === selectedId)
  const placing = buildings.find((b) => b.id === placingId)
  const inspecting = buildings.find((b) => b.id === inspectingId)

  return (
    <div className="app">
      <MapView onReady={onReady} onError={onError} />
      <LoadingBar active={loading} />
      <TopBar
        baseLayer={baseLayer}
        onBaseLayerChange={changeBaseLayer}
        onPlaceSelect={goToPlace}
        onAddBuilding={() => setUpload({})}
      />
      <BuildingList
        buildings={buildings}
        selectedId={selectedId}
        onSelect={goToBuilding}
        onHover={(b) => !placingId && !inspectingId && layer.current?.setHovered(b?.id)}
        onAddBuilding={() => setUpload({})}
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
      {!placing && inspecting && map && (
        <InspectPanel
          building={inspecting}
          selected={element}
          fileVisible={(id) => layer.current?.isFileVisible(id) ?? true}
          onFileVisible={(id, visible) => layer.current?.setFileVisible(id, visible)}
          seeThrough={seeThrough}
          onSeeThrough={(on) => {
            setSeeThrough(on)
            map.setGroundSeeThrough(on)
          }}
          onBack={() => stopInspecting()}
        />
      )}
      {!placing && !inspecting && selected && (
        <InfoCard
          key={selected.id}
          building={selected}
          onZoomIn={() => startInspecting(selected.id)}
          onPlace={() => startPlacement(selected.id)}
          onAddFiles={() => setUpload({ buildingId: selected.id })}
          onRenamed={refresh}
          onClose={() => setSelectedId(undefined)}
        />
      )}
      {upload && (
        <UploadDialog
          buildings={buildings}
          initialBuildingId={upload.buildingId}
          onClose={() => setUpload(undefined)}
          onChanged={refresh}
          onGoTo={(b: BuildingDetail) => {
            setUpload(undefined)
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
