import { useId, useState } from 'react'
import { t } from '../strings'
import { formatNumber, parseNumber } from './numberFormat'

interface Props {
  label: string
  title?: string
  value: number
  decimals: number
  min: number
  max: number
  /** Called on every keystroke that gives a valid number in range, so the model moves at once. */
  onChange: (value: number) => void
}

/** Number input that shows the live value, but keeps what the user types while focused. */
export function NumberField({ label, title, value, decimals, min, max, onChange }: Props) {
  const id = useId()
  const [editing, setEditing] = useState<string>()
  const parsed = editing === undefined ? value : parseNumber(editing)
  const invalid = parsed === undefined || parsed < min || parsed > max

  return (
    <label className="field" htmlFor={id} title={title}>
      <span>{label}</span>
      <input
        id={id}
        className={invalid ? 'text-input invalid' : 'text-input'}
        inputMode="decimal"
        autoComplete="off"
        aria-invalid={invalid}
        value={editing ?? formatNumber(value, decimals)}
        onFocus={(e) => {
          setEditing(formatNumber(value, decimals))
          e.target.select()
        }}
        onChange={(e) => {
          setEditing(e.target.value)
          const v = parseNumber(e.target.value)
          if (v !== undefined && v >= min && v <= max) onChange(v)
        }}
        onBlur={() => setEditing(undefined)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setEditing(undefined)
            ;(e.target as HTMLInputElement).blur()
            e.stopPropagation()
          }
        }}
      />
      {invalid && editing !== undefined && <small className="error-text">{t.placement.invalid}</small>}
    </label>
  )
}
