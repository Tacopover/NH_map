import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Needs network access to PDOK (api.pdok.nl, service.pdok.nl) and the API on port 8000.

/** Find a screen point where an element of the inspected building is drawn. */
async function findElementOnScreen(page: Page, buildingId: string): Promise<[number, number] | undefined> {
  return page.evaluate((buildingId) => {
    type Picked = { hasProperty?: (n: string) => boolean; tileset?: unknown } | undefined
    type Pt = { x: number; y: number }
    const w = window as unknown as {
      nhMap: { viewer: { scene: { pick(p: Pt): Picked; cartesianToCanvasCoordinates(c: unknown): Pt } } }
      nhBuildings: {
        boundingSphere(id: string): { center: unknown; radius: number }
        lookup(ts: unknown): { buildingId: string } | undefined
      }
    }
    const { scene } = w.nhMap.viewer
    const sphere = w.nhBuildings.boundingSphere(buildingId)
    const c = scene.cartesianToCanvasCoordinates(sphere.center)
    // Search a box around the building's centre on screen, nearest points first.
    const points: Pt[] = []
    for (let dy = -120; dy <= 120; dy += 8) for (let dx = -160; dx <= 160; dx += 8) points.push({ x: c.x + dx, y: c.y + dy })
    points.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))
    for (const p of points.slice(0, 250)) {
      const picked = scene.pick(p)
      if (picked?.hasProperty?.('globalId') && w.nhBuildings.lookup(picked.tileset)?.buildingId === buildingId) return [p.x, p.y] as [number, number]
    }
    return undefined
  }, buildingId)
}

test('info card, inspect mode and element properties', async ({ page, request }) => {
  test.setTimeout(240_000)
  const name = `E2E inspect ${Date.now()}`
  const building = await (await request.post('/api/buildings', { data: { name } })).json()
  await request.post(`/api/buildings/${building.id}/models`, {
    multipart: {
      files: { name: 'Testgebouw_ARCH.ifc', mimeType: 'application/octet-stream', buffer: readFileSync('e2e/fixtures/Testgebouw_ARCH.ifc') },
    },
  })
  await expect
    .poll(async () => (await (await request.get(`/api/buildings/${building.id}`)).json()).status, { timeout: 120_000 })
    .toBe('placed')
  // Move it away from other copies of this fixture that earlier runs may have left there.
  const placed = (await (await request.get(`/api/buildings/${building.id}`)).json()).placement
  await request.patch(`/api/buildings/${building.id}`, {
    data: { placement: { rdX: placed.rdX + 150, rdY: placed.rdY - 150, napZ: placed.napZ, rotationDeg: placed.rotationDeg } },
  })

  try {
    await page.goto('/')
    await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
    await page.locator('.building-list .row', { hasText: name }).click()

    // Info card: address from PDOK, facts and files.
    const card = page.locator('.info-card')
    await expect(card).toContainText('Amsterdam', { timeout: 20_000 })
    await expect(card.locator('.facts')).toContainText('Storeys1')
    await expect(card.locator('.facts')).toContainText('Elements2')
    await expect(card).toContainText('Testgebouw_ARCH.ifc')
    await expect(card).toContainText('Architecture')

    // Rename from the card.
    await card.getByRole('button', { name: 'Rename' }).click()
    await card.getByRole('textbox', { name: 'Rename' }).fill(`${name} renamed`)
    await page.keyboard.press('Enter')
    await expect(card.locator('h2')).toHaveText(`${name} renamed`)
    await expect(page.locator('.building-list .row.selected')).toContainText(`${name} renamed`, { timeout: 15_000 })

    // Zoom in: inspect panel; click an element and see its properties.
    await card.getByRole('button', { name: 'Zoom in' }).click()
    const panel = page.locator('.inspect-panel')
    await expect(panel).toBeVisible()
    await page.waitForTimeout(4000) // camera flight and full model
    let spot: [number, number] | undefined
    await expect.poll(async () => (spot = await findElementOnScreen(page, building.id)), { timeout: 30_000 }).toBeTruthy()
    await page.mouse.click(spot![0], spot![1])
    await expect(page.getByRole('tab', { name: 'Properties' })).toHaveAttribute('aria-selected', 'true')
    await expect(panel.locator('.props.main')).toContainText('IfcWall', { timeout: 15_000 })
    await expect(panel.locator('.props.main')).toContainText('Ground floor')

    // Files tab: hide the file.
    await page.getByRole('tab', { name: 'Files' }).click()
    await panel.getByRole('checkbox', { name: 'Show Testgebouw_ARCH.ifc' }).uncheck()
    expect(await page.evaluate(() => (window as unknown as { nhBuildings: { hiddenFiles: Set<string> } }).nhBuildings.hiddenFiles.size)).toBe(1)

    // See-through ground on, then Esc twice: clear the element, then back to the card.
    await panel.getByRole('checkbox', { name: 'See-through ground' }).check()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(card).toBeVisible()
    const state = await page.evaluate(() => {
      const w = window as unknown as {
        nhBuildings: { hiddenFiles: Set<string> }
        nhMap: { viewer: { scene: { globe: { translucency: { enabled: boolean } } } } }
      }
      return [w.nhBuildings.hiddenFiles.size, w.nhMap.viewer.scene.globe.translucency.enabled]
    })
    expect(state).toEqual([0, false])

    // "Add files" opens the upload dialog for this building.
    await card.getByRole('button', { name: 'Add files' }).click()
    await expect(page.locator('.dialog select')).toHaveValue(building.id)
  } finally {
    await request.delete(`/api/buildings/${building.id}`)
  }
})
