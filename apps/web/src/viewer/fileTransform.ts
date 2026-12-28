import { Matrix4 } from 'three'
import type { Offset } from '../api'

// The viewer draws in metres with y up: x = building east, y = up, z = building south.
// IFC files are x east, y north, z up. "Building" axes: the map placement is left out, so
// the building always stands straight in the viewer, however it is turned on the map.

/** IFC axes (z up) to viewer axes (y up). */
const Z_UP_TO_Y_UP = new Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1)

/**
 * Where one file goes in the viewer, the same way the map does it: relative to the
 * building's shared origin, plus the file's own saved nudge.
 *
 * @param coordination the move that made the viewer file's local coordinates from the IFC
 *   position (y up); undone here, so files with different local coordinates line up
 * @param origin the building origin in IFC engineering coordinates (z up)
 */
export function fileTransform(coordination: Matrix4, origin: [number, number, number], offset: Offset): Matrix4 {
  const toOrigin = new Matrix4().makeTranslation(-origin[0], -origin[1], -origin[2])
  const nudge = new Matrix4()
    .makeRotationZ((-offset.rotationDeg * Math.PI) / 180) // clockwise seen from above
    .setPosition(offset.x, offset.y, offset.z)
  return new Matrix4()
    .copy(Z_UP_TO_Y_UP)
    .multiply(nudge)
    .multiply(toOrigin)
    .multiply(Z_UP_TO_Y_UP.clone().invert())
    .multiply(coordination.clone().invert())
}
