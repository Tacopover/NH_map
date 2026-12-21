import {
  Cartesian3,
  Color,
  Math as CesiumMath,
  Rectangle,
  Viewer,
} from 'cesium'
import 'cesium/Build/Cesium/Widgets/widgets.css'
import {
  PDOK_CREDIT,
  createAerialLayer,
  createBackgroundMapLayer,
  createBuildings,
  createTerrain,
  createTerrainSurfaces,
} from './pdokLayers'

/** Bounding box of Noord-Holland (lon/lat degrees), from the PDOK province outline. */
export const NH_BOUNDS = Rectangle.fromDegrees(4.4776, 52.1659, 5.3773, 53.2143)

export interface MapHandles {
  viewer: Viewer
  setBaseLayer: (layer: 'map' | 'aerial') => void
  /** Put the camera at lon/lat/height (m, ellipsoidal) looking north with the given pitch. */
  viewFrom: (lon: number, lat: number, height: number, pitchDeg?: number) => void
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
  scene.globe.baseColor = Color.fromCssColorString('#dfe3e6')
  scene.globe.depthTestAgainstTerrain = true
  scene.globe.maximumScreenSpaceError = 2
  scene.globe.tileCacheSize = 200
  scene.fog.enabled = true
  scene.screenSpaceCameraController.minimumZoomDistance = 2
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

  flyHome(viewer, 0)

  return {
    viewer,
    setBaseLayer(layer) {
      aerial.show = layer === 'aerial'
      surfaces.show = layer === 'map'
      background.show = true
      scene.requestRender()
    },
    viewFrom(lon, lat, height, pitchDeg = -35) {
      viewer.camera.setView({
        destination: Cartesian3.fromDegrees(lon, lat, height),
        orientation: { heading: 0, pitch: CesiumMath.toRadians(pitchDeg), roll: 0 },
      })
    },
  }
}

/** Draws the Noord-Holland boundary as ground-clamped lines (polygon outlines can't clamp to terrain). */
async function addProvinceOutline(viewer: Viewer): Promise<void> {
  const geojson = await (await fetch('/data/noord-holland.geojson')).json()
  const color = Color.fromCssColorString('#1f6feb').withAlpha(0.9)
  const polygons: number[][][][] =
    geojson.features[0].geometry.type === 'MultiPolygon'
      ? geojson.features[0].geometry.coordinates
      : [geojson.features[0].geometry.coordinates]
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

/** Oblique view over the whole province. */
export function flyHome(viewer: Viewer, duration = 1.5): void {
  viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(4.93, 51.72, 95_000),
    orientation: {
      heading: 0,
      pitch: CesiumMath.toRadians(-45),
      roll: 0,
    },
    duration,
  })
}
