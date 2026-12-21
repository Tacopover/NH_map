import type { ElementInfo } from '../api'
import { t } from '../strings'
import { CopyIcon } from '../ui/icons'
import { useToast } from '../ui/toastContext'

interface Props {
  element: ElementInfo
  fileName?: string
}

/** Readable form of a property value from the IFC. */
function show(value: unknown): string {
  if (value === null || value === undefined || value === '') return '–'
  if (typeof value === 'boolean') return value ? t.inspect.yes : t.inspect.no
  if (typeof value === 'number') return value.toLocaleString('nl-NL', { maximumFractionDigits: 4 })
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function Rows({ values }: { values: Record<string, unknown> }) {
  const entries = Object.entries(values)
  if (!entries.length) return <p className="muted small">{t.inspect.empty}</p>
  return (
    <dl className="props">
      {entries.map(([k, v]) => (
        <div key={k}>
          <dt title={k}>{k}</dt>
          <dd title={show(v)}>{show(v)}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Class, name, GlobalId and storey of one IFC element, then its property sets. */
export function PropertyView({ element: e, fileName }: Props) {
  const toast = useToast()
  const psets = Object.entries(e.psets).sort(([a], [b]) => a.localeCompare(b))
  const copy = () => navigator.clipboard?.writeText(e.globalId).then(() => toast(t.inspect.copied), () => undefined)
  return (
    <div className="property-view">
      <dl className="props main">
        <div>
          <dt>{t.inspect.ifcClass}</dt>
          <dd>{e.ifcClass}</dd>
        </div>
        <div>
          <dt>{t.inspect.name}</dt>
          <dd title={e.name ?? ''}>{show(e.name)}</dd>
        </div>
        {e.typeName && (
          <div>
            <dt>{t.inspect.type}</dt>
            <dd title={e.typeName}>{e.typeName}</dd>
          </div>
        )}
        <div>
          <dt>{t.inspect.storey}</dt>
          <dd>{show(e.storey)}</dd>
        </div>
        <div>
          <dt>{t.inspect.globalId}</dt>
          <dd className="global-id">
            <code>{e.globalId}</code>
            <button className="icon-button small" onClick={copy} aria-label={t.inspect.copy} title={t.inspect.copy}>
              <CopyIcon />
            </button>
          </dd>
        </div>
        {fileName && (
          <div>
            <dt>{t.inspect.file}</dt>
            <dd title={fileName}>{fileName}</dd>
          </div>
        )}
      </dl>
      <details open>
        <summary>{t.inspect.attributes}</summary>
        <Rows values={e.attributes} />
      </details>
      {psets.map(([name, values], i) => (
        <details key={name} open={i < 2}>
          <summary title={name}>{name}</summary>
          <Rows values={values} />
        </details>
      ))}
    </div>
  )
}
