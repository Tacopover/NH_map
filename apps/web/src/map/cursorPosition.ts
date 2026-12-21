import { Cartesian2, Cartographic, Math as CesiumMath, ScreenSpaceEventHandler, ScreenSpaceEventType, Viewer } from 'cesium'
import type { RdPoint } from '../geo/rd'
import { wgs84ToRd } from '../geo/rd'

/** Reports the RD coordinate of the ground under the mouse (undefined over the sky). */
export function trackCursorRd(viewer: Viewer, cb: (rd: RdPoint | undefined) => void): () => void {
  const handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
  let frame = 0
  let latest: Cartesian2 | undefined
  handler.setInputAction((movement: { endPosition: Cartesian2 }) => {
    latest = Cartesian2.clone(movement.endPosition)
    if (frame) return
    // At most one terrain pick per animation frame.
    frame = requestAnimationFrame(() => {
      frame = 0
      const ray = latest && viewer.camera.getPickRay(latest)
      const hit = ray && viewer.scene.globe.pick(ray, viewer.scene)
      if (!hit) return cb(undefined)
      const carto = Cartographic.fromCartesian(hit)
      cb(wgs84ToRd(CesiumMath.toDegrees(carto.longitude), CesiumMath.toDegrees(carto.latitude)))
    })
  }, ScreenSpaceEventType.MOUSE_MOVE)
  return () => {
    cancelAnimationFrame(frame)
    handler.destroy()
  }
}
