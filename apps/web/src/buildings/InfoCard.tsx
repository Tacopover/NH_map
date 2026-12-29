import { useEffect, useState } from 'react'
import { api } from '../api'
import { nearestAddress, type NearestAddress } from '../geo/locatieserver'
import { rdToWgs84 } from '../geo/rd'
import { t } from '../strings'
import { CloseIcon, PencilIcon } from '../ui/icons'
import { useToast } from '../ui/toastContext'
import type { BuildingSummary } from './types'
import { useBuildingDetail } from './useBuildingDetail'

interface Props {
  building: BuildingSummary
  onZoomIn: () => void
  onPlace: () => void
  onAddFiles: () => void
  onRenamed: () => void
  onClose: () => void
}

/** Addresses this far (m) from the building are shown as "nearest address". */
const ADDRESS_NEAR = 30

/** Card for the selected building: key facts and what to do next. */
export function InfoCard({ building: b, onZoomIn, onPlace, onAddFiles, onRenamed, onClose }: Props) {
  const toast = useToast()
  const [detail, setDetail] = useBuildingDetail(b)
  const [address, setAddress] = useState<{ key: string; value: NearestAddress | null }>()
  const [editing, setEditing] = useState<string>()
  // Show a new name as soon as it is saved, until the reloaded list has it too.
  const [renamed, setRenamed] = useState<{ from: string; to: string }>()
  const name = renamed && renamed.from === b.name ? renamed.to : b.name

  const p = b.placement
  const addressKey = p ? `${p.rdX.toFixed(0)},${p.rdY.toFixed(0)}` : ''
  useEffect(() => {
    if (!p) return
    let cancelled = false
    const [lon, lat] = rdToWgs84(p.rdX, p.rdY)
    nearestAddress(lon, lat).then(
      (value) => !cancelled && setAddress({ key: addressKey, value }),
      () => !cancelled && setAddress({ key: addressKey, value: null }),
    )
    return () => {
      cancelled = true
    }
    // Only when the building moved noticeably.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addressKey])
  const shownAddress = p && address?.key === addressKey ? address.value : undefined

  const models = detail?.models ?? []
  const done = models.filter((m) => m.status === 'done')
  const storeys = Math.max(0, ...done.map((m) => m.storeys.length))
  const elements = done.reduce((n, m) => n + (m.elementCount ?? 0), 0)
  const areas = done.map((m) => m.grossFloorArea).filter((a): a is number => a != null)
  const area = areas.length ? Math.max(...areas) : null
  const noViewerFile = models.filter((m) => m.viewerStatus === 'error')
  const makingViewerFile = models.some((m) => m.viewerStatus === 'running')
  const processing = b.status === 'processing'
  const onMap = b.layers.some((l) => l.tilesetUrl)

  async function retryViewerFiles() {
    try {
      setDetail(await api.retryViewerFiles(b.id))
    } catch (e) {
      toast(t.card.viewerRetryFailed((e as Error).message), 'error')
    }
  }

  async function rename() {
    const next = editing?.trim()
    setEditing(undefined)
    if (!next || next === name) return
    try {
      await api.updateBuilding(b.id, { name: next })
      setRenamed({ from: b.name, to: next })
      onRenamed()
    } catch (e) {
      toast(t.card.renameFailed((e as Error).message), 'error')
    }
  }

  return (
    <aside className="side-panel card info-card" aria-label={name}>
      <div className="panel-header">
        {editing === undefined ? (
          <h2 className="building-title">{name}</h2>
        ) : (
          <input
            className="text-input rename"
            aria-label={t.card.rename}
            value={editing}
            autoFocus
            maxLength={200}
            onChange={(e) => setEditing(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => {
              if (e.key === 'Enter') rename()
              if (e.key === 'Escape') setEditing(undefined)
            }}
          />
        )}
        <div className="header-actions">
          {editing === undefined && (
            <button className="icon-button small" onClick={() => setEditing(name)} aria-label={t.card.rename} title={t.card.rename}>
              <PencilIcon />
            </button>
          )}
          <button className="icon-button small" onClick={onClose} aria-label={t.card.close} title={t.card.close}>
            <CloseIcon />
          </button>
        </div>
      </div>

      {p && (
        <p className="address">
          {shownAddress === undefined
            ? '…'
            : shownAddress === null
              ? t.card.noAddress
              : shownAddress.distance > ADDRESS_NEAR
                ? t.card.near(shownAddress.label, shownAddress.distance)
                : shownAddress.label}
        </p>
      )}
      <p className="status-line">
        <span className={`status-dot status-${b.status}`} />
        {t.buildings.status[b.status]}
        {p && <span className="muted"> · {t.card.source[p.source]}</span>}
      </p>
      {processing && <p className="note">{t.card.processing}</p>}
      {!p && !processing && onMap && <p className="note">{t.card.needsPlacement}</p>}

      <dl className="facts">
        <div>
          <dt>{t.card.storeys}</dt>
          <dd>{detail ? storeys || t.card.unknown : '…'}</dd>
        </div>
        <div>
          <dt>{t.card.elements}</dt>
          <dd>{detail ? elements.toLocaleString('nl-NL') : '…'}</dd>
        </div>
        <div>
          <dt>{t.card.area}</dt>
          <dd>{detail ? (area == null ? t.card.unknown : `${Math.round(area).toLocaleString('nl-NL')} m²`) : '…'}</dd>
        </div>
      </dl>

      <h3 className="section-title">{t.card.files}</h3>
      <ul className="file-list">
        {(detail?.models ?? []).map((m) => (
          <li key={m.id}>
            <span className="file-name" title={m.fileName}>
              {m.fileName}
            </span>
            <span className="chips">
              {m.discipline && <span className="chip">{m.discipline}</span>}
              {m.schema && <span className="chip">{m.schema}</span>}
              {m.status !== 'done' && (
                <span className={m.status === 'error' ? 'chip chip-error' : 'chip'}>{t.upload.steps[m.status]}</span>
              )}
            </span>
          </li>
        ))}
      </ul>

      <div className="button-column">
        {p && (
          <button className="primary-button" onClick={onZoomIn} disabled={!onMap}>
            {t.card.zoomIn}
          </button>
        )}
        {models.some((m) => m.fragUrl) ? (
          <a className="secondary-button" href={`/building/${b.id}/viewer`}>
            {t.card.openViewer}
          </a>
        ) : (
          <button className="secondary-button" disabled title={t.card.noViewer}>
            {t.card.openViewer}
          </button>
        )}
        {makingViewerFile && <p className="note">{t.card.viewerRunning}</p>}
        {noViewerFile.length > 0 && (
          <p className="note" role="status">
            {t.card.viewerFailed(noViewerFile.map((m) => m.fileName).join(', '))} {noViewerFile.find((m) => m.viewerError)?.viewerError}{' '}
            <button className="link-button" onClick={retryViewerFiles}>
              {t.card.viewerRetry}
            </button>
          </p>
        )}
        <div className="button-row">
          <button className={p ? 'secondary-button' : 'primary-button'} onClick={onPlace} disabled={!onMap}>
            {p ? t.card.move : t.card.place}
          </button>
          <button className="secondary-button" onClick={onAddFiles}>
            {t.card.addFiles}
          </button>
        </div>
      </div>
    </aside>
  )
}
