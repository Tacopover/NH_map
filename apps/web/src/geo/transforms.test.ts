import { describe, expect, it } from 'vitest'
import { bearingDeg, convexHull, filePlacement, growConvex, localToRd, normalizeDeg, offsetFor } from './transforms'

const building = { rdX: 121000, rdY: 487000, napZ: 1, rotationDeg: 90 }

describe('file offsets', () => {
  it('turn with the building', () => {
    // 10 m along the building's own north axis; the building is turned 90° clockwise,
    // so the file ends up 10 m east.
    const f = filePlacement(building, { x: 0, y: 10, z: 0.5, rotationDeg: 2 })
    expect(f.rdX).toBeCloseTo(121010)
    expect(f.rdY).toBeCloseTo(487000)
    expect(f.napZ).toBeCloseTo(1.5)
    expect(f.rotationDeg).toBeCloseTo(92)
  })

  it('round-trip through offsetFor', () => {
    const file = { rdX: 121003.2, rdY: 486990.1, napZ: -2, rotationDeg: 75 }
    const back = filePlacement(building, offsetFor(building, file))
    expect(back.rdX).toBeCloseTo(file.rdX, 6)
    expect(back.rdY).toBeCloseTo(file.rdY, 6)
    expect(back.napZ).toBeCloseTo(file.napZ, 6)
    expect(back.rotationDeg).toBeCloseTo(file.rotationDeg, 6)
  })
})

describe('geometry helpers', () => {
  it('rotates local points clockwise into RD', () => {
    const [x, y] = localToRd({ ...building, rotationDeg: 90 }, 1, 0)
    expect(x).toBeCloseTo(121000)
    expect(y).toBeCloseTo(486999)
  })

  it('measures bearings clockwise from north', () => {
    expect(bearingDeg(0, 0, 0, 1)).toBeCloseTo(0)
    expect(bearingDeg(0, 0, 1, 0)).toBeCloseTo(90)
    expect(bearingDeg(0, 0, -1, 0)).toBeCloseTo(-90)
    expect(normalizeDeg(270)).toBe(-90)
    expect(normalizeDeg(-190)).toBe(170)
  })

  it('builds and grows a convex hull', () => {
    const hull = convexHull([[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [2, 8]])
    expect(hull).toHaveLength(4)
    const grown = growConvex(hull, 1)
    const xs = grown.map((p) => p[0])
    const ys = grown.map((p) => p[1])
    expect(Math.min(...xs)).toBeCloseTo(-1)
    expect(Math.max(...xs)).toBeCloseTo(11)
    expect(Math.min(...ys)).toBeCloseTo(-1)
    expect(Math.max(...ys)).toBeCloseTo(11)
  })
})
