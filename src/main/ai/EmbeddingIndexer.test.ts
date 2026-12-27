import { describe, expect, it, vi } from 'vitest'
import type { GifItem, GifKey } from '../../shared/types'
import type { GifOrganizer } from '../services/GifOrganizer'
import type { Embedder } from './Embedder'
import { EmbeddingIndexer, type IndexProgress } from './EmbeddingIndexer'
import type { EmbeddingStore } from './EmbeddingStore'

const MODEL = 'fake-model'

class FakeStore {
  vectors = new Map<string, Float32Array>()
  failed = new Map<string, string>()
  private k = (key: GifKey) => `${key.type}:${key.id}`
  upsert(key: GifKey, _model: string, v: Float32Array) {
    this.vectors.set(this.k(key), v)
  }
  markFailed(key: GifKey, _model: string, error: string) {
    this.failed.set(this.k(key), error)
  }
  deleteEmbedding(key: GifKey) {
    this.vectors.delete(this.k(key))
    this.failed.delete(this.k(key))
  }
  pruned: GifKey[][] = []
  pruneOrphans(valid: GifKey[]) {
    this.pruned.push(valid)
    return 0
  }
  getMissingKeys(_model: string, all: GifKey[]) {
    return all.filter((key) => !this.vectors.has(this.k(key)) && !this.failed.has(this.k(key)))
  }
}

const gif = (id: string, type: 'local' | 'bookmark' = 'local') => ({ id, type }) as GifItem

function setup(
  gifs: GifItem[],
  opts: { loadImage?: (g: GifItem) => Promise<Buffer>; enabled?: () => boolean } = {}
) {
  const store = new FakeStore()
  const embedder = {
    modelId: MODEL,
    dim: 3,
    embedImage: vi.fn(async () => new Float32Array([3, 0, 4])),
    embedText: vi.fn(),
    dispose: vi.fn()
  } as unknown as Embedder
  const organizer = {
    getAllGifs: () => gifs,
    getLocalGif: (id: string) => gifs.find((g) => g.type === 'local' && g.id === id) ?? null,
    getBookmark: (id: string) => gifs.find((g) => g.type === 'bookmark' && g.id === id) ?? null
  } as unknown as GifOrganizer
  const loadImage = vi.fn(opts.loadImage ?? (async () => Buffer.from('x')))
  const extractFrames = vi.fn(async () => [Buffer.from('1'), Buffer.from('2'), Buffer.from('3')])
  const indexer = new EmbeddingIndexer({
    embedder,
    store: store as unknown as EmbeddingStore,
    organizer,
    loadImage,
    extractFrames,
    enabled: opts.enabled
  })
  return { store, embedder, indexer, loadImage }
}

