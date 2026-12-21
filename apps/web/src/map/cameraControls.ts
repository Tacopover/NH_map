import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  HeadingPitchRange,
  Math as CesiumMath,
  Rectangle,
  Viewer,
} from 'cesium'

/** Bounding box of Noord-Holland (lon/lat degrees), from the PDOK province outline. */
export const NH_BOUNDS = Rectangle.fromDegrees(4.4776, 52.1659, 5.3773, 53.2143)

/** How far (degrees) the camera may wander outside the province before it is pulled back. */
const BOUNDS_MARGIN_DEG = 0.25

/** Oblique view over the whole province. */
export function flyHome(viewer: Viewer, duration = 1.5): void {
  viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(4.8, 51.72, 95_000),
    orientation: { heading: 0, pitch: CesiumMath.toRadians(-45), roll: 0 },
    duration,
  })
}

/** Ground point in the middle of the screen, or undefined when looking at the sky. */
export function screenCenterOnGround(viewer: Viewer): Cartesian3 | undefined {
  const { scene } = viewer
  const canvas = scene.canvas
  const center = new Cartesian2(canvas.clientWidth / 2, canvas.clientHeight / 2)
  const ray = viewer.camera.getPickRay(center)
  return (ray && scene.globe.pick(ray, scene)) ?? viewer.camera.pickEllipsoid(center)
}

/** Zoom towards the centre of the screen by a fraction of the current distance. */
export function zoomBy(viewer: Viewer, factor: number): void {
  const target = screenCenterOnGround(viewer)
  const distance = target
    ? Cartesian3.distance(viewer.camera.positionWC, target)
    : viewer.camera.positionCartographic.height
  const amount = distance * Math.abs(factor)
  if (factor > 0) viewer.camera.zoomIn(amount)
  else viewer.camera.zoomOut(amount)
  viewer.scene.requestRender()
}

/** Turn the view to face north, rotating around the point in the middle of the screen. */
export function resetNorth(viewer: Viewer): void {
  const { camera } = viewer
  const target = screenCenterOnGround(viewer)
  if (!target) {
    camera.flyTo({
      destination: camera.positionWC,
      orientation: { heading: 0, pitch: camera.pitch, roll: 0 },
      duration: 0.6,
    })
    return
  }
  const range = Cartesian3.distance(camera.positionWC, target)
  camera.flyToBoundingSphere(new BoundingSphere(target, 0), {
    offset: new HeadingPitchRange(0, camera.pitch, range),
    duration: 0.6,
  })
}

/** Oblique fly-to of a point on the map (e.g. an address search result). */
export function flyToPoint(viewer: Viewer, lon: number, lat: number, range = 350): void {
  const carto = Cartographic.fromDegrees(lon, lat)
  const height = viewer.scene.globe.getHeight(carto) ?? 45
  const target = Cartesian3.fromDegrees(lon, lat, height)
  viewer.camera.flyToBoundingSphere(new BoundingSphere(target, 0), {
    offset: new HeadingPitchRange(0, CesiumMath.toRadians(-35), range),
    duration: 1.8,
  })
}

/**
 * Keep the camera over (roughly) Noord-Holland: after each move that ends outside the
 * province plus a margin, glide back to the nearest point inside.
 */
export function clampCameraToProvince(viewer: Viewer): () => void {
  const { camera } = viewer
  const west = CesiumMath.toDegrees(NH_BOUNDS.west) - BOUNDS_MARGIN_DEG
  const east = CesiumMath.toDegrees(NH_BOUNDS.east) + BOUNDS_MARGIN_DEG
  // The start view looks at the province from the south, so allow more room there.
  const south = CesiumMath.toDegrees(NH_BOUNDS.south) - BOUNDS_MARGIN_DEG - 0.5
  const north = CesiumMath.toDegrees(NH_BOUNDS.north) + BOUNDS_MARGIN_DEG
  return camera.moveEnd.addEventListener(() => {
    const pos = camera.positionCartographic
    const lon = CesiumMath.toDegrees(pos.longitude)
    const lat = CesiumMath.toDegrees(pos.latitude)
    const clampedLon = CesiumMath.clamp(lon, west, east)
    const clampedLat = CesiumMath.clamp(lat, south, north)
    if (clampedLon === lon && clampedLat === lat) return
    camera.flyTo({
      destination: Cartesian3.fromDegrees(clampedLon, clampedLat, pos.height),
      orientation: { heading: camera.heading, pitch: camera.pitch, roll: 0 },
      duration: 0.8,
    })
  })
}
