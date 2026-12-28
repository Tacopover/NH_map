import { Cartesian3, type Cesium3DTileset, type Viewer } from 'cesium'

/** Frames slower than this (ms) while moving make the map feel sluggish (under 25 per second). */
const SLOW_FRAME = 40
const SAMPLES = 6
/** The camera counts as stopped after standing still this long (ms). */
const STOPPED_AFTER = 250
/** Share of the normal resolution used while moving on a slow computer. */
const MOVING_SCALE = 0.5
/** On a slow computer PDOK buildings load less far away: this factor on their allowed error. */
const SLOW_BUILDINGS_FACTOR = 1.6

/**
 * Keeps moving smooth on slow computers. It times the frames drawn while the camera moves;
 * if they are slow, the map is drawn at half resolution during a move and sharp again as
 * soon as it stops, and fewer 3D buildings are loaded. Fast computers are not affected.
 */
export function adaptQuality(viewer: Viewer, buildings: Cesium3DTileset): void {
  const { scene, camera } = viewer
  let slow = false
  let moving = false
  let movedAt = 0
  let lastFrame: number | undefined
  let times: number[] = []
  const position = Cartesian3.clone(camera.positionWC)
  const direction = Cartesian3.clone(camera.directionWC)

  // Cesium's own moveStart/moveEnd also fire when the resolution changes (the picture's
  // proportions shift a little), so switching on those would go round in circles.
  scene.preUpdate.addEventListener(() => {
    const now = performance.now()
    if (
      !Cartesian3.equalsEpsilon(camera.positionWC, position, 0, 0.001) ||
      !Cartesian3.equalsEpsilon(camera.directionWC, direction, 0, 1e-7)
    ) {
      Cartesian3.clone(camera.positionWC, position)
      Cartesian3.clone(camera.directionWC, direction)
      movedAt = now
      if (!moving) {
        moving = true
        lastFrame = undefined
        if (slow) viewer.resolutionScale = MOVING_SCALE
      }
    } else if (moving && now - movedAt > STOPPED_AFTER) {
      moving = false
      if (viewer.resolutionScale !== 1) {
        viewer.resolutionScale = 1
        scene.requestRender()
      }
    }
  })
  scene.postRender.addEventListener(() => {
    if (slow || !moving) return
    const now = performance.now()
    if (lastFrame !== undefined) times.push(now - lastFrame)
    lastFrame = now
    if (times.length < SAMPLES) return
    const median = times.sort((a, b) => a - b)[SAMPLES >> 1]
    times = []
    if (median <= SLOW_FRAME) return
    slow = true
    viewer.resolutionScale = MOVING_SCALE
    buildings.maximumScreenSpaceError *= SLOW_BUILDINGS_FACTOR
  })
}

/** True when the browser draws without a graphics chip, which is many times slower. */
export function usesSoftwareRendering(viewer: Viewer): boolean {
  const gl = viewer.canvas.getContext('webgl2') ?? viewer.canvas.getContext('webgl')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const renderer = String(gl?.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER) ?? '')
  return /swiftshader|llvmpipe|software|basic render/i.test(renderer)
}
