import proj4 from 'proj4'

/**
 * RD New (EPSG:28992) <-> WGS84 using the 7-parameter Helmert transformation.
 * Accurate to roughly 0.5-1 m, fine for the POC. The exact RDNAPTRANS grid
 * transformation is on the backlog.
 */
proj4.defs(
  'EPSG:28992',
  '+proj=sterea +lat_0=52.15616055555555 +lon_0=5.38763888888889 +k=0.9999079 ' +
    '+x_0=155000 +y_0=463000 +ellps=bessel ' +
    '+towgs84=565.417,50.3319,465.552,-0.398957,0.343988,-1.8774,4.0725 +units=m +no_defs',
)

const rd = proj4('EPSG:28992', 'EPSG:4326')

export interface RdPoint {
  x: number
  y: number
}

/** RD x/y (m) -> [lon, lat] degrees. */
export function rdToWgs84(x: number, y: number): [number, number] {
  const [lon, lat] = rd.forward([x, y])
  return [lon, lat]
}

/** [lon, lat] degrees -> RD x/y (m). */
export function wgs84ToRd(lon: number, lat: number): RdPoint {
  const [x, y] = rd.inverse([lon, lat])
  return { x, y }
}

/**
 * Angle (degrees, clockwise) from true north to RD grid north at a point.
 * Needed because a rotation entered in RD terms is relative to grid north.
 */
export function gridConvergenceDeg(x: number, y: number): number {
  const [lon0, lat0] = rdToWgs84(x, y)
  const [lon1, lat1] = rdToWgs84(x, y + 100)
  const dEast = (lon1 - lon0) * Math.cos((lat0 * Math.PI) / 180)
  const dNorth = lat1 - lat0
  return (Math.atan2(dEast, dNorth) * 180) / Math.PI
}
