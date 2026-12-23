import fs from 'fs'
import os from 'os'
import path from 'path'
import { vi } from 'vitest'

const testUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-test-'))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      const dir = path.join(testUserDataDir, name)
      fs.mkdirSync(dir, { recursive: true })
      return dir
    },
    isPackaged: false
  },
  session: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: class {}
}))
