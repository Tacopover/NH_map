import { Cesium3DTileset, Viewer } from 'cesium'
import type { Placement } from '../geo/transforms'
import { placementMatrix } from '../geo/transforms'
import { lowEndTilesetOptions } from './pdokLayers'

/** Load one IFC model's tileset and put it at its placement. */
export async function addModelTileset(
  viewer: Viewer,
  url: string,
  placement: Placement,
  napToEllipsoid?: number,
): Promise<Cesium3DTileset> {
  const tileset = await Cesium3DTileset.fromUrl(url, {
    ...lowEndTilesetOptions(),
    // Our own models are small; don't skip levels so the shell always shows first.
    skipLevelOfDetail: false,
  })
  tileset.modelMatrix = placementMatrix(placement, napToEllipsoid)
  viewer.scene.primitives.add(tileset)
  viewer.scene.requestRender()
  return tileset
}

export function movePlacement(
  viewer: Viewer,
  tileset: Cesium3DTileset,
  placement: Placement,
  napToEllipsoid?: number,
): void {
  tileset.modelMatrix = placementMatrix(placement, napToEllipsoid)
  viewer.scene.requestRender()
}
