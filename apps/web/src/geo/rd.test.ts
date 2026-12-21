import { describe, expect, it } from 'vitest'
import { gridConvergenceDeg, rdToWgs84, wgs84ToRd } from './rd'

describe('RD New <-> WGS84', () => {
  it('maps the RD origin (Amersfoort, Onze Lieve Vrouwetoren) to its known position', () => {
    const [lon, lat] = rdToWgs84(155000, 463000)
    // Known WGS84 position of the RD base point: 52.15517 N, 5.38721 E (within ~1 m)
    expect(lat).toBeCloseTo(52.15517, 4)
    expect(lon).toBeCloseTo(5.38721, 4)
  })

  it('round-trips a point in Amsterdam to within a millimetre', () => {
    const rd = { x: 121400, y: 487400 }
    const [lon, lat] = rdToWgs84(rd.x, rd.y)
    const back = wgs84ToRd(lon, lat)
    expect(back.x).toBeCloseTo(rd.x, 3)
    expect(back.y).toBeCloseTo(rd.y, 3)
  })

  it('has zero grid convergence on the central meridian and some west of it', () => {
    expect(gridConvergenceDeg(155000, 463000)).toBeCloseTo(0, 2)
    // Amsterdam lies west of Amersfoort, so grid north points slightly west of true north
    const amsterdam = gridConvergenceDeg(121400, 487400)
    expect(amsterdam).toBeLessThan(0)
    expect(amsterdam).toBeGreaterThan(-1)
  })
})
