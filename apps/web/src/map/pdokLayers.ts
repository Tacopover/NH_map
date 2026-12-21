import {
  Cesium3DTileset,
  CesiumTerrainProvider,
  ImageryLayer,
  UrlTemplateImageryProvider,
  WebMercatorTilingScheme,
  Credit,
} from 'cesium'

// PDOK / Kadaster open data (CC BY 4.0, no key needed).
const PDOK_3D = 'https://api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1/collections'

export const PDOK_CREDIT = new Credit(
  'Kaartdata: <a href="https://www.pdok.nl" target="_blank">PDOK</a> / Kadaster (CC BY 4.0)',
  true,
)

/** AHN-based digital terrain model, quantized mesh. Heights are ellipsoidal (WGS84). */
export function createTerrain(): Promise<CesiumTerrainProvider> {
  return CesiumTerrainProvider.fromUrl(`${PDOK_3D}/digitaalterreinmodel/quantized-mesh`, {
    requestVertexNormals: true,
    credit: PDOK_CREDIT,
  })
}

/** BGT ground surfaces (roads, water, green, etc.) as 3D Tiles. */
export function createTerrainSurfaces(): Promise<Cesium3DTileset> {
  return Cesium3DTileset.fromUrl(`${PDOK_3D}/terreinen/3dtiles/tileset.json`, lowEndTilesetOptions())
}

/** All buildings in the Netherlands (LoD 1.3-ish blocks) as 3D Tiles. */
export function createBuildings(): Promise<Cesium3DTileset> {
  return Cesium3DTileset.fromUrl(`${PDOK_3D}/gebouwen/3dtiles/tileset.json`, lowEndTilesetOptions())
}

/** Settings that keep memory and GPU load low on slow machines. */
export function lowEndTilesetOptions(): ConstructorParameters<typeof Cesium3DTileset>[0] {
  return {
    maximumScreenSpaceError: 16,
    cacheBytes: 256 * 1024 * 1024,
    maximumCacheOverflowBytes: 128 * 1024 * 1024,
    skipLevelOfDetail: true,
    dynamicScreenSpaceError: true,
    foveatedScreenSpaceError: true,
  }
}

function pdokWmts(url: string, maximumLevel: number): UrlTemplateImageryProvider {
  return new UrlTemplateImageryProvider({
    url,
    tilingScheme: new WebMercatorTilingScheme(),
    maximumLevel,
    credit: PDOK_CREDIT,
  })
}

/** Recent aerial photo (PDOK Luchtfoto RGB). */
export function createAerialLayer(): ImageryLayer {
  return new ImageryLayer(
    pdokWmts(
      'https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg',
      19,
    ),
  )
}

/** BRT background map, used under the terrain surfaces as a fallback ground. */
export function createBackgroundMapLayer(): ImageryLayer {
  return new ImageryLayer(
    pdokWmts(
      'https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/grijs/EPSG:3857/{z}/{x}/{y}.png',
      19,
    ),
  )
}
