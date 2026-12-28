import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

// Needs the API on port 8000 with the Fragments converter installed (npm install in tools/frag).

type Box = { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }
interface TestWindow {
  nhViewer: {
    files: Map<string, { model: { getMergedBox(ids: number[]): Promise<Box>; getItemsByVisibility(visible: boolean): Promise<number[]> }; tree: { ids: number[] } }>
    pick(x: number, y: number): Promise<{ modelId: string; localId: number } | undefined>
  }
}

test('detail viewer: files line up, tree, properties, isolate and hide', async ({ page, request }) => {
  const name = `E2E viewer ${Date.now()}`
  const building = await (await request.post('/api/buildings', { data: { name } })).json()
  const buffer = readFileSync('e2e/fixtures/Testgebouw_ARCH.ifc')
  const loadBuilding = async () => (await request.get(`/api/buildings/${building.id}`)).json()
  const upload = (fileName: string) =>
    request.post(`/api/buildings/${building.id}/models`, {
      multipart: { files: { name: fileName, mimeType: 'application/octet-stream', buffer } },
    })
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))

  try {
    await upload('First_ARCH.ifc')
    await upload('Second_MEP.ifc')
    await expect
      .poll(async () => (await loadBuilding()).models.map((m: { status: string }) => m.status), { timeout: 90_000 })
      .toEqual(['done', 'done'])
    const [first, second] = (await loadBuilding()).models as { id: string; bounds: number[][] }[]
    const moved = await request.patch(`/api/models/${second.id}`, { data: { offset: { x: 4, y: 10, z: 1, rotationDeg: 0 } } })
    expect(moved.ok()).toBe(true)

    await page.goto(`/building/${building.id}/viewer`)
    await expect(page.locator('.viewer-bar h1')).toHaveText(name)
    const tree = page.locator('.model-tree')
    const storeys = tree.locator('.tree-label', { hasText: 'Ground floor' })
    await expect(storeys).toHaveCount(2, { timeout: 40_000 })
    await expect(page.locator('.loading-bar')).toHaveAttribute('aria-busy', 'false')

    // The moved file sits next to the first one by exactly its saved offset; north is -z.
    const boxes = await page.evaluate(async () => {
      const out: Record<string, Box> = {}
      for (const [id, f] of (window as unknown as TestWindow).nhViewer.files) out[id] = await f.model.getMergedBox(f.tree.ids)
      return out
    })
    const [a, b] = [boxes[first.id], boxes[second.id]]
    expect(b.min.x - a.min.x).toBeCloseTo(4, 2)
    expect(b.min.y - a.min.y).toBeCloseTo(1, 2)
    expect(b.min.z - a.min.z).toBeCloseTo(-10, 2)
    // And the first one is where the map has it, relative to the building origin.
    const [lo, hi] = first.bounds
    expect(a.min.x).toBeCloseTo(lo[0], 2)
    expect(a.max.y).toBeCloseTo(hi[2], 2)
    expect(a.min.z).toBeCloseTo(-hi[1], 2)

    // Select a storey in the tree and isolate it.
    const panel = page.locator('.viewer-side.right')
    await storeys.first().click()
    await expect(panel).toContainText('IfcBuildingStorey')
    await expect(panel).toContainText('2 elements selected')
    await page.getByRole('button', { name: 'Isolate' }).click()
    const visible = () =>
      page.evaluate(async () => {
        const files = [...(window as unknown as TestWindow).nhViewer.files.values()]
        return Promise.all(
          files.map(async (f) => {
            const ids = new Set(await f.model.getItemsByVisibility(true))
            return f.tree.ids.filter((id) => ids.has(id)).length
          }),
        )
      })
    await expect.poll(async () => (await visible()).sort()).toEqual([0, 2])

    // Click an element in the 3D view: properties, and the tree opens at it.
    await page.keyboard.press('Escape')
    await expect(panel).toContainText('Click an element')
    let spot: [number, number] | undefined
    await expect
      .poll(async () => {
        spot = await page.evaluate(async () => {
          const r = document.querySelector('.viewer-canvas')!.getBoundingClientRect()
          for (let dy = 0; dy <= 200; dy += 20)
            for (const y of [r.top + r.height / 2 + dy, r.top + r.height / 2 - dy])
              for (let x = r.left + 100; x < r.right - 100; x += 60)
                if (await (window as unknown as TestWindow).nhViewer.pick(x, y)) return [x, y] as [number, number]
        })
        return spot
      })
      .toBeTruthy()
    await page.mouse.click(...spot!)
    await expect(panel.locator('.props.main')).toContainText('IfcWall', { timeout: 15_000 })
    await expect(panel.locator('.props.main')).toContainText('First_ARCH.ifc')
    await expect(tree.locator('.tree-row.selected')).toBeVisible()

    // Show all, then switch off a file: its selection goes too, and it can't be clicked.
    await page.getByRole('button', { name: 'Show all' }).click()
    await expect.poll(visible).toEqual([2, 2])
    await page.getByRole('checkbox', { name: 'Show First_ARCH.ifc' }).uncheck()
    await expect(panel).toContainText('Click an element')
    const hit = await page.evaluate(([x, y]) => (window as unknown as TestWindow).nhViewer.pick(x, y), spot!)
    expect(hit?.modelId).not.toBe(first.id)

    // Back to the map, with this building selected.
    await page.getByRole('link', { name: 'Map', exact: true }).click()
    await expect(page.locator('.info-card h2')).toHaveText(name, { timeout: 40_000 })
    await expect(page.getByRole('link', { name: 'Open in viewer' })).toHaveAttribute('href', `/building/${building.id}/viewer`)
    expect(errors).toEqual([])
  } finally {
    await request.delete(`/api/buildings/${building.id}`)
  }
})

test('detail viewer: unknown building', async ({ page }) => {
  await page.goto('/building/doesnotexist/viewer')
  await expect(page.locator('.viewer-message')).toContainText('does not exist')
  await expect(page.getByRole('link', { name: 'Map', exact: true })).toHaveAttribute('href', '/')
})
