import { safeStorage } from 'electron'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getApiKey,
  getSecret,
  hasApiKey,
  hasSecret,
  type SecretName,
  setApiKey,
  setSecret
} from './apiKeyStore'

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

const NAMES: SecretName[] = ['anthropic', 'klipy', 'giphy']

describe('apiKeyStore', () => {
  beforeEach(() => {
    storeData.clear()
    ss.isEncryptionAvailable.mockReturnValue(true)
  })

  it('throws and stores nothing when encryption is unavailable', () => {
    ss.isEncryptionAvailable.mockReturnValue(false)
    expect(() => setApiKey('sk-ant-x')).toThrow(/Szyfrowanie/)
    for (const name of NAMES) expect(() => setSecret(name, 'x')).toThrow(/Szyfrowanie/)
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

  it('round-trips each secret independently without storing plaintext', () => {
    for (const name of NAMES) setSecret(name, ` ${name}-value `)
    for (const name of NAMES) {
      expect(getSecret(name)).toBe(`${name}-value`)
      expect(hasSecret(name)).toBe(true)
    }
    expect(JSON.stringify([...storeData.values()])).not.toContain('-value')
    expect([...storeData.keys()].sort()).toEqual([
      'anthropicApiKeyEnc',
      'giphyApiKeyEnc',
      'klipyApiKeyEnc'
    ])
  })

  it('clearing one secret leaves the others', () => {
    for (const name of NAMES) setSecret(name, `${name}-value`)
    setSecret('klipy', null)
    expect(getSecret('klipy')).toBeNull()
    expect(hasSecret('klipy')).toBe(false)
    expect(getSecret('anthropic')).toBe('anthropic-value')
    expect(getSecret('giphy')).toBe('giphy-value')
  })

  it('reads an anthropic key stored under the legacy storage key', () => {
    storeData.set('anthropicApiKeyEnc', safeStorage.encryptString('sk-ant-old').toString('base64'))
    expect(getApiKey()).toBe('sk-ant-old')
    expect(getSecret('anthropic')).toBe('sk-ant-old')
  })
})
