import {
  Cartesian2,
  Cesium3DTileFeature,
  Color,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
} from 'cesium'

export interface PickedElement {
  globalId: string
  ifcClass: string
  name: string
  feature: Cesium3DTileFeature
}

const HIGHLIGHT = Color.fromCssColorString('#1f6feb')

/**
 * Click handler for our IFC tilesets: highlights the clicked element and reports its
 * GlobalId. PDOK buildings have no globalId property and are ignored.
 */
export function onElementClick(viewer: Viewer, callback: (picked: PickedElement | null) => void) {
  let selected: Cesium3DTileFeature | undefined
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  handler.setInputAction((event: { position: Cartesian2 }) => {
    if (selected) {
      selected.color = Color.WHITE
      selected = undefined
    }
    const picked = viewer.scene.pick(event.position)
    if (picked instanceof Cesium3DTileFeature && picked.hasProperty('globalId')) {
      selected = picked
      picked.color = HIGHLIGHT
      callback({
        globalId: picked.getProperty('globalId'),
        ifcClass: picked.getProperty('ifcClass'),
        name: picked.getProperty('name'),
        feature: picked,
      })
    } else {
      callback(null)
    }
    viewer.scene.requestRender()
  }, ScreenSpaceEventType.LEFT_CLICK)
  return () => handler.destroy()
}

/**
 * Click handler that reports which of our buildings was clicked (or null for anything
 * else). Used to select buildings on the overview map.
 */
export function onBuildingClick(
  viewer: Viewer,
  lookup: (tileset: Cesium3DTileFeature['tileset']) => { buildingId: string } | undefined,
  callback: (buildingId: string | null) => void,
) {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  handler.setInputAction((event: { position: Cartesian2 }) => {
    const picked = viewer.scene.pick(event.position)
    const owner = picked instanceof Cesium3DTileFeature ? lookup(picked.tileset) : undefined
    callback(owner?.buildingId ?? null)
  }, ScreenSpaceEventType.LEFT_CLICK)
  return () => handler.destroy()
}
