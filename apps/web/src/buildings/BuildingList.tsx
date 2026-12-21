import { useMemo, useState } from 'react'
import { t } from '../strings'
import { BuildingIcon, ChevronIcon, PlusIcon } from '../ui/icons'
import type { BuildingSummary } from './types'

interface Props {
  buildings: BuildingSummary[]
  selectedId?: string
  onSelect: (building: BuildingSummary) => void
  onHover: (building: BuildingSummary | undefined) => void
  onAddBuilding: () => void
}

export function BuildingList({ buildings, selectedId, onSelect, onHover, onAddBuilding }: Props) {
  const [collapsed, setCollapsed] = useState(false)
  const [filter, setFilter] = useState('')
  const visible = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return [...buildings]
      .filter((b) => !f || b.name.toLowerCase().includes(f))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [buildings, filter])

  if (collapsed) {
    return (
      <button className="panel-tab card" onClick={() => setCollapsed(false)} aria-label={t.buildings.expand} title={t.buildings.expand}>
        <BuildingIcon />
        <span className="count">{buildings.length}</span>
        <ChevronIcon dir="right" />
      </button>
    )
  }

  return (
    <aside className="building-list card" aria-label={t.buildings.title}>
      <div className="panel-header">
        <h2>{t.buildings.title}</h2>
        <button className="icon-button" onClick={() => setCollapsed(true)} aria-label={t.buildings.collapse} title={t.buildings.collapse}>
          <ChevronIcon dir="left" />
        </button>
      </div>
      {buildings.length === 0 ? (
        <div className="empty-state">
          <BuildingIcon />
          <strong>{t.buildings.empty}</strong>
          <p>{t.buildings.emptyHint}</p>
          <button className="primary-button" onClick={onAddBuilding}>
            <PlusIcon />
            {t.addBuilding}
          </button>
        </div>
      ) : (
        <>
          <input
            className="filter"
            type="search"
            placeholder={t.buildings.filter}
            aria-label={t.buildings.filter}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <ul className="rows" onMouseLeave={() => onHover(undefined)}>
            {visible.map((b) => (
              <li key={b.id}>
                <button
                  className={b.id === selectedId ? 'row selected' : 'row'}
                  onClick={() => onSelect(b)}
                  onMouseEnter={() => onHover(b)}
                >
                  <span className={`status-dot status-${b.status}`} title={t.buildings.status[b.status]} />
                  <span className="name">{b.name}</span>
                  <span className="muted">{t.buildings.files(b.fileCount)}</span>
                </button>
              </li>
            ))}
            {visible.length === 0 && <li className="muted no-match">{t.buildings.noMatch}</li>}
          </ul>
        </>
      )}
    </aside>
  )
}
