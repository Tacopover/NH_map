import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Needs network access to PDOK (api.pdok.nl, service.pdok.nl) and the API on port 8000.

type Win = {
  nhMap: { viewer: { scene: { cartesianToCanvasCoordinates(p: unknown): { x: number; y: number } } } }
  nhPlacement?: { entities: Record<string, { position: { getValue(): unknown } }> }
}

const fields = (page: Page) => page.locator('.coord-grid input')
const num = async (page: Page, i: number) => Number((await fields(page).nth(i).inputValue()).replace(',', '.'))

test('a building can be moved by typing, dragging and reset to its georeference', async ({ page, request }) => {
  test.setTimeout(240_000)
  // A georeferenced building with a unique name, made through the API.
  const name = `E2E placement ${Date.now()}`
  const building = await (await request.post('/api/buildings', { data: { name } })).json()
  await request.post(`/api/buildings/${building.id}/models`, {
    multipart: {
      files: { name: 'Testgebouw_ARCH.ifc', mimeType: 'application/octet-stream', buffer: readFileSync('e2e/fixtures/Testgebouw_ARCH.ifc') },
    },
  })
  await expect
    .poll(async () => (await (await request.get(`/api/buildings/${building.id}`)).json()).status, { timeout: 120_000 })
    .toBe('placed')

  try {
    await page.goto('/')
    await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
    await page.locator('.building-list .row', { hasText: name }).click()
    await expect(page.locator('.side-panel')).toContainText('Placed from IfcMapConversion')
    await page.getByRole('button', { name: 'Move / place' }).click()
    await page.waitForFunction(() => (window as unknown as Win).nhPlacement, null, { timeout: 30_000 })

    // The fields show the georeferenced placement (see the fixture's IfcMapConversion).
    const x0 = await num(page, 0)
    expect(x0).toBeGreaterThan(120_400)
    expect(x0).toBeLessThan(120_600)
    expect(await num(page, 3)).toBeCloseTo(-30, 1)

    // Dragging the move grip changes the coordinates too.
    await page.waitForTimeout(3000) // camera flight to the building
    const [gx, gy] = await page.evaluate(() => {
      const w = window as unknown as Win
      const p = w.nhMap.viewer.scene.cartesianToCanvasCoordinates(w.nhPlacement!.entities.grip.position.getValue())
      return [p.x, p.y]
    })
    const before = [await num(page, 0), await num(page, 1)]
    await page.mouse.move(gx, gy)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(gx + 10 * i, gy + 4 * i)
    await page.mouse.up()
    const after = [await num(page, 0), await num(page, 1)]
    expect(Math.hypot(after[0] - before[0], after[1] - before[1])).toBeGreaterThan(0.5)

    // Typing moves the model at once.
    await fields(page).nth(0).fill(String(after[0] + 25).replace('.', ','))
    await fields(page).nth(0).press('Enter')
    expect(await num(page, 0)).toBeCloseTo(after[0] + 25, 2)

    // Arrow keys nudge by 10 cm.
    await page.locator('.placement-panel h2').click()
    const beforeKey = [await num(page, 0), await num(page, 1)]
    await page.keyboard.press('ArrowUp')
    const afterKey = [await num(page, 0), await num(page, 1)]
    expect(Math.hypot(afterKey[0] - beforeKey[0], afterKey[1] - beforeKey[1])).toBeCloseTo(0.1, 1)

    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('.placement-panel')).toHaveCount(0)
    let saved = (await (await request.get(`/api/buildings/${building.id}`)).json()).placement
    expect(saved.source).toBe('manual')
    expect(saved.rdX).toBeCloseTo(afterKey[0], 1)

    // Reset to the IFC georeference and save: back where the IFC says, source restored.
    await page.getByRole('button', { name: 'Move / place' }).click()
    await page.getByRole('button', { name: 'Reset to IFC georeference' }).click()
    expect(await num(page, 0)).toBeCloseTo(x0, 2)
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.locator('.placement-panel')).toHaveCount(0)
    saved = (await (await request.get(`/api/buildings/${building.id}`)).json()).placement
    expect(saved.source).toBe('map_conversion')
    expect(saved.rdX).toBeCloseTo(x0, 2)
  } finally {
    await request.delete(`/api/buildings/${building.id}`)
  }
})

test('cancel puts the building back', async ({ page }) => {
  await page.route('**/api/buildings', (route) =>
    route.fulfill({
      json: [
        {
          id: 'b1',
          name: 'Mock building',
          status: 'needs_placement',
          fileCount: 1,
          placement: null,
          layers: [{ id: 'm1', fileName: 'a.ifc', status: 'done', discipline: null, tilesetUrl: '/missing/tileset.json', offset: { x: 0, y: 0, z: 0, rotationDeg: 0 }, footprint: [[0, 0], [10, 0], [10, 10], [0, 10]] }],
        },
      ],
    }),
  )
  await page.route('**/api/buildings/b1', (route) => route.fulfill({ json: { models: [] } }))
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.locator('.building-list .row', { hasText: 'Mock building' }).click()
  await expect(page.locator('.side-panel')).toContainText('No usable georeferencing')
  await page.getByRole('button', { name: 'Place on map' }).click()
  await expect(page.getByRole('heading', { name: 'Place building' })).toBeVisible()
  await expect(fields(page)).toHaveCount(4, { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Reset to IFC georeference' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('.placement-panel')).toHaveCount(0)
  await expect(page.locator('.side-panel')).toContainText('Mock building')
})
