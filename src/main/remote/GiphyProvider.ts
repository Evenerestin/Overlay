import { z } from 'zod'
import type { RemoteGif, RemoteGifPage } from '../../shared/types'
import log from '../logger'
import { GIPHY_API_BASE, REMOTE_PAGE_SIZE } from './constants'
import {
  type GifProvider,
  type GifProviderOptions,
  hasAllowedMedia,
  isAllowedMediaUrl,
  normalizeQuery,
  requestJson
} from './GifProvider'
import { connectionError } from './providerErrors'

// GIPHY sends numbers as strings.
const dimension = z.coerce.number().positive()

const itemSchema = z.object({
  id: z.string(),
  title: z.string().nullish().catch(undefined),
  images: z.object({
    fixed_width: z.object({ url: z.string(), width: dimension, height: dimension }),
    original: z.object({ url: z.string() }).optional().catch(undefined)
  })
})

const count = z.coerce.number().int().nonnegative()

const paginationSchema = z.object({
  offset: count,
  count: count,
  total_count: count.optional()
})

const pageSchema = z.object({
  data: z.array(z.unknown()),
  pagination: paginationSchema.optional().catch(undefined)
})

function toRemoteGif(raw: unknown): RemoteGif[] {
  const parsed = itemSchema.safeParse(raw)
  if (!parsed.success) return []
  const { id, title, images } = parsed.data
  const original = images.original?.url
  const gif: RemoteGif = {
    provider: 'giphy',
    id,
    title: title ?? '',
    previewUrl: images.fixed_width.url,
    previewWidth: images.fixed_width.width,
    previewHeight: images.fixed_width.height,
    url: original && isAllowedMediaUrl('giphy', original) ? original : images.fixed_width.url
  }
  return hasAllowedMedia(gif) ? [gif] : []
}

function nextCursor(pagination: z.infer<typeof paginationSchema> | undefined): string | null {
  if (!pagination || pagination.count === 0) return null
  const next = pagination.offset + pagination.count
  if (pagination.total_count !== undefined && next >= pagination.total_count) return null
  return String(next)
}

export class GiphyProvider implements GifProvider {
  readonly id = 'giphy'

  constructor(private readonly options: GifProviderOptions) {}

  async search(query: string, cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage> {
    const q = normalizeQuery(query)
    if (!q) return this.trending(cursor, signal)
    return this.request('search', { q }, cursor, signal)
  }

  trending(cursor: string | null, signal?: AbortSignal): Promise<RemoteGifPage> {
    return this.request('trending', {}, cursor, signal)
  }

  private async request(
    endpoint: string,
    params: Record<string, string>,
    cursor: string | null,
    signal?: AbortSignal
  ): Promise<RemoteGifPage> {
    const url = new URL(`${GIPHY_API_BASE}/gifs/${endpoint}`)
    url.search = new URLSearchParams({
      api_key: this.options.apiKey,
      ...params,
      limit: String(REMOTE_PAGE_SIZE),
      offset: cursor ?? '0',
      rating: 'pg-13'
    }).toString()
    const page = pageSchema.safeParse(await requestJson(this.id, url, this.options, signal))
    if (!page.success) {
      log.warn(`[remote] ${this.id} returned an unexpected response`)
      throw connectionError(this.id)
    }
    return {
      items: page.data.data.flatMap(toRemoteGif),
      next: nextCursor(page.data.pagination)
    }
  }
}
