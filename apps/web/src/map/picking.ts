import { Cartesian2, Cesium3DTileFeature, ScreenSpaceEventHandler, ScreenSpaceEventType, Viewer } from 'cesium'
import type { BuildingsLayer } from './buildingsLayer'

/** What is under the cursor: one of our buildings (via its model or its pin). */
export interface MapHit {
  buildingId: string
  /** Set when an element of an IFC model was hit (not a pin). */
  modelId?: string
  globalId?: string
  ifcClass?: string
  /** Set when a group of pins was hit: all buildings in it. */
  group?: string[]
}

function hitAt(viewer: Viewer, layer: BuildingsLayer, position: Cartesian2): MapHit | null {
  const picked = viewer.scene.pick(position)
  if (!picked) return null
  if (picked instanceof Cesium3DTileFeature) {
    const owner = layer.lookup(picked.tileset)
    if (!owner) return null // a PDOK building
    return {
      buildingId: owner.buildingId,
      modelId: owner.modelId,
      globalId: picked.hasProperty('globalId') ? picked.getProperty('globalId') : undefined,
      ifcClass: picked.hasProperty('ifcClass') ? picked.getProperty('ifcClass') : undefined,
    }
  }
  const pins = layer.pinBuildings(picked)
  if (!pins.length) return null
  return pins.length > 1 ? { buildingId: pins[0], group: pins } : { buildingId: pins[0] }
}

/** Reports clicks on our buildings (or null for a click anywhere else). */
export function onMapClick(viewer: Viewer, layer: BuildingsLayer, callback: (hit: MapHit | null) => void) {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  handler.setInputAction(
    (event: { position: Cartesian2 }) => callback(hitAt(viewer, layer, event.position)),
    ScreenSpaceEventType.LEFT_CLICK,
  )
  return () => handler.destroy()
}

/**
 * Reports which building is under the mouse. Picking draws a small extra frame, so it
 * runs at most once per animation frame, and only when the mouse is near one of ours.
 */
export function onMapHover(viewer: Viewer, layer: BuildingsLayer, callback: (hit: MapHit | null) => void) {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  let pending: Cartesian2 | undefined
  let frame = 0
  let buttonDown = false
  for (const [down, up] of [
    [ScreenSpaceEventType.LEFT_DOWN, ScreenSpaceEventType.LEFT_UP],
    [ScreenSpaceEventType.RIGHT_DOWN, ScreenSpaceEventType.RIGHT_UP],
    [ScreenSpaceEventType.MIDDLE_DOWN, ScreenSpaceEventType.MIDDLE_UP],
  ]) {
    handler.setInputAction(() => (buttonDown = true), down)
    handler.setInputAction(() => (buttonDown = false), up)
  }
  handler.setInputAction((event: { endPosition: Cartesian2 }) => {
    // No hover picking while a mouse button is down (the camera is being dragged).
    if (buttonDown) return
    pending = Cartesian2.clone(event.endPosition, pending)
    if (frame) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (pending) callback(layer.isNear(pending) ? hitAt(viewer, layer, pending) : null)
    })
  }, ScreenSpaceEventType.MOUSE_MOVE)
  return () => {
    cancelAnimationFrame(frame)
    handler.destroy()
  }
}
