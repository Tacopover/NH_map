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
