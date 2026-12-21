import { Cartesian3, Math as CesiumMath, Matrix3, Matrix4, Transforms } from 'cesium'
import { gridConvergenceDeg, rdToWgs84 } from './rd'

/** Where a model sits on the map. Stored in RD/NAP terms, like Dutch drawings. */
export interface Placement {
  rdX: number
  rdY: number
  /** NAP height (m) of the model's local origin. */
  napZ: number
  /** Clockwise rotation (degrees) relative to RD grid north. */
  rotationDeg: number
}

/**
 * Geoid height: ellipsoidal height = NAP + this. ~43 m in Noord-Holland.
 * The backend computes it per building with NLGEO2018; this is the fallback.
 */
export const DEFAULT_NAP_TO_ELLIPSOID = 43.2

/** Model matrix that puts a tileset's local origin at the placement. */
export function placementMatrix(p: Placement, napToEllipsoid = DEFAULT_NAP_TO_ELLIPSOID): Matrix4 {
  const [lon, lat] = rdToWgs84(p.rdX, p.rdY)
  const origin = Cartesian3.fromDegrees(lon, lat, p.napZ + napToEllipsoid)
  const enu = Transforms.eastNorthUpToFixedFrame(origin)
  const clockwise = p.rotationDeg + gridConvergenceDeg(p.rdX, p.rdY)
  const rotation = Matrix4.fromRotation(Matrix3.fromRotationZ(CesiumMath.toRadians(-clockwise)))
  return Matrix4.multiply(enu, rotation, new Matrix4())
}

/** A file's nudge relative to its building, in the building's own (rotated) axes. */
export interface PlacementOffset {
  x: number
  y: number
  z: number
  rotationDeg: number
}

const rad = (deg: number) => (deg * Math.PI) / 180

/** Turn a vector clockwise by `deg` (x east, y north). */
export function rotateClockwise(x: number, y: number, deg: number): [number, number] {
  const c = Math.cos(rad(deg))
  const s = Math.sin(rad(deg))
  return [x * c + y * s, -x * s + y * c]
}

/** Where one file of a building goes: the building placement plus the file's own nudge. */
export function filePlacement(building: Placement, offset: PlacementOffset): Placement {
  const [dx, dy] = rotateClockwise(offset.x, offset.y, building.rotationDeg)
  return {
    rdX: building.rdX + dx,
    rdY: building.rdY + dy,
    napZ: building.napZ + offset.z,
    rotationDeg: building.rotationDeg + offset.rotationDeg,
  }
}

/** The nudge that puts a file at `file` when its building is at `building`. */
export function offsetFor(building: Placement, file: Placement): PlacementOffset {
  const [x, y] = rotateClockwise(file.rdX - building.rdX, file.rdY - building.rdY, -building.rotationDeg)
  return { x, y, z: file.napZ - building.napZ, rotationDeg: normalizeDeg(file.rotationDeg - building.rotationDeg) }
}

/** Degrees in (-180, 180]. */
export function normalizeDeg(deg: number): number {
  const d = ((deg % 360) + 360) % 360
  return d > 180 ? d - 360 : d
}

/** A model-local point (metres around the origin) in RD coordinates. */
export function localToRd(p: Placement, x: number, y: number): [number, number] {
  const [dx, dy] = rotateClockwise(x, y, p.rotationDeg)
  return [p.rdX + dx, p.rdY + dy]
}

/** Clockwise angle (degrees) from grid north of the direction from `from` to `to`. */
export function bearingDeg(fromX: number, fromY: number, toX: number, toY: number): number {
  return (Math.atan2(toX - fromX, toY - fromY) * 180) / Math.PI
}

/** Convex hull (counter-clockwise) of 2D points, Andrew's monotone chain. */
export function convexHull(points: [number, number][]): [number, number][] {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  if (pts.length < 3) return pts
  const cross = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1))
}

/** Grow a convex polygon outward by `margin` metres (vertex offset along the bisector). */
export function growConvex(hull: [number, number][], margin: number): [number, number][] {
  const n = hull.length
  if (n < 3) return hull
  return hull.map((p, i) => {
    const prev = hull[(i + n - 1) % n]
    const next = hull[(i + 1) % n]
    // Outward normals of the two edges (counter-clockwise polygon: normal is (dy, -dx)).
    const n1 = unit(p[1] - prev[1], prev[0] - p[0])
    const n2 = unit(next[1] - p[1], p[0] - next[0])
    const bis = unit(n1[0] + n2[0], n1[1] + n2[1])
    const cosHalf = Math.max(0.3, bis[0] * n1[0] + bis[1] * n1[1])
    return [p[0] + (bis[0] * margin) / cosHalf, p[1] + (bis[1] * margin) / cosHalf]
  })
}

function unit(x: number, y: number): [number, number] {
  const len = Math.hypot(x, y) || 1
  return [x / len, y / len]
}
