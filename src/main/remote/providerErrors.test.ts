import { describe, expect, it } from 'vitest'
import {
  connectionError,
  invalidKeyError,
  missingKeyError,
  ProviderError,
  rateLimitError,
  statusError
} from './providerErrors'

describe('provider errors', () => {
  it('uses the Polish messages with the provider name', () => {
    expect(missingKeyError('klipy').message).toBe(
      'Brak klucza API KLIPY — dodaj go w Ustawieniach.'
    )
    expect(invalidKeyError('giphy').message).toBe('Nieprawidłowy klucz API GIPHY.')
    expect(rateLimitError('klipy').message).toBe(
      'Przekroczono limit zapytań KLIPY — spróbuj za chwilę.'
    )
    expect(connectionError('giphy').message).toBe('Nie udało się połączyć z GIPHY.')
    expect(connectionError('giphy')).toBeInstanceOf(ProviderError)
  })

  it('maps HTTP statuses', () => {
    expect(statusError('klipy', 401).message).toBe(invalidKeyError('klipy').message)
    expect(statusError('klipy', 403).message).toBe(invalidKeyError('klipy').message)
    expect(statusError('klipy', 429).message).toBe(rateLimitError('klipy').message)
    expect(statusError('klipy', 500).message).toBe(connectionError('klipy').message)
  })
})
