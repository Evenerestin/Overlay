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
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: (s: string) => Buffer.from(`enc:${Buffer.from(s).toString('hex')}`),
    decryptString: (b: Buffer) => Buffer.from(b.toString().slice(4), 'hex').toString()
  },
  session: {},
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: class {}
}))
