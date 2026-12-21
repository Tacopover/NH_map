import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type BuildingSummary } from '../api'

const FAST_POLL_MS = 2000 // while files are processing
const SLOW_POLL_MS = 30000

/** Building list from the API, refreshed quickly while files are being processed. */
export function useBuildings(onError: (message: string) => void) {
  const [buildings, setBuildings] = useState<BuildingSummary[]>([])
  const [loaded, setLoaded] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const failed = useRef(false)
  const pollRef = useRef<() => unknown>(() => undefined)

  /** Reload the list now; resolves with the new list (or undefined when the API failed). */
  const refresh = useCallback(async (): Promise<BuildingSummary[] | undefined> => {
    clearTimeout(timer.current)
    let next = SLOW_POLL_MS
    let result: BuildingSummary[] | undefined
    try {
      const list = await api.listBuildings()
      result = list
      setBuildings(list)
      setLoaded(true)
      failed.current = false
      if (list.some((b) => b.status === 'processing')) next = FAST_POLL_MS
    } catch (e) {
      // Report once, keep trying quietly.
      if (!failed.current) onError((e as Error).message)
      failed.current = true
    }
    timer.current = setTimeout(() => pollRef.current(), next)
    return result
  }, [onError])

  useEffect(() => {
    pollRef.current = refresh
  }, [refresh])

  useEffect(() => {
    // Initial load; later loads are driven by the poll timer and by refresh() calls.
    const first = setTimeout(refresh, 0)
    return () => {
      clearTimeout(first)
      clearTimeout(timer.current)
    }
  }, [refresh])

  return { buildings, loaded, refresh }
}
