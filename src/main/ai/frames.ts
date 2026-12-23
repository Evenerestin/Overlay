import * as fs from 'fs'
import sharp from 'sharp'
import type { GifItem } from '../../shared/types'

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

export async function loadGifImage(gif: GifItem, fetchFn: typeof fetch = fetch): Promise<Buffer> {
  if (gif.type === 'local') return fs.promises.readFile(gif.filePath)
  const url = gif.thumbnailUrl ?? gif.url
  const res = await fetchFn(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (!res.ok) throw new Error(`Failed to fetch image: HTTP ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}
