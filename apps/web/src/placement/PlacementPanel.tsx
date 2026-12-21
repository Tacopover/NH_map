import { useEffect, useRef, useState } from 'react'
import { api, type BuildingDetail, type BuildingSummary, type ModelInfo, type Offset } from '../api'
import { wgs84ToRd } from '../geo/rd'
import { DEFAULT_NAP_TO_ELLIPSOID, type Placement } from '../geo/transforms'
import type { BuildingsLayer } from '../map/buildingsLayer'
import { screenCenterOnGround } from '../map/cameraControls'
import type { MapHandles } from '../map/createViewer'
import { t } from '../strings'
import { useToast } from '../ui/toastContext'
import { NumberField } from './NumberField'
import { PlacementTool, type PlacementTarget, type PlacementToolState } from './placementTool'
import { Cartographic } from 'cesium'

interface Props {
  map: MapHandles
  layer: BuildingsLayer
  building: BuildingSummary
  /** Called after a successful save, before the panel closes; should reload the buildings. */
  onSaved: () => Promise<void>
  onClose: () => void
}

/** Where geoid and ground lookups were last done; redo them after moving this far (m). */
const LOOKUP_DISTANCE = 100
/** Camera height (m) above which a new building is hard to place precisely. */
const FAR_AWAY = 3000

const GEOREF_ORDER = ['map_conversion', 'rd_coordinates', 'site_latlon'] as const

