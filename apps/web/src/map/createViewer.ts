import { Cartesian3, Cesium3DTileset, Color, CustomDataSource, Viewer } from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import { adaptQuality, usesSoftwareRendering } from './adaptiveQuality'
import { clampCameraToProvince, flyHome } from './cameraControls'
import {
  PDOK_CREDIT,
  createAerialLayer,
  createBackgroundMapLayer,
  createBuildings,
  createDaylight,
  createTerrain,
} from './pdokLayers'

export type BaseLayer = 'map' | 'aerial'

export interface MapHandles {
  viewer: Viewer
  /** The PDOK 3D buildings, e.g. to clip them under our own models. */
  pdok: { buildings: Cesium3DTileset }
  setBaseLayer: (layer: BaseLayer) => void
  /** Make the ground see-through, e.g. to look at basements. */
  setGroundSeeThrough: (on: boolean) => void
  /** Put the camera at lon/lat/height (m, ellipsoidal) looking north with the given pitch. */
  viewFrom: (lon: number, lat: number, height: number, pitchDeg?: number) => void
  /** True when the browser draws without a graphics chip, so the map will be slow. */
  softwareRendering: boolean
  /** Called with true while terrain or tiles are still loading, false when done. */
  onLoadingChange: (cb: (loading: boolean) => void) => () => void
  /** Called once per failing data source (e.g. PDOK unreachable). */
  onTileError: (cb: (source: string) => void) => () => void
}

/** The PDOK buildings are drawn below this camera height (m); above it the map image shows their outlines. */
const BUILDINGS_MAX_HEIGHT = 900
/** The province outline is only drawn above this camera height (m). */
const OUTLINE_MIN_HEIGHT = 8000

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
    // On laptops with two graphics chips, ask for the fast one.
    contextOptions: { webgl: { powerPreference: 'high-performance' } },
  })
  const { scene } = viewer
  scene.postProcessStages.fxaa.enabled = true
  // A plain light sky instead of black space with stars (skips loading the star textures).
  if (scene.skyBox) scene.skyBox.show = false
  scene.backgroundColor = Color.fromCssColorString('#e6edf3')
  scene.globe.baseColor = Color.fromCssColorString('#dfe3e6')
  scene.globe.depthTestAgainstTerrain = true
  scene.globe.maximumScreenSpaceError = 2
  // Keep recently seen ground in memory, so going back shows a finished map right away.
  scene.globe.tileCacheSize = 500
  // Costs work on every pixel and adds nothing at this scale.
  scene.globe.showGroundAtmosphere = false
  if (scene.sun) scene.sun.show = false
  if (scene.moon) scene.moon.show = false
  if (scene.skyAtmosphere) scene.skyAtmosphere.show = false
  // Fog still skips loading ground near the horizon, but isn't drawn.
  scene.fog.enabled = true
  scene.fog.renderable = false
  scene.light = createDaylight()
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

  const buildings = await createBuildings()
  scene.primitives.add(buildings)

  const outline = await addProvinceOutline(viewer)
  // Decided each frame, before anything is drawn.
  scene.preUpdate.addEventListener(() => {
    const { height } = viewer.camera.positionCartographic
    buildings.show = height < BUILDINGS_MAX_HEIGHT
    outline.show = height > OUTLINE_MIN_HEIGHT
  })
  clampCameraToProvince(viewer)
  flyHome(viewer, 0)

  adaptQuality(viewer, buildings)
  // `?fps` in the address shows the frame rate, for comparing computers.
  scene.debugShowFramesPerSecond = new URLSearchParams(location.search).has('fps')

  const loading = trackLoading(viewer, buildings)
  const errors = trackErrors(viewer, { 'PDOK buildings': buildings })

  return {
    viewer,
    pdok: { buildings },
    setBaseLayer(layer) {
      aerial.show = layer === 'aerial'
      background.show = layer === 'map'
      scene.requestRender()
    },
    setGroundSeeThrough(on) {
      const { translucency } = scene.globe
      translucency.enabled = on
      translucency.frontFaceAlpha = 0.35
      translucency.backFaceAlpha = 0.35
      // Seen through the ground, the globe's underside is black by default; use a light grey.
      scene.globe.undergroundColor = on ? Color.fromCssColorString('#c9d1d9') : Color.BLACK
      scene.requestRender()
    },
    viewFrom(lon, lat, height, pitchDeg = -35) {
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(lon, lat, height),
        orientation: { heading: 0, pitch: (pitchDeg * Math.PI) / 180, roll: 0 },
      })
    },
    softwareRendering: usesSoftwareRendering(viewer),
    onLoadingChange: loading,
    onTileError: errors,
  }
}

/** Loading shorter than this (ms) isn't reported, so small moves don't flash the loading bar. */
const LOADING_DELAY = 400

/** Reports whether the ground or the PDOK buildings in view are still loading. */
function trackLoading(viewer: Viewer, buildings: Cesium3DTileset) {
  const listeners = new Set<(loading: boolean) => void>()
  let globePending = 0
  let buildingsPending = 0
  let reported: boolean | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const isBusy = () => globePending > 0 || (buildings.show && buildingsPending > 0)
  const report = (busy: boolean) => {
    if (busy === reported) return
    reported = busy
    listeners.forEach((cb) => cb(busy))
  }
  const update = () => {
    if (!isBusy()) {
      clearTimeout(timer)
      timer = undefined
      report(false)
    } else {
      timer ??= setTimeout(() => {
        timer = undefined
        report(isBusy())
      }, LOADING_DELAY)
    }
  }
  viewer.scene.globe.tileLoadProgressEvent.addEventListener((queueLength: number) => {
    globePending = queueLength
    update()
  })
  // Moving can show or hide the buildings, which changes what counts as loading.
  viewer.camera.moveEnd.addEventListener(update)
  buildings.loadProgress.addEventListener((pending: number, processing: number) => {
    buildingsPending = pending + processing
    update()
  })
  return (cb: (loading: boolean) => void) => {
    listeners.add(cb)
    if (reported !== undefined) cb(reported)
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
async function addProvinceOutline(viewer: Viewer): Promise<CustomDataSource> {
  const outline = new CustomDataSource('province-outline')
  const geojson = await (await fetch('/data/noord-holland.geojson')).json()
  const color = Color.fromCssColorString('#1f6feb').withAlpha(0.9)
  const geometry = geojson.features[0].geometry
  const polygons: number[][][][] =
    geometry.type === 'MultiPolygon' ? geometry.coordinates : [geometry.coordinates]
  for (const polygon of polygons) {
    for (const ring of polygon) {
      outline.entities.add({
        polyline: {
          positions: Cartesian3.fromDegreesArray(ring.flat()),
          width: 3,
          material: color,
          clampToGround: true,
        },
      })
    }
  }
  await viewer.dataSources.add(outline)
  return outline
}
