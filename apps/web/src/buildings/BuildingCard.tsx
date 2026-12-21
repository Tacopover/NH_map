import { t } from '../strings'
import { CloseIcon } from '../ui/icons'
import type { BuildingSummary } from './types'

interface Props {
  building: BuildingSummary
  onPlace: () => void
  onClose: () => void
}

/**
 * Card for the selected building. For now it shows the basics and the "Move / place"
 * action; the full info card (address, storeys, area, inspect) follows in Phase 4.
 */
export function BuildingCard({ building, onPlace, onClose }: Props) {
  const b = building
  const processing = b.status === 'processing'
  const placeable = b.layers.some((l) => l.tilesetUrl)
  return (
    <aside className="side-panel card" aria-label={b.name}>
      <div className="panel-header">
        <h2 className="building-title">{b.name}</h2>
        <button className="icon-button" onClick={onClose} aria-label={t.card.close} title={t.card.close}>
          <CloseIcon />
        </button>
      </div>
      <p className="status-line">
        <span className={`status-dot status-${b.status}`} />
        {t.buildings.status[b.status]} · {t.buildings.files(b.fileCount)}
      </p>
      {b.placement && <p className="muted small">{t.card.source[b.placement.source]}</p>}
      {processing && <p className="note">{t.card.processing}</p>}
      {!b.placement && !processing && placeable && <p className="note">{t.card.needsPlacement}</p>}
      <div className="button-column">
        <button className="primary-button" onClick={onPlace} disabled={!placeable}>
          {b.placement ? t.card.move : t.card.place}
        </button>
      </div>
    </aside>
  )
}
