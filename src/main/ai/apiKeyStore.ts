import { safeStorage } from 'electron'
import Store from 'electron-store'

export type SecretName = 'anthropic' | 'klipy' | 'giphy'

/** `anthropicApiKeyEnc` predates the other secrets; renaming it would lose stored keys. */
const STORE_KEYS: Record<SecretName, string> = {
  anthropic: 'anthropicApiKeyEnc',
  klipy: 'klipyApiKeyEnc',
  giphy: 'giphyApiKeyEnc'
}

let store: Store<Record<string, string | null>> | null = null
function getStore(): Store<Record<string, string | null>> {
  if (!store) store = new Store<Record<string, string | null>>({ name: 'secrets' })
  return store
}

/** Encrypts the value with the OS keychain (safeStorage). Never stores plaintext. `null` clears it. */
export function setSecret(name: SecretName, value: string | null): void {
  const trimmed = value?.trim() ?? ''
  if (!trimmed) {
    getStore().delete(STORE_KEYS[name])
    return
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error(
      'Szyfrowanie systemowe jest niedostępne — nie można bezpiecznie zapisać klucza API.'
    )
  }
  getStore().set(STORE_KEYS[name], safeStorage.encryptString(trimmed).toString('base64'))
}

export function getSecret(name: SecretName): string | null {
  const enc = getStore().get(STORE_KEYS[name])
  if (!enc || !safeStorage.isEncryptionAvailable()) return null
  try {
    return safeStorage.decryptString(Buffer.from(enc, 'base64'))
  } catch {
    return null
  }
}

export function hasSecret(name: SecretName): boolean {
  return getSecret(name) !== null
}

/** The Anthropic key, used by auto-tagging. */
export function setApiKey(key: string | null): void {
  setSecret('anthropic', key)
}

export function getApiKey(): string | null {
  return getSecret('anthropic')
}

export function hasApiKey(): boolean {
  return hasSecret('anthropic')
}
