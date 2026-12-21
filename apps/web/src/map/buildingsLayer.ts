import {
  BoundingSphere,
  Cartesian3,
  Cesium3DTileset,
  Cesium3DTileStyle,
  ClippingPolygon,
  ClippingPolygonCollection,
  HeadingPitchRange,
  Math as CesiumMath,
  Matrix4,
  Viewer,
} from 'cesium'
import type { BuildingSummary, Offset } from '../api'
import { rdToWgs84 } from '../geo/rd'
import type { Placement } from '../geo/transforms'
import { convexHull, filePlacement, growConvex, localToRd, placementMatrix } from '../geo/transforms'
import { lowEndTilesetOptions } from './pdokLayers'

interface Entry {
  buildingId: string
  modelId: string
  url: string
  matrix: Matrix4
  translucent: boolean
  tileset?: Cesium3DTileset
  removed?: boolean
}

/** Unsaved placement of one building, shown live while the placement tool is open. */
export interface PlacementPreview {
  buildingId: string
  placement: Placement
  geoidOffset: number
  /** Per-file offsets by model id; files not listed keep their saved offset. */
  offsets: Record<string, Offset>
  /** Files drawn see-through (the ones being moved). */
  translucent: string[]
  /** Leave the PDOK building under this one visible (handy for lining up). */
  showExisting: boolean
}

interface Placed {
  placement: Placement
  geoidOffset: number
  /** Per file: where it goes and its outline. */
  files: { modelId: string; url: string | null; placement: Placement; footprint: [number, number][] | null }[]
}

/** Margin (m) around a model's outline when cutting away the PDOK building under it. */
const CLIP_MARGIN = 1

const TRANSLUCENT = new Cesium3DTileStyle({ color: 'color("white", 0.55)' })

/**
 * Keeps the IFC tilesets on the map in step with the building list: loads new ones,
 * moves ones whose placement changed and removes deleted ones. Also cuts the PDOK
 * buildings away under our models.
 */
export class BuildingsLayer {
  private entries = new Map<string, Entry>() // by model id
  private byTileset = new Map<Cesium3DTileset, Entry>()
  private buildings: BuildingSummary[] = []
  private preview?: PlacementPreview
  private readonly viewer: Viewer
  /**
   * Cuts the PDOK buildings away under our models. The ground is left alone: a hole in
   * it follows the convex outline, not the walls, so it would show gaps around the model.
   */
  private readonly clips = new ClippingPolygonCollection()
  private clipScheduled = false

  constructor(viewer: Viewer, pdok: { buildings: Cesium3DTileset }) {
    this.viewer = viewer
    pdok.buildings.clippingPolygons = this.clips
  }

  sync(buildings: BuildingSummary[]): void {
    this.buildings = buildings
    this.update()
  }

  /** Show a building at an unsaved placement, or pass undefined to go back to the saved ones. */
  setPreview(preview: PlacementPreview | undefined): void {
    this.preview = preview
    this.update()
  }

  /** Saved placement of a building, with the preview applied when there is one. */
  placed(buildingId: string): Placed | undefined {
    const b = this.buildings.find((x) => x.id === buildingId)
    if (!b) return undefined
    const pv = this.preview?.buildingId === buildingId ? this.preview : undefined
    const placement = pv?.placement ?? b.placement
    if (!placement) return undefined
    const geoidOffset = pv?.geoidOffset ?? b.placement!.geoidOffset
    return {
      placement,
      geoidOffset,
      files: b.layers.map((l) => ({
        modelId: l.id,
        url: l.tilesetUrl,
        placement: filePlacement(placement, pv?.offsets[l.id] ?? l.offset),
        footprint: l.footprint,
      })),
    }
  }

  /** Outline (RD, convex, counter-clockwise) of a building or some of its files. */
  outlineRd(buildingId: string, modelIds?: string[], margin = 0): [number, number][] {
    const placed = this.placed(buildingId)
    if (!placed) return []
    const pts: [number, number][] = []
    for (const f of placed.files) {
      if (!f.footprint || (modelIds && !modelIds.includes(f.modelId))) continue
      for (const [x, y] of f.footprint) pts.push(localToRd(f.placement, x, y))
    }
    const hull = convexHull(pts)
    return margin ? growConvex(hull, margin) : hull
  }

  private update(): void {
    const wanted = new Map<string, Omit<Entry, 'tileset'>>()
    for (const b of this.buildings) {
      const placed = this.placed(b.id)
      if (!placed) continue
      const translucent = this.preview?.buildingId === b.id ? this.preview.translucent : []
      for (const f of placed.files) {
        if (!f.url) continue
        const matrix = placementMatrix(f.placement, placed.geoidOffset)
        wanted.set(f.modelId, {
          buildingId: b.id,
          modelId: f.modelId,
          url: f.url,
          matrix,
          translucent: translucent.includes(f.modelId),
        })
      }
    }
    for (const [id, entry] of this.entries) {
      if (!wanted.has(id) || wanted.get(id)!.url !== entry.url) this.remove(id)
    }
    for (const [id, want] of wanted) {
      const entry = this.entries.get(id)
      if (!entry) {
        this.add(want)
        continue
      }
      if (!Matrix4.equals(entry.matrix, want.matrix)) {
        entry.matrix = want.matrix
        if (entry.tileset) entry.tileset.modelMatrix = want.matrix
      }
      if (entry.translucent !== want.translucent) {
        entry.translucent = want.translucent
        if (entry.tileset) entry.tileset.style = want.translucent ? TRANSLUCENT : undefined
      }
    }
    this.scheduleClipping()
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
        if (entry.translucent) tileset.style = TRANSLUCENT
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

  /** Rebuild the clipping polygons at most once per frame (they follow a dragged model). */
  private scheduleClipping(): void {
    if (this.clipScheduled) return
    this.clipScheduled = true
    requestAnimationFrame(() => {
      this.clipScheduled = false
      this.updateClipping()
    })
  }

  private updateClipping(): void {
    this.clips.removeAll()
    for (const b of this.buildings) {
      if (this.preview?.buildingId === b.id && this.preview.showExisting) continue
      const outline = this.outlineRd(b.id, undefined, CLIP_MARGIN)
      if (outline.length < 3) continue
      const positions = outline.map(([x, y]) => Cartesian3.fromDegrees(...rdToWgs84(x, y)))
      this.clips.add(new ClippingPolygon({ positions }))
    }
    this.viewer.scene.requestRender()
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
