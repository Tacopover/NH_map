import { useEffect, useRef } from 'react'
import type { MapHandles } from './createViewer'
import { createViewer } from './createViewer'

interface Props {
  onReady?: (handles: MapHandles) => void
}

export function MapView({ onReady }: Props) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let handles: MapHandles | undefined
    let cancelled = false
    createViewer(container.current!).then((h) => {
      if (cancelled) {
        h.viewer.destroy()
        return
      }
      handles = h
      // Exposed for debugging and end-to-end tests.
      ;(window as unknown as { nhMap: MapHandles }).nhMap = h
      onReady?.(h)
    })
    return () => {
      cancelled = true
      handles?.viewer.destroy()
    }
  }, [onReady])

  return <div ref={container} className="map-view" />
}
