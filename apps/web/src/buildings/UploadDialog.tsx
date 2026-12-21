import { useEffect, useRef, useState } from 'react'
import { api, type BuildingDetail, type BuildingSummary, type ModelInfo, type ModelStatus } from '../api'
import { t } from '../strings'
import { CloseIcon } from '../ui/icons'
import { useToast } from '../ui/toastContext'

interface Props {
  buildings: BuildingSummary[]
  /** Pre-select an existing building ("Add files" on a building). */
  initialBuildingId?: string
  onClose: () => void
  /** Called when the list should refresh (files uploaded, processing finished). */
  onChanged: () => void
  onGoTo: (building: BuildingDetail) => void
}

interface Row {
  file: File
  progress: number // upload 0..1
  model?: ModelInfo
  error?: string
}

const STEP_ORDER: ModelStatus[] = ['queued', 'reading', 'geometry', 'tiles', 'viewer', 'done']
const POLL_MS = 1500

const formatSize = (bytes: number) =>
  bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} kB`

export function UploadDialog({ buildings, initialBuildingId, onClose, onChanged, onGoTo }: Props) {
  const toast = useToast()
  const [rows, setRows] = useState<Row[]>([])
  const [target, setTarget] = useState<'new' | 'existing'>(initialBuildingId ? 'existing' : 'new')
  const [existingId, setExistingId] = useState(initialBuildingId ?? '')
  const [name, setName] = useState('')
  const [dragging, setDragging] = useState(false)
  const [building, setBuilding] = useState<BuildingDetail>()
  const started = building !== undefined
  const input = useRef<HTMLInputElement>(null)

  const addFiles = (files: FileList | File[]) => {
    const list = [...files]
    for (const f of list.filter((f) => !f.name.toLowerCase().endsWith('.ifc'))) toast(t.upload.onlyIfc(f.name), 'error')
    const ifc = list.filter((f) => f.name.toLowerCase().endsWith('.ifc'))
    setRows((rs) => [...rs, ...ifc.filter((f) => !rs.some((r) => r.file.name === f.name)).map((file) => ({ file, progress: 0 }))])
  }

  const start = async () => {
    try {
      const b = target === 'new' ? await api.createBuilding(name.trim() || undefined) : await api.getBuilding(existingId)
      setBuilding(b)
      onChanged()
      // One file at a time keeps the progress bars honest and the server calm.
      for (const row of rows) {
        try {
          const model = await api.uploadFile(b.id, row.file, (progress) =>
            setRows((rs) => rs.map((r) => (r.file === row.file ? { ...r, progress } : r))),
          )
          setRows((rs) => rs.map((r) => (r.file === row.file ? { ...r, model } : r)))
          onChanged()
        } catch (e) {
          const message = (e as Error).message
          setRows((rs) => rs.map((r) => (r.file === row.file ? { ...r, error: message } : r)))
          toast(t.upload.failed(row.file.name, message), 'error')
        }
      }
    } catch (e) {
      toast((e as Error).message, 'error')
    }
  }

  // Follow processing on the server.
  const buildingId = building?.id
  const uploadedIds = rows.map((r) => r.model?.id).filter(Boolean).join(',')
  const finished =
    started && rows.every((r) => r.error || (r.model && ['done', 'error'].includes(r.model.status)))
  useEffect(() => {
    if (!buildingId || !uploadedIds || finished) return
    const timer = setInterval(async () => {
      try {
        const b = await api.getBuilding(buildingId)
        setBuilding(b)
        setRows((rs) => rs.map((r) => ({ ...r, model: b.models.find((m) => m.id === r.model?.id) ?? r.model })))
      } catch {
        /* try again next tick */
      }
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [buildingId, uploadedIds, finished])

  useEffect(() => {
    if (finished) onChanged()
  }, [finished, onChanged])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const canStart = rows.length > 0 && (target === 'new' || existingId)
  const needsPlacement = finished && building && !building.placement && building.models.some((m) => m.status === 'done')

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog card" role="dialog" aria-modal="true" aria-labelledby="upload-title">
        <div className="panel-header">
          <h2 id="upload-title">{started ? building.name : t.upload.title}</h2>
          <button className="icon-button" onClick={onClose} aria-label={t.upload.close}>
            <CloseIcon />
          </button>
        </div>

        {!started && (
          <>
            <div
              className={dragging ? 'drop-zone dragging' : 'drop-zone'}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                addFiles(e.dataTransfer.files)
              }}
            >
              <span>{t.upload.drop}</span>
              <span className="muted">{t.upload.or}</span>
              <button className="secondary-button" onClick={() => input.current?.click()}>
                {t.upload.browse}
              </button>
              <input
                ref={input}
                type="file"
                accept=".ifc"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files)
                  e.target.value = ''
                }}
              />
            </div>

            <fieldset className="target">
              <legend>{t.upload.target}</legend>
              <label>
                <input type="radio" checked={target === 'new'} onChange={() => setTarget('new')} />
                {t.upload.newBuilding}
              </label>
              <label>
                <input
                  type="radio"
                  checked={target === 'existing'}
                  disabled={buildings.length === 0}
                  onChange={() => setTarget('existing')}
                />
                {t.upload.existingBuilding}
              </label>
              {target === 'new' ? (
                <input
                  className="text-input"
                  aria-label={t.upload.name}
                  placeholder={t.upload.namePlaceholder}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              ) : (
                <select className="text-input" value={existingId} onChange={(e) => setExistingId(e.target.value)} aria-label={t.upload.existingBuilding}>
                  <option value="">{t.upload.chooseBuilding}</option>
                  {[...buildings]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              )}
            </fieldset>
          </>
        )}

        {rows.length > 0 && (
          <ul className="file-rows">
            {rows.map((r) => (
              <FileRow
                key={r.file.name}
                row={r}
                started={started}
                onRemove={() => setRows((rs) => rs.filter((x) => x !== r))}
              />
            ))}
          </ul>
        )}

        {needsPlacement && <p className="note">{t.upload.needsPlacement}</p>}
        {started && !finished && <p className="muted note">{t.upload.keepsProcessing}</p>}

        <div className="dialog-actions">
          {!started && (
            <>
              <button className="secondary-button" onClick={onClose}>
                {t.upload.cancel}
              </button>
              <button className="primary-button" disabled={!canStart} onClick={start}>
                {t.upload.start(rows.length)}
              </button>
            </>
          )}
          {started && (
            <>
              <button className="secondary-button" onClick={onClose}>
                {t.upload.close}
              </button>
              <button className="primary-button" disabled={!finished} onClick={() => onGoTo(building)}>
                {needsPlacement ? t.upload.placeNow : t.upload.goTo}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function FileRow({ row, started, onRemove }: { row: Row; started: boolean; onRemove: () => void }) {
  const { file, model, progress, error } = row
  const status = model?.status
  const failed = error || status === 'error'
  const step = status ? STEP_ORDER.indexOf(status) : -1
  // Upload counts for the first 30% of the bar, processing steps for the rest.
  const fraction = failed ? 1 : status ? 0.3 + (0.7 * Math.max(step, 0)) / (STEP_ORDER.length - 1) : 0.3 * progress
  const label = error
    ? error
    : status === 'error'
      ? model?.error || t.upload.steps.error
      : status
        ? t.upload.steps[status]
        : started
          ? `${t.upload.uploading} ${Math.round(progress * 100)}%`
          : formatSize(file.size)
  const georef =
    status === 'done' || (step >= 2 && model?.georefSource)
      ? t.upload.georef[model?.georefSource ?? 'none']
      : undefined

  return (
    <li className={failed ? 'file-row failed' : 'file-row'}>
      <div className="file-line">
        <span className="file-name">{file.name}</span>
        {!started && (
          <button className="icon-button small" onClick={onRemove} aria-label={`${t.upload.remove} ${file.name}`}>
            <CloseIcon />
          </button>
        )}
      </div>
      {started && (
        <div className="progress" aria-hidden>
          <div style={{ width: `${fraction * 100}%` }} className={status === 'done' ? 'done' : undefined} />
        </div>
      )}
      <div className="file-meta">
        <span className={failed ? 'error-text' : 'muted'}>{label}</span>
        {model?.schema && <span className="chip">{model.schema}</span>}
        {model?.discipline && <span className="chip">{model.discipline}</span>}
        {model?.projectName && <span className="muted">{model.projectName}</span>}
        {georef && <span className={model?.georefSource ? 'muted' : 'warn-text'}>{georef}</span>}
      </div>
    </li>
  )
}
