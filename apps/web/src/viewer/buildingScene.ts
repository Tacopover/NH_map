import { FragmentsModels, RenderedFaces, type FragmentsModel } from '@thatopen/fragments'
import workerUrl from '@thatopen/fragments/worker?url'
import CameraControls from 'camera-controls'
import * as THREE from 'three'
import type { ModelInfo } from '../api'
import { fileTransform } from './fileTransform'
import { buildTree, sortStoreys, type TreeNode } from './tree'

CameraControls.install({ THREE })

const HIGHLIGHT = {
  color: new THREE.Color('#1f6feb'),
  renderedFaces: RenderedFaces.TWO,
  opacity: 1,
  transparent: false,
}
/** Frames slower than this (ms) while moving make the view feel sluggish. */
const SLOW_FRAME = 40
/** Share of the normal resolution used while moving on a slow computer. */
const MOVING_SCALE = 0.5
/** A press that moves less than this (px) is a click, not a drag. */
const CLICK_SLOP = 4

export interface PickedElement {
  modelId: string
  localId: number
}

interface LoadedFile {
  model: FragmentsModel
  tree: TreeNode
  /** Objects that are never drawn: rooms, which would cover everything as solid blocks. */
  spaces: number[]
}

/**
 * The 3D view of one building: draws its viewer files (.frag), only when something
 * changed, and offers picking, highlighting, hiding and framing by object id.
 */
export class BuildingScene {
  /** Called when the user clicks an element, or empty space (undefined). */
  onPick: (hit: PickedElement | undefined) => void = () => undefined

