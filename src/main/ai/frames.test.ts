import { describe, expect, it, vi } from 'vitest'
import type { GifItem } from '../../shared/types'
import { extractFrames, loadGifImage, MAX_REMOTE_IMAGE_BYTES } from './frames'
import type { PinnedFetch } from './pinnedFetch'

const ONE_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')

describe('extractFrames', () => {
  it('returns a PNG for a single-frame gif', async () => {
    const frames = await extractFrames(ONE_PIXEL_GIF, 3)
    expect(frames).toHaveLength(1)
    expect(frames[0].subarray(1, 4).toString()).toBe('PNG')
  })
})

describe('loadGifImage (remote)', () => {
  const publicLookup = async () => [{ address: '8.8.8.8' }]
  const bookmark = (url: string) =>
    ({ type: 'bookmark', id: 'b', url, thumbnailUrl: null }) as unknown as GifItem

  it('returns the body of a public URL', async () => {
    const fetchFn = vi.fn(async () => new Response(Buffer.from('abc'))) as unknown as PinnedFetch
    const buf = await loadGifImage(bookmark('https://x.test/a.gif'), fetchFn, publicLookup)
    expect(buf.toString()).toBe('abc')
  })

  it('rejects a private host without fetching', async () => {
    const fetchFn = vi.fn() as unknown as PinnedFetch
    await expect(
      loadGifImage(bookmark('http://127.0.0.1/a.gif'), fetchFn, publicLookup)
    ).rejects.toThrow()
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('re-validates redirect targets', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })
    ) as unknown as PinnedFetch
    await expect(
      loadGifImage(bookmark('https://x.test/a.gif'), fetchFn, publicLookup)
    ).rejects.toThrow(/Blocked/)
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })

  it('stops after too many redirects', async () => {
    const fetchFn = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'https://x.test/b' } })
    ) as unknown as PinnedFetch
    await expect(
      loadGifImage(bookmark('https://x.test/a.gif'), fetchFn, publicLookup)
    ).rejects.toThrow(/redirects/)
    expect(fetchFn).toHaveBeenCalledTimes(4)
  })

  it('rejects when Content-Length exceeds the cap', async () => {
    const fetchFn = vi.fn(
      async () =>
        new Response('x', {
          headers: { 'content-length': String(MAX_REMOTE_IMAGE_BYTES + 1) }
        })
    ) as unknown as PinnedFetch
    await expect(
      loadGifImage(bookmark('https://x.test/a.gif'), fetchFn, publicLookup)
    ).rejects.toThrow(/too large/)
  })

  it('aborts a streamed body that exceeds the cap', async () => {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent++
        controller.enqueue(chunk)
      }
    })
    const fetchFn = vi.fn(async () => new Response(stream)) as unknown as PinnedFetch
    await expect(
      loadGifImage(bookmark('https://x.test/a.gif'), fetchFn, publicLookup)
    ).rejects.toThrow(/too large/)
    expect(sent).toBeLessThan(40)
  })
})