describe('EmbeddingIndexer', () => {
  it('indexes enqueued gif and stores vector', async () => {
    const { store, indexer, embedder } = setup([gif('a')])
    indexer.enqueue({ id: 'a', type: 'local' })
    await indexer.idle()
    const v = store.vectors.get('local:a')
    expect(v).toBeDefined()
    expect(Array.from(v as Float32Array)).toEqual([0.6000000238418579, 0, 0.800000011920929])
    expect(embedder.embedImage).toHaveBeenCalledTimes(3)
  })

  it('marks bookmark as failed when image fetch rejects, and continues with next', async () => {
    const { store, indexer } = setup([gif('b', 'bookmark'), gif('a')], {
      loadImage: async (g) => {
        if (g.type === 'bookmark') throw new Error('boom')
        return Buffer.from('x')
      }
    })
    indexer.enqueue({ id: 'b', type: 'bookmark' })
    indexer.enqueue({ id: 'a', type: 'local' })
    await indexer.idle()
    expect(store.failed.get('bookmark:b')).toContain('boom')
    expect(store.vectors.has('local:a')).toBe(true)
  })

  it('backfill only enqueues missing', async () => {
    const { store, indexer, loadImage } = setup([gif('a'), gif('b')])
    store.upsert({ id: 'a', type: 'local' }, MODEL, new Float32Array([1]))
    indexer.backfill()
    await indexer.idle()
    expect(loadImage).toHaveBeenCalledTimes(1)
    expect(store.vectors.has('local:b')).toBe(true)
  })

  it('remove deletes stored vector', async () => {
    const { store, indexer } = setup([gif('a')])
    indexer.enqueue({ id: 'a', type: 'local' })
    await indexer.idle()
    indexer.remove({ id: 'a', type: 'local' })
    expect(store.vectors.has('local:a')).toBe(false)
  })

  it('progress reaches done === total', async () => {
    const { indexer } = setup([gif('a'), gif('b')])
    const events: IndexProgress[] = []
    indexer.onProgress((p) => events.push(p))
    indexer.enqueue({ id: 'a', type: 'local' })
    indexer.enqueue({ id: 'b', type: 'local' })
    await indexer.idle()
    const last = events[events.length - 1]
    expect(last).toEqual({ done: 2, total: 2, running: false })
  })

  it('backfill prunes orphaned embeddings against current gifs', () => {
    const { store, indexer } = setup([gif('a')])
    indexer.backfill()
    expect(store.pruned).toEqual([[{ id: 'a', type: 'local' }]])
  })

  it('remove while in flight does not leave a vector', async () => {
    const { store, embedder, indexer } = setup([gif('a')])
    let release: (v: Float32Array) => void = () => undefined
    ;(embedder.embedImage as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise<Float32Array>((res) => (release = res))
    )
    const events: IndexProgress[] = []
    indexer.onProgress((p) => events.push(p))
    indexer.enqueue({ id: 'a', type: 'local' })
    await vi.waitFor(() => expect(embedder.embedImage).toHaveBeenCalled())
    indexer.remove({ id: 'a', type: 'local' })
    release(new Float32Array([1, 0, 0]))
    await vi.waitFor(() => expect(embedder.embedImage).toHaveBeenCalledTimes(1))
    release(new Float32Array([1, 0, 0]))
    await vi.waitFor(() => expect(embedder.embedImage).toHaveBeenCalledTimes(2))
    release(new Float32Array([1, 0, 0]))
    await vi.waitFor(() => expect(embedder.embedImage).toHaveBeenCalledTimes(3))
    release(new Float32Array([1, 0, 0]))
    await indexer.idle()
    expect(store.vectors.has('local:a')).toBe(false)
    expect(events[events.length - 1]).toEqual({ done: 1, total: 1, running: false })
  })

  it('does nothing when disabled', async () => {
    const { store, indexer, loadImage } = setup([gif('a')], { enabled: () => false })
    indexer.enqueue({ id: 'a', type: 'local' })
    indexer.backfill()
    await indexer.idle()
    expect(loadImage).not.toHaveBeenCalled()
    expect(store.vectors.size).toBe(0)
  })

  it('stop() drops the queue, discards the in-flight item and resets progress', async () => {
    const { store, embedder, indexer, loadImage } = setup([gif('a'), gif('b'), gif('c')])
    let release: () => void = () => undefined
    ;(embedder.embedImage as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<Float32Array>((res) => {
          release = () => res(new Float32Array([1, 0, 0]))
        })
    )
    const events: IndexProgress[] = []
    indexer.onProgress((p) => events.push(p))
    indexer.backfill()
    await vi.waitFor(() => expect(embedder.embedImage).toHaveBeenCalled())
    indexer.stop()
    expect(events[events.length - 1]).toEqual({ done: 0, total: 0, running: false })
    ;(embedder.embedImage as ReturnType<typeof vi.fn>).mockImplementation(
      async () => new Float32Array([1, 0, 0])
    )
    release()
    await indexer.idle()
    expect(loadImage).toHaveBeenCalledTimes(1)
    expect(store.vectors.size).toBe(0)
    expect(indexer.getProgress()).toEqual({ done: 0, total: 0, running: false })
  })

  it('after stop(), an in-flight embedding that resolves does not upsert', async () => {
    const { store, embedder, indexer } = setup([gif('a')])
    const upsert = vi.spyOn(store, 'upsert')
    const pending: (() => void)[] = []
    ;(embedder.embedImage as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<Float32Array>((res) => {
          pending.push(() => res(new Float32Array([1, 0, 0])))
        })
    )
    indexer.enqueue({ id: 'a', type: 'local' })
    await vi.waitFor(() => expect(pending.length).toBe(1))
    indexer.stop()
    // Resolve this and every subsequent frame embedding.
    ;(embedder.embedImage as ReturnType<typeof vi.fn>).mockImplementation(
      async () => new Float32Array([1, 0, 0])
    )
    pending[0]()
    await indexer.idle()
    expect(upsert).not.toHaveBeenCalled()
    expect(store.vectors.size).toBe(0)
  })

  it('re-checks enabled() between items', async () => {
    let on = true
    const { store, indexer, loadImage } = setup([gif('a'), gif('b')], { enabled: () => on })
    loadImage.mockImplementation(async () => {
      on = false
      return Buffer.from('x')
    })
    indexer.backfill()
    await indexer.idle()
    expect(loadImage).toHaveBeenCalledTimes(1)
    expect(store.vectors.size).toBe(0)
  })
})
