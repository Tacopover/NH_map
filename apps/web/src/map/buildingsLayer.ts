import { BoundingSphere, Cesium3DTileset, HeadingPitchRange, Math as CesiumMath, Matrix4, Viewer } from 'cesium'
import type { BuildingPlacement, BuildingSummary, Offset } from '../api'
import type { Placement } from '../geo/transforms'
import { placementMatrix } from '../geo/transforms'
import { lowEndTilesetOptions } from './pdokLayers'

interface Entry {
  buildingId: string
  modelId: string
  url: string
  matrix: Matrix4
  tileset?: Cesium3DTileset
  removed?: boolean
}

/** Where one file of a building goes: the building placement plus the file's own nudge. */
export function modelPlacement(p: Pick<BuildingPlacement, 'rdX' | 'rdY' | 'napZ' | 'rotationDeg'>, offset: Offset): Placement {
  return {
    rdX: p.rdX + offset.x,
    rdY: p.rdY + offset.y,
    napZ: p.napZ + offset.z,
    rotationDeg: p.rotationDeg + offset.rotationDeg,
  }
}

/**
 * Keeps the IFC tilesets on the map in step with the building list: loads new ones,
 * moves ones whose placement changed and removes deleted ones.
 */
export class BuildingsLayer {
  private entries = new Map<string, Entry>() // by model id
  private byTileset = new Map<Cesium3DTileset, Entry>()
  private readonly viewer: Viewer

  constructor(viewer: Viewer) {
    this.viewer = viewer
  }

  sync(buildings: BuildingSummary[]): void {
    const wanted = new Map<string, Omit<Entry, 'tileset'>>()
    for (const b of buildings) {
      if (!b.placement) continue
      for (const layer of b.layers) {
        if (!layer.tilesetUrl) continue
        const matrix = placementMatrix(modelPlacement(b.placement, layer.offset), b.placement.geoidOffset)
        wanted.set(layer.id, { buildingId: b.id, modelId: layer.id, url: layer.tilesetUrl, matrix })
      }
    }
    for (const [id, entry] of this.entries) {
      if (!wanted.has(id) || wanted.get(id)!.url !== entry.url) this.remove(id)
    }
    for (const [id, want] of wanted) {
      const entry = this.entries.get(id)
      if (!entry) {
        this.add(want)
      } else if (!Matrix4.equals(entry.matrix, want.matrix)) {
        entry.matrix = want.matrix
        if (entry.tileset) entry.tileset.modelMatrix = want.matrix
      }
    }
    this.viewer.scene.requestRender()
  }

  private add(want: Omit<Entry, 'tileset'>): void {
    const entry: Entry = { ...want }
    this.entries.set(want.modelId, entry)
    Cesium3DTileset.fromUrl(want.url, {
      ...lowEndTilesetOptions(),
      // Our models are small: don't skip levels, so the shell always shows first.
      skipLevelOfDetail: false,
    })
      .then((tileset) => {
        if (entry.removed) return tileset.destroy()
        tileset.modelMatrix = entry.matrix
        entry.tileset = tileset
        this.byTileset.set(tileset, entry)
        this.viewer.scene.primitives.add(tileset)
        this.viewer.scene.requestRender()
      })
      .catch((e) => console.error(`Could not load ${want.url}`, e))
  }

  private remove(modelId: string): void {
    const entry = this.entries.get(modelId)
    if (!entry) return
    entry.removed = true
    if (entry.tileset) {
      this.byTileset.delete(entry.tileset)
      this.viewer.scene.primitives.remove(entry.tileset) // also destroys it
    }
    this.entries.delete(modelId)
  }

  /** Which building/file a tileset (e.g. from a pick) belongs to. */
  lookup(tileset: Cesium3DTileset): { buildingId: string; modelId: string } | undefined {
    const e = this.byTileset.get(tileset)
    return e && { buildingId: e.buildingId, modelId: e.modelId }
  }

  boundingSphere(buildingId: string): BoundingSphere | undefined {
    const spheres = [...this.entries.values()]
      .filter((e) => e.buildingId === buildingId && e.tileset)
      .map((e) => e.tileset!.boundingSphere)
    return spheres.length ? BoundingSphere.fromBoundingSpheres(spheres) : undefined
  }

  /** Oblique view of a whole building. Returns false if it isn't on the map (yet). */
  flyTo(buildingId: string): boolean {
    const sphere = this.boundingSphere(buildingId)
    if (!sphere) return false
    this.viewer.camera.flyToBoundingSphere(sphere, {
      offset: new HeadingPitchRange(CesiumMath.toRadians(20), CesiumMath.toRadians(-30), Math.max(sphere.radius * 3.5, 60)),
      duration: 1.8,
    })
    return true
  }
}
