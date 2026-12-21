/**
 * Spike B (temporary): load the converted Duplex sample at Museumplein and report clicks.
 * Open http://localhost:5173/?spike=1
 */
import { HeadingPitchRange, Matrix4 } from 'cesium'
import type { MapHandles } from './map/createViewer'
import { addModelTileset } from './map/buildingsLayer'
import { onElementClick, type PickedElement } from './map/picking'
import { wgs84ToRd } from './geo/rd'

export async function runSpike({ viewer }: MapHandles) {
  const rd = wgs84ToRd(4.8805, 52.3577) // lawn on Museumplein
  const placement = { rdX: rd.x, rdY: rd.y, napZ: 0.4, rotationDeg: 30 }
  const arch = await addModelTileset(viewer, '/spike/duplex-arch/tileset.json', placement)
  const mep = await addModelTileset(viewer, '/spike/duplex-mep/tileset.json', placement)
  viewer.camera.viewBoundingSphere(arch.boundingSphere, new HeadingPitchRange(0.3, -0.45, 55))
  viewer.camera.lookAtTransform(Matrix4.IDENTITY)
  const out = document.createElement('pre')
  out.id = 'spike-output'
  out.style.cssText = 'position:absolute;top:8px;left:8px;background:#fff;padding:8px;margin:0;z-index:10'
  out.textContent = 'click an element'
  document.body.appendChild(out)
  onElementClick(viewer, (p: PickedElement | null) => {
    out.textContent = p ? `${p.ifcClass}\n${p.globalId}\n${p.name}` : 'nothing picked'
  })
  const result = { arch, mep, placement }
  ;(window as unknown as { spike: typeof result }).spike = result
  return result
}