  private readonly renderer: THREE.WebGLRenderer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 5000)
  private readonly controls: CameraControls
  private readonly fragments = new FragmentsModels(workerUrl)
  private readonly files = new Map<string, LoadedFile>()
  private readonly hiddenFiles = new Set<string>()
  private highlighted?: { modelId: string; ids: number[] }
  private readonly container: HTMLElement
  private readonly resizeObserver: ResizeObserver
  private readonly timer = new THREE.Timer()
  private frame = 0
  private dirty = true
  private disposed = false
  // Slow computer handling, see `adaptResolution`.
  private slow = false
  private moving = false
  private lastMovingFrame?: number
  private times: number[] = []

  constructor(container: HTMLElement) {
    this.container = container
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    container.appendChild(this.renderer.domElement)
    this.scene.background = new THREE.Color('#cfd8e1')
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#b8c0c8', 2.2))
    const sun = new THREE.DirectionalLight('#ffffff', 1.8)
    sun.position.set(-0.5, 1, 0.8)
    this.scene.add(sun)

    this.controls = new CameraControls(this.camera, this.renderer.domElement)
    this.controls.dollyToCursor = true
    this.controls.smoothTime = 0.15
    this.controls.draggingSmoothTime = 0.05
    this.controls.minDistance = 0.3

    // Files are lined up here, from the building's origin and saved offsets.
    this.fragments.settings.autoCoordinate = false
    // Floors, finishes and ceilings often touch; a small depth bias stops them flickering.
    this.fragments.models.materials.list.onItemSet.add(({ value: material }) => {
      if ('isLodMaterial' in material && material.isLodMaterial) return
      material.polygonOffset = true
      material.polygonOffsetUnits = 1
      material.polygonOffsetFactor = Math.random()
    })

    this.resizeObserver = new ResizeObserver(() => this.resize())
    this.resizeObserver.observe(container)
    this.resize()
    this.listenForClicks()
    this.animate()
  }

  /** Load one file; resolves with its spatial tree. `onProgress` gets 0..1 of the download. */
  async load(info: ModelInfo, origin: [number, number, number], onProgress: (fraction: number) => void): Promise<TreeNode> {
    const bytes = await download(info.fragUrl!, onProgress)
    if (this.disposed) throw new Error('Viewer closed')
    const model = await this.fragments.load(bytes, { modelId: info.id, camera: this.camera })
    const placement = fileTransform(await model.getCoordinationMatrix(), origin, info.offset)
    model.object.matrixAutoUpdate = false
    model.object.matrix.copy(placement)
    model.object.updateMatrixWorld(true)
    this.scene.add(model.object)
    // Geometry arrives in pieces from the worker; draw again for each.
    model.tiles.onItemSet.add(this.requestRender)
    model.tiles.onItemUpdated.add(this.requestRender)
    model.tiles.onItemDeleted.add(this.requestRender)
    model.onViewUpdated.add(this.requestRender)

    const [structure, ids, rooms, storeyIds] = await Promise.all([
      model.getSpatialStructure(),
      model.getItemsIdsWithGeometry(),
      model.getItemsOfCategories([/^IFCSPACE$/]),
      model.getLocalIdsByGuids(info.storeys.map((s) => s.global_id)),
    ])
    const spaces = Object.values(rooms).flat()
    const drawn = new Set(ids)
    for (const id of spaces) drawn.delete(id)
    const tree = buildTree(info.id, structure, drawn)
    const elevations = new Map<number, number>()
    storeyIds.forEach((id, i) => {
      const { elevation } = info.storeys[i]
      if (id !== null && elevation !== null) elevations.set(id, elevation)
    })
    sortStoreys(tree, elevations)
    this.files.set(info.id, { model, tree, spaces })
    if (spaces.length) await model.setVisible(spaces, false)
    await this.settle()
    return tree
  }

  /** Names of objects, for the tree; undefined where the IFC has none. */
  async names(modelId: string, localIds: number[]): Promise<Map<number, string>> {
    const names = new Map<number, string>()
    const model = this.files.get(modelId)?.model
    if (!model || !localIds.length) return names
    const rows = await model.getItemsData(localIds, { attributesDefault: false, attributes: ['Name'] })
    rows.forEach((row, i) => {
      const name = (row.Name as { value?: unknown } | undefined)?.value
      if (typeof name === 'string' && name) names.set(localIds[i], name)
    })
    return names
  }

  async globalId(modelId: string, localId: number): Promise<string | undefined> {
    const guids = await this.files.get(modelId)?.model.getGuidsByLocalIds([localId])
    return guids?.[0] ?? undefined
  }

  /** Colour these elements (one selection at a time); pass undefined to clear. */
  async highlight(selection: { modelId: string; ids: number[] } | undefined): Promise<void> {
    const old = this.highlighted
    this.highlighted = selection
    if (old) await this.files.get(old.modelId)?.model.resetHighlight(old.ids)
    // Another selection may have come in while the old one was cleared.
    if (selection?.ids.length && this.highlighted === selection) {
      await this.files.get(selection.modelId)?.model.highlight(selection.ids, HIGHLIGHT)
    }
    await this.settle()
  }

  /** Show only these elements. */
  async isolate(selection: { modelId: string; ids: number[] }): Promise<void> {
    await Promise.all([...this.files.values()].map(({ model }) => model.setVisible(undefined, false)))
    await this.files.get(selection.modelId)?.model.setVisible(selection.ids, true)
    await this.settle()
  }

  /** Undo isolating. Files switched off in the file list stay off. */
  async showAll(): Promise<void> {
    await Promise.all(
      [...this.files.values()].map(async ({ model, spaces }) => {
        await model.resetVisible()
        if (spaces.length) await model.setVisible(spaces, false)
      }),
    )
    await this.settle()
  }

  setFileVisible(modelId: string, visible: boolean): void {
    const file = this.files.get(modelId)
    if (!file) return
    if (visible) this.hiddenFiles.delete(modelId)
    else this.hiddenFiles.add(modelId)
    file.model.object.visible = visible
    this.requestRender()
  }

  /** Move the camera to show the whole building, or just the given elements. */
  async fit(selection?: { modelId: string; ids: number[] }, animate = true): Promise<void> {
    const box = new THREE.Box3()
    if (selection?.ids.length) {
      const model = this.files.get(selection.modelId)?.model
      if (model) box.copy(await model.getMergedBox(selection.ids))
    } else {
      for (const [id, { model, tree }] of this.files) {
        if (this.hiddenFiles.has(id) || !tree.ids.length) continue
        box.union(await model.getMergedBox(tree.ids))
      }
    }
    if (box.isEmpty() || this.disposed) return
    const sphere = box.getBoundingSphere(new THREE.Sphere())
    sphere.radius = Math.max(sphere.radius, 0.5)
    if (!animate) {
      // First view: from the south-west, looking down a little.
      const { x, y, z } = sphere.center
      const d = sphere.radius * 2
      await this.controls.setLookAt(x - d * 0.6, y + d * 0.5, z + d, x, y, z, false)
    }
    await this.controls.fitToSphere(sphere, animate)
    this.requestRender()
  }

  dispose(): void {
    this.disposed = true
    cancelAnimationFrame(this.frame)
    this.resizeObserver.disconnect()
    this.controls.dispose()
    void this.fragments.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  readonly requestRender = (): void => {
    this.dirty = true
  }

  /** Wait until the worker has applied everything asked so far, then draw. */
  private async settle(): Promise<void> {
    if (this.disposed) return
    await this.fragments.update(true)
    this.requestRender()
  }

  private readonly animate = (now = performance.now()): void => {
    this.frame = requestAnimationFrame(this.animate)
    this.timer.update(now)
    const moved = this.controls.update(this.timer.getDelta())
    this.adaptResolution(moved)
    if (!moved && !this.dirty) return
    this.dirty = false
    if (moved) {
      this.fitClipPlanes()
      void this.fragments.update()
    }
    this.renderer.render(this.scene, this.camera)
  }

  /** Near and far planes that follow the distance, so depth stays precise in and outside. */
  private fitClipPlanes(): void {
    const { distance } = this.controls
    this.camera.near = THREE.MathUtils.clamp(distance / 200, 0.05, 10)
    this.camera.far = Math.max(distance * 20, 1000)
    this.camera.updateProjectionMatrix()
  }

  /** On slow computers: half resolution while the camera moves, sharp again when it stops. */
  private adaptResolution(moved: boolean): void {
    if (moved) {
      const now = performance.now()
      if (!this.slow && this.lastMovingFrame !== undefined) {
        this.times.push(now - this.lastMovingFrame)
        if (this.times.length === 6) {
          this.slow = this.times.sort((a, b) => a - b)[3] > SLOW_FRAME
          this.times = []
        }
      }
      this.lastMovingFrame = now
    } else {
      this.lastMovingFrame = undefined
    }
    if (this.slow && moved !== this.moving) {
      this.renderer.setPixelRatio(this.pixelRatio() * (moved ? MOVING_SCALE : 1))
      this.requestRender()
    }
    this.moving = moved
  }

  /** Extra sharpness on high-resolution screens costs a lot of drawing, so it is capped. */
  private pixelRatio(): number {
    return Math.min(window.devicePixelRatio, 1.5)
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.container
    if (!w || !h) return
    this.renderer.setPixelRatio(this.pixelRatio())
    this.renderer.setSize(w, h)
    this.camera.aspect = w / h
    this.camera.updateProjectionMatrix()
    void this.fragments.update()
    // Draw right away: resizing clears the canvas.
    this.renderer.render(this.scene, this.camera)
  }

  private listenForClicks(): void {
    const canvas = this.renderer.domElement
    let down: { x: number; y: number } | undefined
    canvas.addEventListener('pointerdown', (e) => {
      down = e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined
    })
    canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > CLICK_SLOP) return
      down = undefined
      void this.pick(e.clientX, e.clientY).then((hit) => !this.disposed && this.onPick(hit))
    })
  }

  /** The nearest visible element at a point in the browser window. */
  async pick(clientX: number, clientY: number): Promise<PickedElement | undefined> {
    const data = { camera: this.camera, mouse: new THREE.Vector2(clientX, clientY), dom: this.renderer.domElement }
    const hits = await Promise.all(
      [...this.files].filter(([id]) => !this.hiddenFiles.has(id)).map(async ([modelId, { model }]) => {
        const hit = await model.raycast(data)
        return hit && { modelId, localId: hit.localId, distance: this.camera.position.distanceTo(hit.point), point: hit.point }
      }),
    )
    let nearest: (typeof hits)[number] = null
    for (const hit of hits) if (hit && (!nearest || hit.distance < nearest.distance)) nearest = hit
    if (!nearest) return undefined
    // Turn around what was clicked from now on.
    this.controls.setOrbitPoint(nearest.point.x, nearest.point.y, nearest.point.z)
    return { modelId: nearest.modelId, localId: nearest.localId }
  }
}

async function download(url: string, onProgress: (fraction: number) => void): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`${res.status} ${res.statusText}`)
  const total = Number(res.headers.get('content-length')) || 0
  const parts: Uint8Array[] = []
  let size = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    size += value.length
    if (total) onProgress(Math.min(size / total, 1))
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  return bytes
}
