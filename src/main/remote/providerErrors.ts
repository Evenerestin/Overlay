import type { GifProviderId } from '../../shared/types'

/** An error whose message is safe to show to the user (Polish, never contains the key or URL). */
export class ProviderError extends Error {
  override name = 'ProviderError'
}

const label = (provider: GifProviderId): string => provider.toUpperCase()

export const missingKeyError = (provider: GifProviderId): ProviderError =>
  new ProviderError(`Brak klucza API ${label(provider)} — dodaj go w Ustawieniach.`)

export const invalidKeyError = (provider: GifProviderId): ProviderError =>
  new ProviderError(`Nieprawidłowy klucz API ${label(provider)}.`)

export const rateLimitError = (provider: GifProviderId): ProviderError =>
  new ProviderError(`Przekroczono limit zapytań ${label(provider)} — spróbuj za chwilę.`)

export const connectionError = (provider: GifProviderId): ProviderError =>
  new ProviderError(`Nie udało się połączyć z ${label(provider)}.`)

export function statusError(provider: GifProviderId, status: number): ProviderError {
  if (status === 401 || status === 403) return invalidKeyError(provider)
  if (status === 429) return rateLimitError(provider)
  return connectionError(provider)
}
