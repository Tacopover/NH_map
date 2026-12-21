import { useEffect, useRef, useState } from 'react'
import { searchPlaces, type PlaceResult } from '../geo/locatieserver'
import { t } from '../strings'
import { SearchIcon } from './icons'
import { useToast } from './toastContext'

const MIN_QUERY = 3

interface Props {
  onSelect: (place: PlaceResult) => void
}

/** Address search with autocomplete (PDOK Locatieserver), limited to Noord-Holland. */
export function AddressSearch({ onSelect }: Props) {
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<PlaceResult[]>([])
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [searched, setSearched] = useState(false)
  const toast = useToast()
  const skipNext = useRef(false)

  useEffect(() => {
    if (skipNext.current) {
      skipNext.current = false
      return
    }
    if (query.trim().length < MIN_QUERY) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchPlaces(query.trim(), controller.signal)
        .then((r) => {
          setResults(r)
          setActive(0)
          setOpen(true)
          setSearched(true)
        })
        .catch((e) => {
          if (e.name !== 'AbortError') toast(t.search.failed, 'error')
        })
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, toast])

  // Results of an older, longer query are not shown once the text gets too short.
  const hasQuery = query.trim().length >= MIN_QUERY
  const shown = hasQuery ? results : []

  const choose = (place: PlaceResult) => {
    skipNext.current = true
    setQuery(place.label)
    setOpen(false)
    onSelect(place)
  }

  return (
    <div className="search" onBlur={() => setTimeout(() => setOpen(false), 150)}>
      <SearchIcon />
      <input
        type="search"
        value={query}
        placeholder={t.search.placeholder}
        aria-label={t.search.placeholder}
        aria-expanded={open}
        aria-controls="search-results"
        role="combobox"
        onChange={(e) => setQuery(e.target.value)}
        onFocus={() => shown.length && setOpen(true)}
        onKeyDown={(e) => {
          if (!open || !shown.length) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setActive((i) => (i + 1) % shown.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setActive((i) => (i - 1 + shown.length) % shown.length)
          } else if (e.key === 'Enter') {
            choose(shown[active])
          } else if (e.key === 'Escape') {
            setOpen(false)
          }
        }}
      />
      {open && hasQuery && (
        <ul className="search-results card" id="search-results" role="listbox">
          {shown.map((r, i) => (
            <li
              key={r.id}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => {
                e.preventDefault()
                choose(r)
              }}
              onMouseEnter={() => setActive(i)}
            >
              {r.label}
            </li>
          ))}
          {searched && !shown.length && <li className="muted">{t.search.noResults}</li>}
        </ul>
      )}
    </div>
  )
}
