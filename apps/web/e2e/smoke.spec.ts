import { expect, test } from '@playwright/test'

// Needs network access to PDOK (api.pdok.nl, service.pdok.nl).

test('map loads with the UI shell and no errors', async ({ page }) => {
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

test('base layer toggle switches to aerial', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => 'nhMap' in window, null, { timeout: 60_000 })
  await page.getByRole('radio', { name: 'Aerial' }).click()
  await expect(page.getByRole('radio', { name: 'Aerial' })).toHaveAttribute('aria-checked', 'true')
})
