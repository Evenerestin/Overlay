import { safeStorage } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getApiKey, hasApiKey, setApiKey } from './apiKeyStore'

const storeData = new Map<string, unknown>()
vi.mock('electron-store', () => ({
  default: class {
    get(k: string) {
      return storeData.get(k)
    }
    set(k: string, v: unknown) {
      storeData.set(k, v)
    }
    delete(k: string) {
      storeData.delete(k)
    }
  }
}))

const ss = safeStorage as unknown as { isEncryptionAvailable: ReturnType<typeof vi.fn> }

describe('apiKeyStore', () => {
  beforeEach(() => {
    storeData.clear()
    ss.isEncryptionAvailable.mockReturnValue(true)
  })

  it('throws and stores nothing when encryption is unavailable', () => {
    ss.isEncryptionAvailable.mockReturnValue(false)
    expect(() => setApiKey('sk-ant-x')).toThrow(/Szyfrowanie/)
    expect(storeData.size).toBe(0)
  })

  it('round-trips the key without storing plaintext', () => {
    setApiKey('  sk-ant-secret ')
    expect(JSON.stringify([...storeData.values()])).not.toContain('sk-ant-secret')
    expect(getApiKey()).toBe('sk-ant-secret')
    expect(hasApiKey()).toBe(true)
  })

  it('set(null) clears the key', () => {
    setApiKey('sk-ant-secret')
    setApiKey(null)
    expect(getApiKey()).toBeNull()
    expect(hasApiKey()).toBe(false)
  })
})
