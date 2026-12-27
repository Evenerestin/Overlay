import { z } from 'zod'
import type { RemoteGif, RemoteGifPage } from '../../shared/types'
import log from '../logger'
import { KLIPY_API_BASE, REMOTE_PAGE_SIZE } from './constants'
import {
  type GifProvider,
  type GifProviderOptions,
  hasAllowedMedia,
  normalizeQuery,
  requestJson
} from './GifProvider'
import { connectionError } from './providerErrors'

const mediaSchema = z.object({
  url: z.string(),
  dims: z.tuple([z.number().positive(), z.number().positive()])
})

const itemSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  content_description: z.string().nullish().catch(undefined),
  media_formats: z.object({
    gif: mediaSchema,
    tinygif: mediaSchema.optional().catch(undefined)
  })
})

const pageSchema = z.object({
  results: z.array(z.unknown()),
  next: z.string().nullish().catch(undefined)
})

function toRemoteGif(raw: unknown): RemoteGif[] {
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) return []
  const { id, content_description, media_formats } = parsed.data
  const preview = media_formats.tinygif ?? media_formats.gif
  const gif: RemoteGif = {
    provider: 'klipy',
    id,
    title: content_description ?? '',
    previewUrl: preview.url,
    previewWidth: preview.dims[0],
    previewHeight: preview.dims[1],
    url: media_formats.gif.url
  }
  return hasAllowedMedia(gif) ? [gif] : []
}

/** KLIPY through its Tenor-compatible v2 API. */
export class KlipyProvider implements GifProvider {
  readonly id = 'klipy'

  constructor(private readonly options: GifProviderOptions) {}

  async search(query: string, cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage> {
    const q = normalizeQuery(query)
    if (!q) return this.trending(cursor, signal)
    return this.request('search', { q }, cursor, signal)
  }

  trending(cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage> {
    return this.request('featured', {}, cursor, signal)
  }

  private async request(
    endpoint: string,
    params: Record<string, string>,
    cursor: string | null,
    signal?: AbortSignal
  ): Promise<RemoteGifPage> {
    const url = new URL(`${KLIPY_API_BASE}/${endpoint}`)
    url.search = new URLSearchParams({
      key: this.options.apiKey,
      ...params,
      limit: String(REMOTE_PAGE_SIZE),
      ...(cursor ? { pos: cursor } : {}),
      contentfilter: 'medium',
      media_filter: 'gif,tinygif'
    }).toString()
    const page = pageSchema.safeParse(await requestJson(this.id, url, this.options, signal))
    if (!page.success) {
      log.warn(`[remote] ${this.id} returned an unexpected response`)
      throw connectionError(this.id)
    }
    return { items: page.data.results.flatMap(toRemoteGif), next: page.data.next || null }
  }
}