/** RD/NAP fields, drag handles and save/cancel for moving a building or one of its files. */
export function PlacementPanel({ map, layer, building, onSaved, onClose }: Props) {
  const toast = useToast()
  const [tool, setTool] = useState<PlacementTool>()
  const [state, setState] = useState<PlacementToolState>()
  const [detail, setDetail] = useState<BuildingDetail>()
  const [ground, setGround] = useState<number | null>()
  const [saving, setSaving] = useState(false)
  const [farAway, setFarAway] = useState(false)
  const lastLookup = useRef<{ x: number; y: number }>(undefined)
  const isNew = !building.placement

  // Start the tool: at the saved placement, or for a new building in the middle of the screen.
  useEffect(() => {
    let cancelled = false
    const offsets: Record<string, Offset> = Object.fromEntries(building.layers.map((l) => [l.id, l.offset]))
    const start = async (): Promise<{ placement: Placement; geoid: number }> => {
      if (building.placement) {
        const { rdX, rdY, napZ, rotationDeg, geoidOffset } = building.placement
        return { placement: { rdX, rdY, napZ, rotationDeg }, geoid: geoidOffset }
      }
      const centre = screenCenterOnGround(map.viewer)
      const c = centre ? Cartographic.fromCartesian(centre) : map.viewer.camera.positionCartographic
      const rd = wgs84ToRd((c.longitude * 180) / Math.PI, (c.latitude * 180) / Math.PI)
      setFarAway(map.viewer.camera.positionCartographic.height > FAR_AWAY)
      const geoid = await api.geoid(rd.x, rd.y).then((g) => g.geoidOffset, () => DEFAULT_NAP_TO_ELLIPSOID)
      // Start on the ground: the height of the ground point minus the geoid.
      const napZ = centre ? Math.round((c.height - geoid) * 100) / 100 : 0
      return { placement: { rdX: rd.x, rdY: rd.y, napZ, rotationDeg: 0 }, geoid }
    }
    let instance: PlacementTool | undefined
    start().then(({ placement, geoid }) => {
      if (cancelled) return
      lastLookup.current = { x: placement.rdX, y: placement.rdY }
      instance = new PlacementTool({
        viewer: map.viewer,
        layer,
        buildingId: building.id,
        building: placement,
        geoidOffset: geoid,
        offsets,
        onChange: setState,
        onPicked: () => {
          // A new building goes onto the ground where it was dropped.
          if (isNew && instance) putOnGround(instance)
        },
      })
      setTool(instance)
      setState(instance.current)
      ;(window as unknown as { nhPlacement?: PlacementTool }).nhPlacement = instance // for tests and debugging
    })
    api.getBuilding(building.id).then((d) => !cancelled && setDetail(d), () => undefined)
    return () => {
      cancelled = true
      instance?.destroy()
      delete (window as unknown as { nhPlacement?: PlacementTool }).nhPlacement
    }
    // The tool lives as long as the panel; building changes from polling must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [building.id])

  // After the target settles in a new spot: refresh the geoid offset and the ground height.
  const value = state?.value
  const settled = state && !state.dragging
  useEffect(() => {
    if (!value || !settled || !tool) return
    const timer = setTimeout(async () => {
      const last = lastLookup.current
      if (last && Math.hypot(value.rdX - last.x, value.rdY - last.y) > LOOKUP_DISTANCE) {
        lastLookup.current = { x: value.rdX, y: value.rdY }
        const g = await api.geoid(value.rdX, value.rdY).catch(() => undefined)
        if (g) tool.setGeoidOffset(g.geoidOffset)
      }
      const h = await tool.groundNap()
      setGround(h ?? null)
    }, 350)
    return () => clearTimeout(timer)
  }, [tool, value?.rdX, value?.rdY, settled]) // eslint-disable-line react-hooks/exhaustive-deps

  // Escape cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (tool?.current.picking) tool.setPicking(false)
      else onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, tool])

  function putOnGround(target: PlacementTool | undefined = tool) {
    target?.groundNap().then((h) => {
      if (h === undefined) return
      setGround(h)
      target.setValue({ ...target.current.value, napZ: Math.round(h * 100) / 100 })
    })
  }

  /** The IFC georeference to reset to: the file's own, or the best one in the building. */
  const georefFor = (target: PlacementTarget): ModelInfo | undefined => {
    const models = detail?.models ?? []
    if (target.kind === 'file') return models.find((m) => m.id === target.modelId && m.georeference)
    for (const source of GEOREF_ORDER) {
      const m = models.find((x) => x.georefSource === source && x.georeference)
      if (m) return m
    }
    return undefined
  }

  async function save() {
    const s = tool?.current
    if (!s) return
    setSaving(true)
    try {
      const saved = building.placement
      const b = s.building
      const moved =
        !saved || saved.rdX !== b.rdX || saved.rdY !== b.rdY || saved.napZ !== b.napZ || saved.rotationDeg !== b.rotationDeg
      if (moved) {
        // Put back exactly on the IFC georeference? Then keep that as the source.
        const g = georefFor({ kind: 'building' })
        const source = g?.georeference && samePlacement(g.georeference, b) ? (g.georefSource ?? undefined) : undefined
        await api.updateBuilding(building.id, {
          placement: { rdX: round(b.rdX, 3), rdY: round(b.rdY, 3), napZ: round(b.napZ, 3), rotationDeg: round(b.rotationDeg, 4), source },
        })
      }
      for (const l of building.layers) {
        const o = s.offsets[l.id]
        if (!o || sameOffset(o, l.offset)) continue
        await api.updateModel(l.id, {
          offset: { x: round(o.x, 3), y: round(o.y, 3), z: round(o.z, 3), rotationDeg: round(o.rotationDeg, 4) },
        })
      }
      await onSaved()
      toast(t.placement.saved)
      onClose()
    } catch (e) {
      toast(t.placement.saveFailed((e as Error).message), 'error')
      setSaving(false)
    }
  }

  const title = isNew ? t.placement.titlePlace : t.placement.titleMove
  if (!state || !value || !tool) {
    return (
      <aside className="side-panel card placement-panel" aria-label={title}>
        <div className="panel-header">
          <h2>{title}</h2>
        </div>
        <p className="muted">{t.placement.preparing}</p>
      </aside>
    )
  }

  const set = (patch: Partial<Placement>) => tool.setValue({ ...value, ...patch })
  const georef = georefFor(state.target)?.georeference
  const files = building.layers.filter((l) => l.tilesetUrl)
  const targetKey = state.target.kind === 'file' ? state.target.modelId : ''

  return (
    <aside className="side-panel card placement-panel" aria-label={title}>
      <div className="panel-header">
        <h2>{title}</h2>
      </div>
      <p className="building-name">{building.name}</p>

      {!isNew && files.length > 1 && (
        <label className="field">
          <span>{t.placement.target}</span>
          <select
            className="text-input"
            value={targetKey}
            onChange={(e) => tool.setTarget(e.target.value ? { kind: 'file', modelId: e.target.value } : { kind: 'building' })}
          >
            <option value="">{t.placement.wholeBuilding}</option>
            {files.map((l) => (
              <option key={l.id} value={l.id}>
                {t.placement.file(l.fileName)}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="coord-grid">
        <NumberField label={t.placement.rdX} value={value.rdX} decimals={2} min={-7000} max={300000} onChange={(v) => set({ rdX: v })} />
        <NumberField label={t.placement.rdY} value={value.rdY} decimals={2} min={289000} max={629000} onChange={(v) => set({ rdY: v })} />
        <NumberField label={t.placement.nap} value={value.napZ} decimals={2} min={-100} max={500} onChange={(v) => set({ napZ: v })} />
        <NumberField
          label={t.placement.rotation}
          title={t.placement.rotationHint}
          value={value.rotationDeg}
          decimals={2}
          min={-360}
          max={360}
          onChange={(v) => set({ rotationDeg: v })}
        />
      </div>
      <p className="muted small">{t.placement.origin}</p>

      <div className="ground-line">
        <span className="muted">{ground == null ? t.placement.groundUnknown : t.placement.ground(fmt(ground))}</span>
        <button className="link-button" disabled={ground == null} onClick={() => putOnGround()}>
          {t.placement.putOnGround}
        </button>
      </div>

      <div className="button-column">
        <button className={state.picking ? 'secondary-button active' : 'secondary-button'} onClick={() => tool.setPicking(!state.picking)}>
          {state.picking ? t.placement.picking : t.placement.pick}
        </button>
        {georef && (
          <button className="secondary-button" onClick={() => tool.setValue(georef)}>
            {t.placement.reset}
          </button>
        )}
      </div>
      {state.picking && <p className="note">{t.placement.pickHint}</p>}
      {isNew && farAway && !state.picking && <p className="note">{t.placement.zoomInHint}</p>}

      <label className="check">
        <input type="checkbox" checked={state.showExisting} onChange={(e) => tool.setShowExisting(e.target.checked)} />
        {t.placement.showExisting}
      </label>

      <p className="muted small">{t.placement.hint}</p>

      <div className="dialog-actions">
        <button className="secondary-button" onClick={onClose} disabled={saving}>
          {t.placement.cancel}
        </button>
        <button className="primary-button" onClick={save} disabled={saving}>
          {saving ? t.placement.saving : t.placement.save}
        </button>
      </div>
    </aside>
  )
}

const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d
const fmt = (v: number) => v.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const samePlacement = (a: Placement, b: Placement) =>
  Math.abs(a.rdX - b.rdX) < 1e-3 && Math.abs(a.rdY - b.rdY) < 1e-3 && Math.abs(a.napZ - b.napZ) < 1e-3 && Math.abs(a.rotationDeg - b.rotationDeg) < 1e-4
const sameOffset = (a: Offset, b: Offset) =>
  Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4 && Math.abs(a.z - b.z) < 1e-4 && Math.abs(a.rotationDeg - b.rotationDeg) < 1e-5
