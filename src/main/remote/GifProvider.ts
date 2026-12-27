import type { GifProviderId, RemoteGif, RemoteGifPage } from '../../shared/types'
import log from '../logger'
import {
  MAX_ID_LENGTH,
  MAX_MEDIA_URL_LENGTH,
  MAX_QUERY_LENGTH,
  MAX_REMOTE_RESPONSE_BYTES,
  MAX_TITLE_LENGTH,
  REMOTE_TIMEOUT_MS
} from './constants'
import { connectionError, missingKeyError, statusError } from './providerErrors'

export interface GifProvider {
  id: GifProviderId
  search(query: string, cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage>
  trending(cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage>
}

export interface GifProviderOptions {
  apiKey: string
  fetch?: typeof fetch
}

const MEDIA_DOMAINS: Record<GifProviderId, string> = {
  klipy: 'klipy.com',
  giphy: 'giphy.com'
}

/** Whether `url` is an https URL on the provider's own domain, safe to display or send. */
export function isAllowedMediaUrl(provider: GifProviderId, url: string): boolean {
  // The original string is what gets copied, so reject anything `new URL` would silently
  // repair (whitespace, backslashes, missing slashes) and another parser could read differently.
  if (!/^https:\/\//i.test(url) || /[\s\\]/.test(url)) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  const domain = MEDIA_DOMAINS[provider]
  return (
    parsed.protocol === 'https:' &&
    !parsed.username &&
    !parsed.password &&
    !parsed.port &&
    (parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))
  )
}

export function hasAllowedMedia(gif: RemoteGif): boolean {
  return isAllowedMediaUrl(gif.provider, gif.previewUrl) && isAllowedMediaUrl(gif.provider, gif.url)
}

/**
 * The mapped item as the renderer gets it: none if it has foreign media or an id or URL too
 * long to be sent back, otherwise with the title cut to fit.
 */
export function toListedItems(gif: RemoteGif): RemoteGif[] {
  const tooLong =
    gif.id.length > MAX_ID_LENGTH ||
    gif.url.length > MAX_MEDIA_URL_LENGTH ||
    gif.previewUrl.length > MAX_MEDIA_URL_LENGTH
  if (tooLong || !hasAllowedMedia(gif)) return []
  // The second replace drops half of a surrogate pair left at the cut.
  const title = gif.title.slice(0, MAX_TITLE_LENGTH).replace(/[\uD800-\uDBFF]$/, '')
  return [{ ...gif, title }]
}

/** Trimmed and length-capped; an empty result means "show trending". */
export function normalizeQuery(query: string): string {
  return Array.from(query.trim()).slice(0, MAX_QUERY_LENGTH).join('')
}

/**
 * GETs a provider API URL and parses the JSON body. The URL carries the API key, so it must
 * never be logged or end up in an error: failures are replaced with a ProviderError and only
 * the provider and status are logged. A caller's abort is rethrown unchanged.
 */
export async function requestJson(
  provider: GifProviderId,
  url: URL,
  options: GifProviderOptions,
  signal?: AbortSignal
): Promise<unknown> {
  if (!options.apiKey) throw missingKeyError(provider)
  const timeout = AbortSignal.timeout(REMOTE_TIMEOUT_MS)
  let status: number | undefined
  try {
    const res = await (options.fetch ?? fetch)(url, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      // A redirect could forward the key to another host.
      redirect: 'error'
    })
    status = res.status
    if (res.ok) return JSON.parse(await readCapped(res))
    await res.body?.cancel().catch(() => undefined)
  } catch (error) {
    if (signal?.aborted) throw error
    log.warn(`[remote] ${provider} request failed: ${status ? `HTTP ${status}` : 'no response'}`)
    throw connectionError(provider)
  }
  log.warn(`[remote] ${provider} request failed: HTTP ${status}`)
  throw statusError(provider, status)
}

async function readCapped(res: Response): Promise<string> {
  if (!res.body) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > MAX_REMOTE_RESPONSE_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new Error('Response too large')
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
