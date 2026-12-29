import { useEffect, useState } from 'react'
import { api, type BuildingSummary, type ElementInfo } from '../api'
import { useBuildingDetail } from '../buildings/useBuildingDetail'
import { t } from '../strings'
import { ChevronIcon } from '../ui/icons'
import { PropertyView } from './PropertyView'

export interface SelectedElement {
  modelId: string
  globalId: string
}

interface Props {
  building: BuildingSummary
  selected?: SelectedElement
  fileVisible: (modelId: string) => boolean
  onFileVisible: (modelId: string, visible: boolean) => void
  seeThrough: boolean
  onSeeThrough: (on: boolean) => void
  onBack: () => void
}

type Tab = 'files' | 'properties'

/** Right-hand panel while zoomed in on one building: its files and the clicked element. */
export function InspectPanel({ building, selected, fileVisible, onFileVisible, seeThrough, onSeeThrough, onBack }: Props) {
  const [detail] = useBuildingDetail(building)
  const [tab, setTab] = useState<Tab>('files')
  const [element, setElement] = useState<{ key: string; info?: ElementInfo; failed?: boolean }>()
  // Re-render after toggling a file (visibility lives in the map layer).
  const [, setVisibilityVersion] = useState(0)

  const key = selected ? `${selected.modelId}/${selected.globalId}` : undefined
  const [shownKey, setShownKey] = useState(key)
  if (key !== shownKey) {
    // A new element was clicked: show its properties.
    setShownKey(key)
    if (key) setTab('properties')
  }

  useEffect(() => {
    if (!selected || !key) return
    let cancelled = false
    api.getElement(selected.modelId, selected.globalId).then(
      (info) => !cancelled && setElement({ key, info }),
      () => !cancelled && setElement({ key, failed: true }),
    )
    return () => {
      cancelled = true
    }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps

  const current = element?.key === key ? element : undefined
  const models = detail?.models ?? []
  const fileName = selected && models.find((m) => m.id === selected.modelId)?.fileName

  return (
    <aside className="side-panel card inspect-panel" aria-label={t.inspect.title}>
      <button className="link-button back" onClick={onBack}>
        <ChevronIcon dir="left" />
        {t.inspect.back}
      </button>
      <h2 className="building-title">{building.name}</h2>
      <label className="check">
        <input type="checkbox" checked={seeThrough} onChange={(e) => onSeeThrough(e.target.checked)} />
        {t.inspect.seeThrough}
      </label>

      <div className="tabs" role="tablist">
        {(['files', 'properties'] as const).map((id) => (
          <button key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'tab selected' : 'tab'} onClick={() => setTab(id)}>
            {t.inspect.tabs[id]}
          </button>
        ))}
      </div>

      {tab === 'files' && (
        <ul className="file-list toggles" role="tabpanel">
          {building.layers.map((l) => {
            const m = models.find((x) => x.id === l.id)
            return (
              <li key={l.id}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={t.inspect.showFile(l.fileName)}
                    checked={fileVisible(l.id)}
                    disabled={!l.tilesetUrl}
                    onChange={(e) => {
                      onFileVisible(l.id, e.target.checked)
                      setVisibilityVersion((v) => v + 1)
                    }}
                  />
                  <span className="file-name" title={l.fileName}>
                    {l.fileName}
                  </span>
                </label>
                <span className="chips">
                  {l.discipline && <span className="chip">{l.discipline}</span>}
                  {l.status !== 'done' && <span className={l.status === 'error' ? 'chip chip-error' : 'chip'}>{t.upload.steps[l.status]}</span>}
                  {m?.elementCount != null && <span className="muted small">{t.inspect.elements(m.elementCount)}</span>}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      {tab === 'properties' && (
        <div role="tabpanel">
          {!selected ? (
            <p className="muted empty-props">{t.inspect.noElement}</p>
          ) : current?.info ? (
            <PropertyView element={current.info} fileName={fileName} />
          ) : current?.failed ? (
            <p className="error-text">{t.inspect.failed}</p>
          ) : (
            <p className="muted">{t.inspect.loading}</p>
          )}
        </div>
      )}
      <p className="muted small hint">{t.inspect.hint}</p>
    </aside>
  )
}
