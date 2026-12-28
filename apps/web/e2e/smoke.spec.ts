import { expect, test } from '@playwright/test'

// Needs network access to PDOK (api.pdok.nl, service.pdok.nl).

test('map loads with the UI shell and no errors', async ({ page }) => {
  await page.route('**/api/buildings', (route) => route.fulfill({ json: [] }))
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.locator('.top-bar')).toBeVisible()
  await expect(page.getByText('No buildings yet')).toBeVisible()
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  expect(errors).toEqual([])
})

test('address search flies to the result', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.getByRole('combobox').fill('Damrak 1 Amsterdam')
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(3000)
  const [lon, lat] = await page.evaluate(() => {
    const c = (window as never as { nhMap: { viewer: { camera: { positionCartographic: { longitude: number; latitude: number } } } } }).nhMap.viewer.camera.positionCartographic
    return [(c.longitude * 180) / Math.PI, (c.latitude * 180) / Math.PI]
  })
  expect(lon).toBeGreaterThan(4.85)
  expect(lon).toBeLessThan(4.95)
  expect(lat).toBeGreaterThan(52.33)
  expect(lat).toBeLessThan(52.4)
})

test('map stops drawing once it has loaded after a move', async ({ page }) => {
  await page.route('**/api/buildings', (route) => route.fulfill({ json: [] }))
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.getByRole('combobox').fill('Damrak 1 Amsterdam')
  await page.getByRole('option').first().waitFor()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(4000)
  await page.mouse.move(900, 500)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(900 - i * 15, 500 - i * 5)
  await page.mouse.up()
  await page.evaluate(() => {
    const w = window as never as { frames: number; nhMap: { viewer: { scene: { postRender: { addEventListener: (cb: () => void) => void } } } } }
    w.frames = 0
    w.nhMap.viewer.scene.postRender.addEventListener(() => w.frames++)
  })
  // Two quiet seconds in a row: no frames drawn at all.
  await expect
    .poll(
      async () => {
        await page.evaluate(() => ((window as never as { frames: number }).frames = 0))
        await page.waitForTimeout(2000)
        return page.evaluate(() => (window as never as { frames: number }).frames)
      },
      { timeout: 60_000 },
    )
    .toBe(0)
})

test('base layer toggle switches to aerial', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.getByRole('radio', { name: 'Aerial' }).click()
  await expect(page.getByRole('radio', { name: 'Aerial' })).toHaveAttribute('aria-checked', 'true')
})

test('uploading a georeferenced IFC puts the building on the map', async ({ page, request }) => {
  test.setTimeout(180_000)
  const before = new Set((await (await request.get('/api/buildings')).json()).map((b: { id: string }) => b.id))
  try {
    await uploadAndGoTo(page)
  } finally {
    // Remove the building this test made, so runs don't pile up copies. Other tests
    // running alongside use their own names.
    for (const b of (await (await request.get('/api/buildings')).json()) as { id: string; name: string }[]) {
      if (!before.has(b.id) && b.name === 'Testgebouw Museumplein') await request.delete(`/api/buildings/${b.id}`)
    }
  }
})

async function uploadAndGoTo(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.getByRole('button', { name: 'Add building' }).first().click()
  await page.locator('.dialog input[type=file]').setInputFiles('e2e/fixtures/Testgebouw_ARCH.ifc')
  await page.getByRole('button', { name: 'Upload 1 file' }).click()
  const row = page.locator('.file-row')
  await expect(row).toContainText('Ready', { timeout: 120_000 })
  await expect(row).toContainText('Georeferenced (IfcMapConversion)')
  await expect(row).toContainText('Architecture')
  await expect(page.locator('#upload-title')).toHaveText('Testgebouw Museumplein')
  await page.getByRole('button', { name: 'Go to building' }).click()
  await expect(page.locator('.building-list .row.selected')).toContainText('Testgebouw Museumplein')
  // The camera flies to Museumplein
  await page.waitForTimeout(4000)
  const [lon, lat] = await page.evaluate(() => {
    const c = (window as never as { nhMap: { viewer: { camera: { positionCartographic: { longitude: number; latitude: number } } } } }).nhMap.viewer.camera.positionCartographic
    return [(c.longitude * 180) / Math.PI, (c.latitude * 180) / Math.PI]
  })
  expect(Math.abs(lon - 4.8805)).toBeLessThan(0.01)
  expect(Math.abs(lat - 52.3577)).toBeLessThan(0.01)
}
