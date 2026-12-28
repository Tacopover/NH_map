import { Matrix4, Vector3 } from 'three'
import { expect, test } from 'vitest'
import { filePlacement, localToRd } from '../geo/transforms'
import { fileTransform } from './fileTransform'

const origin: [number, number, number] = [100, 200, 5]
const none = { x: 0, y: 0, z: 0, rotationDeg: 0 }

/** An IFC point (z up) as the viewer file holds it before its coordination matrix. */
const viewerPoint = (x: number, y: number, z: number) => new Vector3(x, z, -y)

function expectAt(v: Vector3, x: number, y: number, z: number) {
  expect(v.x).toBeCloseTo(x, 6)
  expect(v.y).toBeCloseTo(y, 6)
  expect(v.z).toBeCloseTo(z, 6)
}

test('the building origin is the centre of the scene, up is y and north is -z', () => {
  const m = fileTransform(new Matrix4(), origin, none)
  expectAt(viewerPoint(100, 200, 5).applyMatrix4(m), 0, 0, 0)
  expectAt(viewerPoint(101, 202, 8).applyMatrix4(m), 1, 3, -2)
})

test('a nudged file lands where the map puts it', () => {
  const offset = { x: 3, y: -2, z: 1, rotationDeg: 30 }
  const m = fileTransform(new Matrix4(), origin, offset)
  const v = viewerPoint(110, 204, 5).applyMatrix4(m)
  // The same local point (10, 4) through the map's own maths, for an unrotated building at 0,0.
  const [x, y] = localToRd(filePlacement({ rdX: 0, rdY: 0, napZ: 0, rotationDeg: 0 }, offset), 10, 4)
  expectAt(v, x, 1, -y)
})

test('the move to local coordinates of the file is undone first', () => {
  const m = fileTransform(new Matrix4().makeTranslation(1, 2, 3), [0, 0, 0], none)
  expectAt(new Vector3(0, 0, 0).applyMatrix4(m), -1, -2, -3)
})
