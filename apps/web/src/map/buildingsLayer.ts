import {
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cesium3DTileset,
  Cesium3DTileStyle,
  ClippingPolygon,
  ClippingPolygonCollection,
  Color,
  ConstantPositionProperty,
  ConstantProperty,
  CustomDataSource,
  DistanceDisplayCondition,
  Entity,
  HeadingPitchRange,
  HorizontalOrigin,
  IntersectionTests,
  LabelStyle,
  Math as CesiumMath,
  Matrix4,
  NearFarScalar,
  SceneTransforms,
  VerticalOrigin,
  Viewer,
} from 'cesium'
import type { BuildingSummary, Offset } from '../api'
import { rdToWgs84 } from '../geo/rd'
import type { Placement } from '../geo/transforms'
import { convexHull, filePlacement, growConvex, localToRd, placementMatrix } from '../geo/transforms'
import { tilesetOptions } from './pdokLayers'

interface Entry {
  buildingId: string
  modelId: string
  url: string
  matrix: Matrix4
  translucent: boolean
  /** Key of the style now on the tileset, to only swap styles when something changed. */
  styleKey?: string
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

/** Beyond this camera distance (m) a building shows as a pin instead of a model. */
export const PIN_DISTANCE = 1500
/** Models are not drawn at all beyond this distance (m): too small to see, costly in numbers. */
const MODEL_FAR = 4000
/** Screen-space error for inspected buildings: low enough that the full model always loads. */
const INSPECT_SSE = 2

const ACCENT = '#1f6feb'
const HOVER_TINT = '#a9c8ff'

/** Tile style for one tileset: see-through, hover tint and/or one highlighted element. */
function styleFor(translucent: boolean, hovered: boolean, elementId: string | undefined): [string, Cesium3DTileStyle | undefined] {
  const base = translucent ? 'color("white", 0.55)' : hovered ? `color("${HOVER_TINT}")` : undefined
  if (!elementId) return [base ?? '', base ? new Cesium3DTileStyle({ color: base }) : undefined]
  // GlobalIds only hold [0-9A-Za-z_$], so they are safe inside a quoted expression.
  const id = elementId.replace(/[^0-9A-Za-z_$]/g, '')
  const conditions: [string, string][] = [
    [`\${globalId} === '${id}'`, `color("${ACCENT}")`],
    ['true', base ?? 'color("white")'],
  ]
  return [`${base}|${id}`, new Cesium3DTileStyle({ color: { conditions } })]
}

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
  /** The outlines now cut out, to only rebuild them (costly) when they changed. */
  private clipKey = ''
  private readonly pins = new CustomDataSource('building-pins')
  private hovered?: string
  private inspected?: string
  private element?: { modelId: string; globalId: string }
  private hiddenFiles = new Set<string>()

  constructor(viewer: Viewer, pdok: { buildings: Cesium3DTileset }) {
    this.viewer = viewer
    pdok.buildings.clippingPolygons = this.clips
    // Pins for far-away buildings; overlapping pins merge into one with a count.
    this.pins.clustering.enabled = true
    this.pins.clustering.pixelRange = 30
    this.pins.clustering.minimumClusterSize = 2
    this.pins.clustering.clusterEvent.addEventListener((ids: Entity[], cluster) => {
      // A label with a coloured background reads as a badge with the count.
      cluster.billboard.show = false
      cluster.point.show = false
      cluster.label.show = true
      cluster.label.text = ` ${ids.length} `
      cluster.label.font = 'bold 14px system-ui, sans-serif'
      cluster.label.fillColor = Color.WHITE
      cluster.label.style = LabelStyle.FILL
      cluster.label.showBackground = true
      cluster.label.backgroundColor = Color.fromCssColorString(ACCENT)
      cluster.label.backgroundPadding = new Cartesian2(8, 5)
      cluster.label.horizontalOrigin = HorizontalOrigin.CENTER
      cluster.label.verticalOrigin = VerticalOrigin.CENTER
      cluster.label.pixelOffset = new Cartesian2(0, 0)
      cluster.label.disableDepthTestDistance = Number.POSITIVE_INFINITY
    })
    viewer.dataSources.add(this.pins)
    // Skip drawing far-away models; decided each frame, before the tilesets update.
    viewer.scene.preUpdate.addEventListener(() => this.cullByDistance())
  }

