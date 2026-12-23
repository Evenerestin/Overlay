import * as fs from 'fs'
import sharp from 'sharp'
import type { GifItem } from '../../shared/types'
import { assertPublicUrl, type LookupFn } from './netGuard'
import { createPinnedFetch, type PinnedFetch } from './pinnedFetch'

const MAX_SIDE = 224
const FETCH_TIMEOUT_MS = 10_000

/** Evenly spaced frames as PNG (max side 224). Static images yield a single frame. */
export async function extractFrames(input: Buffer, count: number): Promise<Buffer[]> {
  const meta = await sharp(input, { animated: true }).metadata()
  const pages = Math.max(1, meta.pages ?? 1)
  const n = Math.max(1, Math.min(count, pages))
  const indexes = new Set<number>()
  for (let i = 0; i < n; i++) indexes.add(Math.floor(((i + 0.5) * pages) / n))
  const out: Buffer[] = []
  for (const page of indexes) {
    out.push(
      await sharp(input, { page }).resize(MAX_SIDE, MAX_SIDE, { fit: 'inside' }).png().toBuffer()
    )
  }
  return out
}

/** Hard cap on a remote image body, checked via Content-Length and while streaming. */
export const MAX_REMOTE_IMAGE_BYTES = 25 * 1024 * 1024
const MAX_REDIRECTS = 3

export async function loadGifImage(
  gif: GifItem,
  fetchFn: PinnedFetch = createPinnedFetch(),
  lookup?: LookupFn
): Promise<Buffer> {
  if (gif.type === 'local') return fs.promises.readFile(gif.filePath)
  let current = gif.thumbnailUrl ?? gif.url
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  for (let hop = 0; ; hop++) {
    // Re-validated on every hop so a redirect can't reach internal hosts. This
    // pre-check gives a clear error early; the real guard is the pinned
    // connect-time lookup inside the default fetchFn (see pinnedFetch.ts).
    const url = await assertPublicUrl(current, lookup)
    const res = await fetchFn(url, { signal })
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined)
      const location = res.headers.get('location')
      if (!location) throw new Error(`Redirect without Location (HTTP ${res.status})`)
      if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects')
      current = new URL(location, url).toString()
      continue
    }
    if (!res.ok) throw new Error(`Failed to fetch image: HTTP ${res.status}`)
    return readCapped(res, MAX_REMOTE_IMAGE_BYTES)
  }
}

async function readCapped(res: Response, max: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > max) {
    throw new Error(`Image too large: ${declared} bytes`)
  }
  if (!res.body) return Buffer.alloc(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      throw new Error(`Image too large: exceeded ${max} bytes`)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}
