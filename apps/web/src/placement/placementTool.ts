import {
  Cartesian2,
  Cartesian3,
  Cartographic,
  Cesium3DTileFeature,
  Color,
  ColorMaterialProperty,
  ConstantPositionProperty,
  ConstantProperty,
  Entity,
  IntersectionTests,
  KeyboardEventModifier,
  Plane,
  PolylineDashMaterialProperty,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  Viewer,
  sampleTerrainMostDetailed,
} from 'cesium'
import type { Offset } from '../api'
import { rdToWgs84, wgs84ToRd } from '../geo/rd'
import type { Placement } from '../geo/transforms'
import { bearingDeg, filePlacement, localToRd, normalizeDeg, offsetFor } from '../geo/transforms'
import type { BuildingsLayer } from '../map/buildingsLayer'

/** What is being moved: the whole building or one of its files. */
export type PlacementTarget = { kind: 'building' } | { kind: 'file'; modelId: string }

export interface PlacementToolState {
  target: PlacementTarget
  /** Placement of the target: the building, or the chosen file. */
  value: Placement
  building: Placement
  offsets: Record<string, Offset>
  geoidOffset: number
  picking: boolean
  dragging: 'move' | 'rotate' | null
  showExisting: boolean
}

export interface PlacementToolOptions {
  viewer: Viewer
  layer: BuildingsLayer
  buildingId: string
  building: Placement
  geoidOffset: number
  /** Saved offsets of the building's files, by model id. */
  offsets: Record<string, Offset>
  onChange: (state: PlacementToolState) => void
  /** Called after a point was picked on the map. */
  onPicked?: () => void
}

const ACCENT = Color.fromCssColorString('#1f6feb')
const NUDGE = { small: 0.1, large: 1 } // metres
const TURN = { small: 1, large: 15 } // degrees
const ROTATE_SNAP = 5 // degrees, with Shift while dragging the ring

/**
 * Moves and turns a building (or one file of it) on the map. Shows a move grip at the
 * placement origin and a rotation ring around the model; the model itself can be dragged
 * too. Changes go live to the map through a BuildingsLayer preview; nothing is saved here.
 */
export class PlacementTool {
  private readonly o: PlacementToolOptions
  private state: PlacementToolState
  private readonly handler: ScreenSpaceEventHandler
  private readonly entities: { grip: Entity; handle: Entity; ring: Entity; axis: Entity }
  private drag?: { kind: 'move' | 'rotate'; plane: Plane; startValue: Placement; startRd: [number, number]; startBearing: number }
  private hoverScheduled = false
  private lastHover?: Cartesian2
  private readonly onKey = (e: KeyboardEvent) => this.handleKey(e)