  /** Tint a building (e.g. while its row in the list is hovered). */
  setHovered(buildingId: string | undefined): void {
    if (buildingId === this.hovered) return
    this.hovered = buildingId
    for (const e of this.entries.values()) this.applyStyle(e)
    this.updatePins()
    this.viewer.scene.requestRender()
  }

  /** Inspect mode: always load the full model of this building and never hide it. */
  setInspected(buildingId: string | undefined): void {
    this.inspected = buildingId
    this.element = undefined
    this.hiddenFiles.clear()
    for (const e of this.entries.values()) {
      if (e.tileset) e.tileset.maximumScreenSpaceError = this.mse(e)
    }
    this.update()
  }

  /** Highlight one element (by GlobalId) in the accent colour, or clear the highlight. */
  setHighlightedElement(element: { modelId: string; globalId: string } | undefined): void {
    this.element = element
    this.update()
  }

  setFileVisible(modelId: string, visible: boolean): void {
    if (visible) this.hiddenFiles.delete(modelId)
    else this.hiddenFiles.add(modelId)
    this.viewer.scene.requestRender()
  }

  isFileVisible(modelId: string): boolean {
    return !this.hiddenFiles.has(modelId)
  }

  private mse(e: Entry): number {
    return e.buildingId === this.inspected ? INSPECT_SSE : tilesetOptions().maximumScreenSpaceError ?? 16
  }

