import { safeStorage } from 'electron'
import Store from 'electron-store'

const STORE_KEY = 'anthropicApiKeyEnc'

let store: Store<Record<string, string | null>> | null = null
function getStore(): Store<Record<string, string | null>> {
  if (!store) store = new Store<Record<string, string | null>>({ name: 'secrets' })
  return store
}

/** Encrypts the key with the OS keychain (safeStorage). Never stores plaintext. `null` clears it. */
export function setApiKey(key: string | null): void {
  const trimmed = key?.trim() ?? ''
  if (!trimmed) {
    getStore().delete(STORE_KEY)
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'Szyfrowanie systemowe jest niedostępne — nie można bezpiecznie zapisać klucza API.'
    )
  }
  getStore().set(STORE_KEY, safeStorage.encryptString(trimmed).toString('base64'))
}

export function getApiKey(): string | null {
  const enc = getStore().get(STORE_KEY)
  if (!enc || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    return null
  }
}

export function hasApiKey(): boolean {
  return getApiKey() !== null
}