  constructor(options: PlacementToolOptions) {
    this.o = options
    this.state = {
      target: { kind: 'building' },
      value: options.building,
      building: options.building,
      offsets: { ...options.offsets },
      geoidOffset: options.geoidOffset,
      picking: false,
      dragging: null,
      showExisting: true,
    }
    const { viewer } = options
    const point = (color: Color, outline: Color, size: number) => ({
      pixelSize: size,
      color,
      outlineColor: outline,
      outlineWidth: 3,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    })
    this.entities = {
      ring: viewer.entities.add({
        polyline: {
          positions: [],
          width: 3,
          material: new ColorMaterialProperty(ACCENT.withAlpha(0.9)),
          // Still visible (dashed) where the ring is hidden behind the model or the ground.
          depthFailMaterial: new PolylineDashMaterialProperty({ color: ACCENT.withAlpha(0.6) }),
        },
      }),
      axis: viewer.entities.add({
        polyline: {
          positions: [],
          width: 2,
          material: new ColorMaterialProperty(Color.WHITE.withAlpha(0.9)),
          depthFailMaterial: new PolylineDashMaterialProperty({ color: Color.WHITE.withAlpha(0.7) }),
        },
      }),
      grip: viewer.entities.add({ position: Cartesian3.ZERO, point: point(ACCENT, Color.WHITE, 16) }),
      handle: viewer.entities.add({ position: Cartesian3.ZERO, point: point(Color.WHITE, ACCENT, 14) }),
    }

    this.handler = new ScreenSpaceEventHandler(viewer.scene.canvas)
    this.handler.setInputAction((e: { position: Cartesian2 }) => this.onDown(e.position), ScreenSpaceEventType.LEFT_DOWN)
    this.handler.setInputAction((e: { endPosition: Cartesian2 }) => this.onMove(e.endPosition), ScreenSpaceEventType.MOUSE_MOVE)
    this.handler.setInputAction(() => this.onUp(), ScreenSpaceEventType.LEFT_UP)
    this.handler.setInputAction((e: { position: Cartesian2 }) => this.onClick(e.position), ScreenSpaceEventType.LEFT_CLICK)
    // Cesium only reports mouse events with Shift held to handlers registered for Shift;
    // Shift snaps the rotation.
    const SHIFT = KeyboardEventModifier.SHIFT
    this.handler.setInputAction((e: { position: Cartesian2 }) => this.onDown(e.position), ScreenSpaceEventType.LEFT_DOWN, SHIFT)
    this.handler.setInputAction((e: { endPosition: Cartesian2 }) => this.onMove(e.endPosition), ScreenSpaceEventType.MOUSE_MOVE, SHIFT)
    this.handler.setInputAction(() => this.onUp(), ScreenSpaceEventType.LEFT_UP, SHIFT)
    window.addEventListener('keydown', this.onKey)
    window.addEventListener('keyup', this.onKey)
    this.apply()
  }

  get current(): PlacementToolState {
    return this.state
  }

  setTarget(target: PlacementTarget): void {
    this.state = { ...this.state, target, value: this.valueFor(target) }
    this.apply()
  }

  /** Move the target to a new placement (typed values, reset, nudges). */
  setValue(value: Placement): void {
    const { target } = this.state
    if (target.kind === 'building') {
      this.state = { ...this.state, building: value, value }
    } else {
      const offsets = { ...this.state.offsets, [target.modelId]: offsetFor(this.state.building, value) }
      this.state = { ...this.state, offsets, value }
    }
    this.apply()
  }

  setGeoidOffset(geoidOffset: number): void {
    if (Math.abs(geoidOffset - this.state.geoidOffset) < 1e-4) return
    this.state = { ...this.state, geoidOffset }
    this.apply()
  }

  setShowExisting(showExisting: boolean): void {
    this.state = { ...this.state, showExisting }
    this.apply()
  }

  /** While on, the next click on the map puts the target's origin there. */
  setPicking(picking: boolean): void {
    this.state = { ...this.state, picking }
    this.o.viewer.scene.canvas.style.cursor = picking ? 'crosshair' : ''
    this.emit()
  }

  /** NAP height of the ground under the target's origin, from the PDOK terrain. */
  async groundNap(): Promise<number | undefined> {
    const { value, geoidOffset } = this.state
    const [lon, lat] = rdToWgs84(value.rdX, value.rdY)
    try {
      const [c] = await sampleTerrainMostDetailed(this.o.viewer.terrainProvider, [Cartographic.fromDegrees(lon, lat)])
      return Number.isFinite(c.height) ? c.height - geoidOffset : undefined
    } catch {
      return undefined
    }
  }

  destroy(): void {
    const { viewer, layer } = this.o
    this.handler.destroy()
    window.removeEventListener('keydown', this.onKey)
    window.removeEventListener('keyup', this.onKey)
    Object.values(this.entities).forEach((e) => viewer.entities.remove(e))
    viewer.scene.screenSpaceCameraController.enableInputs = true
    viewer.scene.canvas.style.cursor = ''
    layer.setPreview(undefined)
  }

  // ---- internals ----

  private valueFor(target: PlacementTarget): Placement {
    if (target.kind === 'building') return this.state.building
    return filePlacement(this.state.building, this.state.offsets[target.modelId] ?? { x: 0, y: 0, z: 0, rotationDeg: 0 })
  }

  private targetModelIds(): string[] {
    const { target, offsets } = this.state
    return target.kind === 'file' ? [target.modelId] : Object.keys(offsets)
  }

