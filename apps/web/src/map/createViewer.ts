import { Cartesian3, Cesium3DTileStyle, Cesium3DTileset, Color, Viewer } from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { clampCameraToProvince, flyHome } from './cameraControls'
import {
  PDOK_CREDIT,
  createAerialLayer,
  createBackgroundMapLayer,
  createBuildings,
  createTerrain,
  createTerrainSurfaces,
} from './pdokLayers'

export type BaseLayer = 'map' | 'aerial'

export interface MapHandles {
  viewer: Viewer
  /** The PDOK 3D tilesets, e.g. to clip them under our own models. */
  pdok: { buildings: Cesium3DTileset; surfaces: Cesium3DTileset }
  setBaseLayer: (layer: BaseLayer) => void
  /** Make the ground (terrain and PDOK ground surfaces) see-through, e.g. to look at basements. */
  setGroundSeeThrough: (on: boolean) => void
  /** Put the camera at lon/lat/height (m, ellipsoidal) looking north with the given pitch. */
  viewFrom: (lon: number, lat: number, height: number, pitchDeg?: number) => void
  /** Called with true while terrain or tiles are still loading, false when done. */
  onLoadingChange: (cb: (loading: boolean) => void) => () => void
  /** Called once per failing data source (e.g. PDOK unreachable). */
  onTileError: (cb: (source: string) => void) => () => void
}

export async function createViewer(container: HTMLElement): Promise<MapHandles> {
  const viewer = new Viewer(container, {
    baseLayer: false,
    terrainProvider: await createTerrain(),
    animation: false,
    timeline: false,
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    navigationHelpButton: false,
    fullscreenButton: false,
    infoBox: false,
    selectionIndicator: false,
    // Only render when something changes: big win for slow machines.
    requestRenderMode: true,
    maximumRenderTimeChange: Infinity,
    msaaSamples: 1,
  })
  const { scene } = viewer
  scene.postProcessStages.fxaa.enabled = true
  // A plain light sky instead of black space with stars (also skips loading the star textures).
  if (scene.skyBox) scene.skyBox.show = false
  scene.backgroundColor = Color.fromCssColorString('#e6edf3')
  scene.globe.baseColor = Color.fromCssColorString('#dfe3e6')
  scene.globe.depthTestAgainstTerrain = true
  scene.globe.maximumScreenSpaceError = 2
  scene.globe.tileCacheSize = 200
  scene.fog.enabled = true
  scene.screenSpaceCameraController.minimumZoomDistance = 2
  // Fire camera.changed often enough to keep the compass in step.
  viewer.camera.percentageChanged = 0.001
  scene.screenSpaceCameraController.maximumZoomDistance = 250_000
  viewer.creditDisplay.addStaticCredit(PDOK_CREDIT)

  const background = createBackgroundMapLayer()
  const aerial = createAerialLayer()
  viewer.imageryLayers.add(background)
  viewer.imageryLayers.add(aerial)
  aerial.show = false

  const [surfaces, buildings] = await Promise.all([createTerrainSurfaces(), createBuildings()])
  scene.primitives.add(surfaces)
  scene.primitives.add(buildings)

  await addProvinceOutline(viewer)
  clampCameraToProvince(viewer)
  flyHome(viewer, 0)

  const loading = trackLoading(viewer, [surfaces, buildings])
  const errors = trackErrors(viewer, { 'PDOK terrain surfaces': surfaces, 'PDOK buildings': buildings })

  return {
    viewer,
    pdok: { buildings, surfaces },
    setBaseLayer(layer) {
      aerial.show = layer === 'aerial'
      surfaces.show = layer === 'map'
      scene.requestRender()
    },
    setGroundSeeThrough(on) {
      const { translucency } = scene.globe
      translucency.enabled = on
      translucency.frontFaceAlpha = 0.35
      translucency.backFaceAlpha = 0.35
      // Seen through the ground, the globe's underside is black by default; use a light grey.
      scene.globe.undergroundColor = on ? Color.fromCssColorString('#c9d1d9') : Color.BLACK
      surfaces.style = on ? new Cesium3DTileStyle({ color: 'color("white", 0.35)' }) : undefined
      scene.requestRender()
    },
    viewFrom(lon, lat, height, pitchDeg = -35) {
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(lon, lat, height),
        orientation: { heading: 0, pitch: (pitchDeg * Math.PI) / 180, roll: 0 },
      })
    },
    onLoadingChange: loading,
    onTileError: errors,
  }
}

/** Reports whether the globe or any tileset is still fetching or processing tiles. */
function trackLoading(viewer: Viewer, tilesets: Cesium3DTileset[]) {
  const listeners = new Set<(loading: boolean) => void>()
  let globePending = 0
  const tilesetPending = new Map<Cesium3DTileset, number>()
  let last: boolean | undefined
  const emit = () => {
    let busy = globePending > 0
    for (const n of tilesetPending.values()) busy ||= n > 0
    if (busy !== last) {
      last = busy
      listeners.forEach((cb) => cb(busy))
    }
  }
  viewer.scene.globe.tileLoadProgressEvent.addEventListener((queueLength: number) => {
    globePending = queueLength
    emit()
  })
  for (const ts of tilesets) {
    ts.loadProgress.addEventListener((pending: number, processing: number) => {
      tilesetPending.set(ts, pending + processing)
      emit()
    })
  }
  return (cb: (loading: boolean) => void) => {
    listeners.add(cb)
    if (last !== undefined) cb(last)
    return () => listeners.delete(cb)
  }
}

/** Reports each failing source once, so the UI can show a single toast instead of hundreds. */
function trackErrors(viewer: Viewer, tilesets: Record<string, Cesium3DTileset>) {
  const listeners = new Set<(source: string) => void>()
  const reported = new Set<string>()
  const report = (source: string) => {
    if (reported.has(source)) return
    reported.add(source)
    listeners.forEach((cb) => cb(source))
  }
  for (const [name, ts] of Object.entries(tilesets)) {
    ts.tileFailed.addEventListener(() => report(name))
  }
  for (let i = 0; i < viewer.imageryLayers.length; i++) {
    viewer.imageryLayers.get(i).imageryProvider.errorEvent?.addEventListener(() => report('PDOK map images'))
  }
  viewer.terrainProvider.errorEvent?.addEventListener(() => report('PDOK terrain'))
  return (cb: (source: string) => void) => {
    listeners.add(cb)
    return () => listeners.delete(cb)
  }
}

/** Draws the Noord-Holland boundary as ground-clamped lines (polygon outlines can't clamp to terrain). */
async function addProvinceOutline(viewer: Viewer): Promise<void> {
  const geojson = await (await fetch('/data/noord-holland.geojson')).json()
  const color = Color.fromCssColorString('#1f6feb').withAlpha(0.9)
  const geometry = geojson.features[0].geometry
  const polygons: number[][][][] =
    geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]
  for (const polygon of polygons) {
    for (const ring of polygon) {
      viewer.entities.add({
        polyline: {
          positions: Cartesian3.fromDegreesArray(ring.flat()),
          width: 3,
          material: color,
          clampToGround: true,
        },
      })
    }
  }
}
