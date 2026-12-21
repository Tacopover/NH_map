import { useEffect, useRef } from 'react'
import type { MapHandles } from './createViewer'
import { createViewer } from './createViewer'

interface Props {
  onReady: (handles: MapHandles) => void
  onError: (error: unknown) => void
}

export function MapView({ onReady, onError }: Props) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let handles: MapHandles | undefined
    let cancelled = false
    createViewer(container.current!)
      .then((h) => {
        if (cancelled) {
          h.viewer.destroy()
          return
        }
        handles = h
        // Exposed for debugging and end-to-end tests.
        ;(window as unknown as { nhMap: MapHandles }).nhMap = h
        onReady(h)
      })
      .catch((e) => !cancelled && onError(e))
    return () => {
      cancelled = true
      handles?.viewer.destroy()
    }
  }, [onReady, onError])

  return <div ref={container} className="map-view" />
}