  /** Push the state to the map (preview + handles) and to the listener. */
  private apply(): void {
    const { layer, buildingId } = this.o
    layer.setPreview({
      buildingId,
      placement: this.state.building,
      geoidOffset: this.state.geoidOffset,
      offsets: this.state.offsets,
      translucent: this.targetModelIds(),
      showExisting: this.state.showExisting,
    })
    this.updateHandles()
    this.emit()
  }

  private emit(): void {
    this.o.onChange(this.state)
    this.o.viewer.scene.requestRender()
  }

  private ringRadius(): number {
    const { value } = this.state
    const outline = this.o.layer.outlineRd(this.o.buildingId, this.targetModelIds())
    let r = 0
    for (const [x, y] of outline) r = Math.max(r, Math.hypot(x - value.rdX, y - value.rdY))
    return Math.max(6, r * 1.1 + 2)
  }

  private toWorld(x: number, y: number, h: number): Cartesian3 {
    const [lon, lat] = rdToWgs84(x, y)
    return Cartesian3.fromDegrees(lon, lat, h)
  }

  private updateHandles(): void {
    const { value, geoidOffset } = this.state
    const h = value.napZ + geoidOffset + 0.05
    const r = this.ringRadius()
    const ring: Cartesian3[] = []
    for (let i = 0; i <= 72; i++) {
      const [x, y] = localToRd({ ...value, rotationDeg: i * 5 }, 0, r)
      ring.push(this.toWorld(x, y, h))
    }
    const [hx, hy] = localToRd(value, 0, r)
    const centre = this.toWorld(value.rdX, value.rdY, h)
    const handle = this.toWorld(hx, hy, h)
    const { grip, handle: handleEntity, ring: ringEntity, axis } = this.entities
    grip.position = new ConstantPositionProperty(centre)
    handleEntity.position = new ConstantPositionProperty(handle)
    ringEntity.polyline!.positions = new ConstantProperty(ring)
    axis.polyline!.positions = new ConstantProperty([centre, handle])
  }

  /** Point under the cursor on the horizontal plane through the target's origin. */
  private planeRd(plane: Plane, pos: Cartesian2): [number, number] | undefined {
    const ray = this.o.viewer.camera.getPickRay(pos)
    const hit = ray && IntersectionTests.rayPlane(ray, plane)
    if (!hit) return undefined
    const c = Cartographic.fromCartesian(hit)
    const rd = wgs84ToRd((c.longitude * 180) / Math.PI, (c.latitude * 180) / Math.PI)
    return [rd.x, rd.y]
  }

  private originPlane(): Plane {
    const { value, geoidOffset } = this.state
    const origin = this.toWorld(value.rdX, value.rdY, value.napZ + geoidOffset)
    const normal = this.o.viewer.scene.globe.ellipsoid.geodeticSurfaceNormal(origin, new Cartesian3())
    return Plane.fromPointNormal(origin, normal)
  }

  /** What is under the cursor: one of our handles, the model being placed, or nothing. */
  private hit(pos: Cartesian2): 'move' | 'rotate' | null {
    const picked = this.o.viewer.scene.pick(pos)
    if (!picked) return null
    if (picked.id === this.entities.grip) return 'move'
    if (picked.id === this.entities.handle || picked.id === this.entities.ring) return 'rotate'
    if (picked instanceof Cesium3DTileFeature) {
      const owner = this.o.layer.lookup(picked.tileset)
      if (owner?.buildingId === this.o.buildingId && this.targetModelIds().includes(owner.modelId)) return 'move'
    }
    return null
  }

  private onDown(pos: Cartesian2): void {
    if (this.state.picking) return
    const kind = this.hit(pos)
    if (!kind) return
    const plane = this.originPlane()
    const startRd = this.planeRd(plane, pos)
    if (!startRd) return
    const v = this.state.value
    this.drag = { kind, plane, startValue: v, startRd, startBearing: bearingDeg(v.rdX, v.rdY, startRd[0], startRd[1]) }
    this.o.viewer.scene.screenSpaceCameraController.enableInputs = false
    this.o.viewer.scene.canvas.style.cursor = 'grabbing'
    this.state = { ...this.state, dragging: kind }
    this.emit()
  }