  private cullByDistance(): void {
    const camera = this.viewer.camera.positionWC
    for (const e of this.entries.values()) {
      const ts = e.tileset
      if (!ts) continue
      if (this.hiddenFiles.has(e.modelId)) {
        ts.show = false
        continue
      }
      const near = e.buildingId === this.inspected || e.buildingId === this.preview?.buildingId
      const sphere = ts.boundingSphere
      ts.show = near || Cartesian3.distance(camera, sphere.center) - sphere.radius < MODEL_FAR
    }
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
      entry.translucent = want.translucent
      this.applyStyle(entry)
    }
    this.updatePins()
    this.scheduleClipping()
    this.viewer.scene.requestRender()
  }

  private add(want: Omit<Entry, 'tileset'>): void {
    const entry: Entry = { ...want }
    this.entries.set(want.modelId, entry)
    Cesium3DTileset.fromUrl(want.url, {
      ...tilesetOptions(),
    })
      .then((tileset) => {
        if (entry.removed) return tileset.destroy()
        tileset.modelMatrix = entry.matrix
        tileset.maximumScreenSpaceError = this.mse(entry)
        entry.tileset = tileset
        this.applyStyle(entry)
        this.byTileset.set(tileset, entry)
        this.viewer.scene.primitives.add(tileset)
        this.viewer.scene.requestRender()
      })
      .catch((e) => console.error(`Could not load ${want.url}`, e))
  }

  private applyStyle(entry: Entry): void {
    if (!entry.tileset) return
    const element = this.element?.modelId === entry.modelId ? this.element.globalId : undefined
    const hovered = this.hovered === entry.buildingId && this.inspected !== entry.buildingId
    const [key, style] = styleFor(entry.translucent, hovered, element)
    if (key === entry.styleKey) return
    entry.styleKey = key
    entry.tileset.style = style
  }

  /** One pin per placed building, shown only when the camera is far away. */
  private updatePins(): void {
    const wanted = new Set<string>()
    for (const b of this.buildings) {
      const placed = this.placed(b.id)
      if (!placed) continue
      const id = `pin:${b.id}`
      wanted.add(id)
      const [lon, lat] = rdToWgs84(placed.placement.rdX, placed.placement.rdY)
      const position = Cartesian3.fromDegrees(lon, lat, placed.placement.napZ + placed.geoidOffset + 15)
      const hovered = this.hovered === b.id
      const existing = this.pins.entities.getById(id)
      const color = Color.fromCssColorString(hovered ? '#0b4fbf' : ACCENT)
      if (existing) {
        existing.position = new ConstantPositionProperty(position)
        existing.label!.text = new ConstantProperty(b.name)
        existing.point!.color = new ConstantProperty(color)
        continue
      }
      const far = new DistanceDisplayCondition(PIN_DISTANCE, Number.POSITIVE_INFINITY)
      this.pins.entities.add({
        id,
        position,
        properties: { buildingId: b.id },
        point: {
          pixelSize: 12,
          color,
          outlineColor: Color.WHITE,
          outlineWidth: 2,
          distanceDisplayCondition: far,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
        label: {
          text: b.name,
          font: '600 13px system-ui, sans-serif',
          fillColor: Color.fromCssColorString('#1c2128'),
          outlineColor: Color.WHITE,
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.BOTTOM,
          pixelOffset: new Cartesian2(0, -10),
          distanceDisplayCondition: new DistanceDisplayCondition(PIN_DISTANCE, 30_000),
          translucencyByDistance: new NearFarScalar(20_000, 1, 30_000, 0),
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      })
    }
    for (const e of [...this.pins.entities.values]) {
      if (!wanted.has(e.id)) this.pins.entities.remove(e)
    }
  }

  /**
   * Cheap check (no drawing) whether a screen position could be on one of our models or
   * pins. Exact picking redraws part of the scene, which is slow on weak graphics chips.
   */
  isNear(position: Cartesian2): boolean {
    const { scene, camera } = this.viewer
    const ray = camera.getPickRay(position)
    if (!ray) return false
    for (const { tileset } of this.entries.values()) {
      if (tileset?.show && IntersectionTests.raySphere(ray, tileset.boundingSphere)) return true
    }
    const now = this.viewer.clock.currentTime
    for (const pin of this.pins.entities.values) {
      const world = pin.position?.getValue(now)
      const at = world && SceneTransforms.worldToWindowCoordinates(scene, world)
      // The name is centred above the pin and can be wide.
      if (at && Math.abs(at.x - position.x) < 160 && Math.abs(at.y - position.y) < 45) return true
    }
    return false
  }

  /** Building ids behind a picked pin: one, or several for a group of pins. */
  pinBuildings(picked: unknown): string[] {
    const id = (picked as { id?: unknown } | undefined)?.id
    const entities = Array.isArray(id) ? id : [id]
    return entities
      .filter((e): e is Entity => e instanceof Entity && e.id.startsWith('pin:'))
      .map((e) => e.id.slice(4))
  }

  /** Fly to where a group of buildings is, close enough for their pins to separate. */
  flyToGroup(buildingIds: string[]): void {
    const centres = buildingIds
      .map((id) => this.placed(id)?.placement)
      .filter((p): p is Placement => !!p)
      .map((p) => Cartesian3.fromDegrees(...rdToWgs84(p.rdX, p.rdY)))
    if (!centres.length) return
    const sphere = BoundingSphere.fromPoints(centres)
    this.viewer.camera.flyToBoundingSphere(sphere, {
      offset: new HeadingPitchRange(0, CesiumMath.toRadians(-50), Math.max(sphere.radius * 4, PIN_DISTANCE * 0.8)),
      duration: 1.8,
    })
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
    const outlines = this.buildings
      .filter((b) => !(this.preview?.buildingId === b.id && this.preview.showExisting))
      .map((b) => this.outlineRd(b.id, undefined, CLIP_MARGIN))
      .filter((outline) => outline.length >= 3)
    const key = JSON.stringify(outlines)
    if (key === this.clipKey) return
    this.clipKey = key
    this.clips.removeAll()
    for (const outline of outlines) {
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

  /**
   * Oblique view of a whole building; `close` comes in nearer, for inspecting.
   * Returns false if it isn't on the map (yet).
   */
  flyTo(buildingId: string, close = false): boolean {
    const sphere = this.boundingSphere(buildingId)
    if (!sphere) return false
    const range = close ? Math.max(sphere.radius * 2.2, 35) : Math.max(sphere.radius * 3.5, 60)
    this.viewer.camera.flyToBoundingSphere(sphere, {
      offset: new HeadingPitchRange(CesiumMath.toRadians(20), CesiumMath.toRadians(close ? -25 : -30), range),
      duration: close ? 1.2 : 1.8,
    })
    return true
  }
}
