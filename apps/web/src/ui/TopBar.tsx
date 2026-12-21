import type { PlaceResult } from '../geo/locatieserver'
import type { BaseLayer } from '../map/createViewer'
import { t } from '../strings'
import { AddressSearch } from './AddressSearch'
import { PlusIcon } from './icons'

interface Props {
  baseLayer: BaseLayer
  onBaseLayerChange: (layer: BaseLayer) => void
  onPlaceSelect: (place: PlaceResult) => void
  onAddBuilding: () => void
}

export function TopBar({ baseLayer, onBaseLayerChange, onPlaceSelect, onAddBuilding }: Props) {
  return (
    <header className="top-bar card">
      <div className="brand">{t.appName}</div>
      <AddressSearch onSelect={onPlaceSelect} />
      <div className="spacer" />
      <div className="segmented" role="radiogroup" aria-label={t.baseLayer.label}>
        {(['map', 'aerial'] as const).map((layer) => (
          <button
            key={layer}
            role="radio"
            aria-checked={baseLayer === layer}
            className={baseLayer === layer ? 'selected' : undefined}
            onClick={() => onBaseLayerChange(layer)}
          >
            {t.baseLayer[layer]}
          </button>
        ))}
      </div>
      <button className="primary-button" onClick={onAddBuilding}>
        <PlusIcon />
        {t.addBuilding}
      </button>
    </header>
  )
}