  private onMove(pos: Cartesian2): void {
    if (!this.drag) {
      this.scheduleHover(pos)
      return
    }
    const p = this.planeRd(this.drag.plane, pos)
    if (!p) return
    const { startValue: v, startRd, startBearing, kind } = this.drag
    if (kind === 'move') {
      this.setValue({ ...v, rdX: v.rdX + p[0] - startRd[0], rdY: v.rdY + p[1] - startRd[1] })
    } else {
      let rotation = v.rotationDeg + bearingDeg(v.rdX, v.rdY, p[0], p[1]) - startBearing
      if (this.shift) rotation = Math.round(rotation / ROTATE_SNAP) * ROTATE_SNAP
      this.setValue({ ...v, rotationDeg: normalizeDeg(rotation) })
    }
  }

  private onUp(): void {
    if (!this.drag) return
    this.drag = undefined
    this.o.viewer.scene.screenSpaceCameraController.enableInputs = true
    this.o.viewer.scene.canvas.style.cursor = ''
    this.state = { ...this.state, dragging: null }
    this.emit()
  }

  private onClick(pos: Cartesian2): void {
    if (!this.state.picking) return
    const { scene, camera } = this.o.viewer
    const ray = camera.getPickRay(pos)
    const ground = (ray && scene.globe.pick(ray, scene)) ?? camera.pickEllipsoid(pos)
    if (!ground) return
    const c = Cartographic.fromCartesian(ground)
    const rd = wgs84ToRd((c.longitude * 180) / Math.PI, (c.latitude * 180) / Math.PI)
    this.setPicking(false)
    this.setValue({ ...this.state.value, rdX: rd.x, rdY: rd.y })
    this.o.onPicked?.()
  }

  /** Grab cursor over things that can be dragged (picking is costly, so once per frame). */
  private scheduleHover(pos: Cartesian2): void {
    this.lastHover = Cartesian2.clone(pos, this.lastHover)
    if (this.hoverScheduled || this.state.picking) return
    this.hoverScheduled = true
    requestAnimationFrame(() => {
      this.hoverScheduled = false
      if (this.drag || this.state.picking || !this.lastHover) return
      this.o.viewer.scene.canvas.style.cursor = this.hit(this.lastHover) ? 'grab' : ''
    })
  }

  private shift = false

  private handleKey(e: KeyboardEvent): void {
    this.shift = e.shiftKey
    if (e.type !== 'keydown') return
    const el = e.target as HTMLElement | null
    if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return
    const step = e.shiftKey ? NUDGE.large : NUDGE.small
    const turn = e.shiftKey ? TURN.large : TURN.small
    // Arrow keys move relative to the screen: up = the direction the camera looks.
    const heading = (this.o.viewer.camera.heading * 180) / Math.PI
    const v = this.state.value
    const move = (forward: number, right: number) => {
      const [dx, dy] = localToRd({ ...v, rdX: 0, rdY: 0, rotationDeg: heading }, right, forward)
      this.setValue({ ...v, rdX: v.rdX + dx, rdY: v.rdY + dy })
    }
    switch (e.key) {
      case 'ArrowUp':
        move(step, 0)
        break
      case 'ArrowDown':
        move(-step, 0)
        break
      case 'ArrowRight':
        move(0, step)
        break
      case 'ArrowLeft':
        move(0, -step)
        break
      case 'q':
      case 'Q':
        this.setValue({ ...v, rotationDeg: normalizeDeg(v.rotationDeg - turn) })
        break
      case 'e':
      case 'E':
        this.setValue({ ...v, rotationDeg: normalizeDeg(v.rotationDeg + turn) })
        break
      case 'PageUp':
        this.setValue({ ...v, napZ: v.napZ + step })
        break
      case 'PageDown':
        this.setValue({ ...v, napZ: v.napZ - step })
        break
      default:
        return
    }
    e.preventDefault()
  }
}
