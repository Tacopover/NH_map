import { Math as CesiumMath } from 'cesium'
import { useEffect, useState } from 'react'
import type { RdPoint } from '../geo/rd'
import { t } from '../strings'
import { CompassIcon, HomeIcon, MinusIcon, PlusIcon } from '../ui/icons'
import { flyHome, resetNorth, zoomBy } from './cameraControls'
import type { MapHandles } from './createViewer'
import { trackCursorRd } from './cursorPosition'

const fmt = new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/** Bottom-right controls: home, zoom, compass and the RD coordinate under the cursor. */
export function MapControls({ map }: { map: MapHandles }) {
  const { viewer } = map
  const [heading, setHeading] = useState(0)
  const [cursor, setCursor] = useState<RdPoint>()

  useEffect(() => {
    // Rounded to whole degrees, so moves without turning don't re-render this panel.
    const update = () => setHeading(Math.round(CesiumMath.toDegrees(viewer.camera.heading)))
    const remove = viewer.camera.changed.addEventListener(update)
    update()
    const stopCursor = trackCursorRd(viewer, setCursor)
    return () => {
      remove()
      stopCursor()
    }
  }, [viewer])

  return (
    <div className="map-controls">
      <div className="rd-readout card" aria-live="off">
        {t.controls.rd}{' '}
        {cursor ? (
          <>
            X {fmt.format(cursor.x)} · Y {fmt.format(cursor.y)}
          </>
        ) : (
          '–'
        )}
      </div>
      <div className="control-stack card">
        <button className="icon-button" onClick={() => flyHome(viewer)} aria-label={t.controls.home} title={t.controls.home}>
          <HomeIcon />
        </button>
        <button className="icon-button" onClick={() => zoomBy(viewer, 0.5)} aria-label={t.controls.zoomIn} title={t.controls.zoomIn}>
          <PlusIcon />
        </button>
        <button className="icon-button" onClick={() => zoomBy(viewer, -1)} aria-label={t.controls.zoomOut} title={t.controls.zoomOut}>
          <MinusIcon />
        </button>
        <button
          className="icon-button compass"
          onClick={() => resetNorth(viewer)}
          aria-label={t.controls.north}
          title={t.controls.north}
          style={{ transform: `rotate(${-heading}deg)` }}
        >
          <CompassIcon />
        </button>
      </div>
    </div>
  )
}
