import {
  Cartesian3,
  Cesium3DTileset,
  CesiumTerrainProvider,
  CustomShader,
  DirectionalLight,
  ImageryLayer,
  LightingModel,
  Rectangle,
  UrlTemplateImageryProvider,
  WebMercatorTilingScheme,
  Credit,
  UniformType,
} from 'cesium'

// PDOK / Kadaster open data (CC BY 4.0, no key needed).
const PDOK_3D = 'https://api.pdok.nl/kadaster/3d-basisvoorziening/ogc/v1/collections'

export const PDOK_CREDIT = new Credit(
  'Kaartdata: <a href="https://www.pdok.nl" target="_blank">PDOK</a> / Kadaster (CC BY 4.0)',
  true,
)

/** The Netherlands: no map images are requested outside it. */
const NL = Rectangle.fromDegrees(3.2, 50.7, 7.4, 53.7)

/** Fixed daylight from the south-west, so buildings don't turn dark in the evening. */
export function createDaylight(): DirectionalLight {
  const up = Cartesian3.normalize(Cartesian3.fromDegrees(4.85, 52.6), new Cartesian3())
  const east = Cartesian3.normalize(Cartesian3.cross(Cartesian3.UNIT_Z, up, new Cartesian3()), new Cartesian3())
  const north = Cartesian3.cross(up, east, new Cartesian3())
  // Pointing from the light to the ground: down, and towards the north-east.
  const direction = new Cartesian3()
  for (const [v, amount] of [[up, -1], [north, 0.6], [east, 0.45]] as const) {
    Cartesian3.add(direction, Cartesian3.multiplyByScalar(v, amount, new Cartesian3()), direction)
  }
  return new DirectionalLight({ direction: Cartesian3.normalize(direction, direction), intensity: 2 })
}

/** Plain two-tone shading for the PDOK buildings: far less work per pixel than full lighting. */
function simpleShading(): CustomShader {
  return new CustomShader({
    lightingModel: LightingModel.UNLIT,
    uniforms: { u_toLight: { type: UniformType.VEC3, value: Cartesian3.negate(createDaylight().direction, new Cartesian3()) } },
    fragmentShaderText: `
      void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
        vec3 normal = czm_inverseViewRotation * fsInput.attributes.normalEC;
        float light = max(dot(normal, u_toLight), 0.0);
        material.diffuse = vec3(0.88, 0.87, 0.85) * (0.62 + 0.42 * light);
      }`,
  })
}

/** AHN-based digital terrain model, quantized mesh. Heights are ellipsoidal (WGS84). */
export function createTerrain(): Promise<CesiumTerrainProvider> {
  // No vertex normals: they are only used for sun shading of the ground, and make tiles bigger.
  return CesiumTerrainProvider.fromUrl(`${PDOK_3D}/digitaalterreinmodel/quantized-mesh`, {
    credit: PDOK_CREDIT,
  })
}

/**
 * All buildings in the Netherlands (LoD 1.3-ish blocks) as 3D Tiles.
 *
 * PDOK only has these at full detail (about 300 m tiles of ~12,000 triangles, no simplified
 * versions for far away), so they are only loaded near the camera; see `createViewer`.
 */
export async function createBuildings(): Promise<Cesium3DTileset> {
  const buildings = await Cesium3DTileset.fromUrl(`${PDOK_3D}/gebouwen/3dtiles/tileset.json`, {
    ...tilesetOptions(),
    // Load tiles while the camera moves too, unless it moves so fast they'd be gone again.
    cullRequestsWhileMovingMultiplier: 10,
  })
  buildings.customShader = simpleShading()
  return buildings
}

/** Settings shared by all 3D tilesets: a bounded cache, and no level skipping (it draws extra passes). */
export function tilesetOptions(): NonNullable<ConstructorParameters<typeof Cesium3DTileset>[0]> {
  return {
    maximumScreenSpaceError: 16,
    cacheBytes: 256 * 1024 * 1024,
    maximumCacheOverflowBytes: 128 * 1024 * 1024,
    skipLevelOfDetail: false,
    dynamicScreenSpaceError: false,
  }
}

function pdokWmts(url: string, maximumLevel: number): UrlTemplateImageryProvider {
  return new UrlTemplateImageryProvider({
    url,
    tilingScheme: new WebMercatorTilingScheme(),
    rectangle: NL,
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

/** BRT background map: roads, water, green and names as light images, like an online street map. */
export function createBackgroundMapLayer(): ImageryLayer {
  return new ImageryLayer(
    pdokWmts(
      'https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/standaard/EPSG:3857/{z}/{x}/{y}.png',
      19,
    ),
  )
}
