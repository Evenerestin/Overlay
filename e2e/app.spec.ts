import { _electron as electron, expect, test } from '@playwright/test'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { ElectronApplication } from 'playwright'

/**
 * Requires a production build first (`npm run build`) so `out/main/index.js`
 * exists. Not runnable in a sandbox that can't launch a real Electron GUI
 * process — run locally via `npm run test:e2e`.
 */

let electronApp: ElectronApplication
let userDataDir: string

test.beforeEach(async () => {
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-e2e-'))
  electronApp = await electron.launch({
    args: [path.join(__dirname, '..', 'out', 'main', 'index.js')],
    env: { ...process.env, OVERLAY_E2E_USER_DATA: userDataDir }
  })
})

test.afterEach(async () => {
  await electronApp?.close()
  fs.rmSync(userDataDir, { recursive: true, force: true })
})

test('launches and shows the dashboard window with the curated API bridged', async () => {
  const page = await electronApp.firstWindow()
  await page.waitForSelector('#root > :not(style)')

  const hasApi = await page.evaluate(() => typeof window.api?.folders?.getTree === 'function')
  expect(hasApi).toBe(true)
})

test('toggling the overlay from the renderer opens a second window', async () => {
  const page = await electronApp.firstWindow()
  await page.waitForSelector('#root > :not(style)')

  expect(electronApp.windows()).toHaveLength(1)

  await page.evaluate(() => window.api.overlay.toggle())
  await electronApp.waitForEvent('window', { timeout: 5000 })

  expect(electronApp.windows()).toHaveLength(2)
})
