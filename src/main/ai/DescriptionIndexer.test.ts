import { describe, expect, it, vi } from 'vitest'
import type { GifItem, GifKey, IndexProgress, OllamaStatus } from '../../shared/types'
import type { GifOrganizer } from '../services/GifOrganizer'
import { OLLAMA_EMBED_MODEL } from './constants'
import { DescriptionIndexer } from './DescriptionIndexer'
import { type DescriptionStore, hashDescription } from './DescriptionStore'
import type { LocalDescriber } from './LocalDescriber'
import type { OllamaClient } from './OllamaClient'

const READY: OllamaStatus = { running: true, visionModel: true, embedModel: true }
const keyA: GifKey = { id: 'a', type: 'local' }
const keyB: GifKey = { id: 'b', type: 'bookmark' }

class FakeStore {
  rows = new Map<string, { hash: string; status: 'ok' | 'failed'; model: string }>()
  pruned: GifKey[][] = []
  private k = (key: GifKey) => `${key.type}:${key.id}`
  upsert = vi.fn((key: GifKey, model: string, hash: string, _v: Float32Array) => {
    this.rows.set(this.k(key), { hash, status: 'ok', model })
  })
  markFailed = vi.fn((key: GifKey, model: string, hash: string, _error: string) => {
    this.rows.set(this.k(key), { hash, status: 'failed', model })
  })
  delete = vi.fn((key: GifKey) => {
    this.rows.delete(this.k(key))
  })
  needsEmbedding(key: GifKey, model: string, hash: string) {
    const row = this.rows.get(this.k(key))
    return !row || row.hash !== hash || row.model !== model
  }
  pruneOrphans(valid: GifKey[]) {
    this.pruned.push(valid)
    return 0
  }
  row(key: GifKey) {
    return this.rows.get(this.k(key))
  }
}

const gif = (
  id: string,
  type: 'local' | 'bookmark' = 'local',
  aiDescription: string | null = null
) => ({ id, type, aiDescription }) as GifItem

function deferred<T>() {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const connectionError = () => new TypeError('fetch failed')
const timeoutError = () => Object.assign(new Error('timed out'), { name: 'TimeoutError' })
/** LocalDescriber wraps Ollama request errors and keeps the original as `cause`. */
const wrapped = (cause: unknown) => Object.assign(new Error('Nie udało się'), { cause })

function setup(gifs: GifItem[]) {
  const store = new FakeStore()
  const state = { enabled: true }
  const find = (id: string, type: string) =>
    gifs.find((g) => g.type === type && g.id === id) ?? null
  // Like GifOrganizer: a description write emits an 'updated' event, which re-enqueues.
  const write = async (type: 'local' | 'bookmark', id: string, u: { aiDescription?: string }) => {
    const g = find(id, type)
    if (!g || u.aiDescription === undefined) return
    g.aiDescription = u.aiDescription
    indexer.enqueue({ id, type })
  }
  const organizer = {
    getAllGifs: () => gifs,
    getLocalGif: (id: string) => find(id, 'local'),
    getBookmark: (id: string) => find(id, 'bookmark'),
    updateLocalGif: vi.fn((id: string, u: object) => write('local', id, u)),
    updateBookmark: vi.fn((id: string, u: object) => write('bookmark', id, u))
  }
  const suggest = vi.fn(async (g: GifItem, _o?: { signal?: AbortSignal }) => ({
    description: `generated ${g.id}`,
    tags: ['cat']
  }))
  const embed = vi.fn(
    async (_model: string, _inputs: string[], _o?: object): Promise<Float32Array[]> => [
      new Float32Array([1, 0])
    ]
  )
  const status = vi.fn(async () => READY)
  const indexer = new DescriptionIndexer({
    describer: { suggest } as unknown as LocalDescriber,
    ollama: { status, embed } as unknown as OllamaClient,
    store: store as unknown as DescriptionStore,
    organizer: organizer as unknown as GifOrganizer,
    enabled: () => state.enabled
  })
  return { indexer, store, organizer, suggest, embed, status, state, gifs }
}

describe('DescriptionIndexer', () => {
  it('generates a missing description, saves only the description and embeds it', async () => {
    const t = setup([gif('a'), gif('b', 'bookmark')])
    t.indexer.enqueue(keyA)
    t.indexer.enqueue(keyB)
    await t.indexer.idle()
    expect(t.organizer.updateLocalGif).toHaveBeenCalledWith('a', { aiDescription: 'generated a' })
    expect(t.organizer.updateBookmark).toHaveBeenCalledWith('b', { aiDescription: 'generated b' })
    expect(t.embed.mock.calls[0]?.slice(0, 2)).toEqual([
      OLLAMA_EMBED_MODEL,
      ['title: none | text: generated a']
    ])
    expect(t.store.row(keyA)).toEqual({
      hash: hashDescription('generated a'),
      status: 'ok',
      model: OLLAMA_EMBED_MODEL
    })
  })

  it('does not regenerate an existing description, only embeds it', async () => {
    const t = setup([gif('a', 'local', 'a happy dog')])
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(t.suggest).not.toHaveBeenCalled()
    expect(t.organizer.updateLocalGif).not.toHaveBeenCalled()
    expect(t.store.row(keyA)?.hash).toBe(hashDescription('a happy dog'))
  })

  it('does not regenerate a description the user cleared, and drops its vector', async () => {
    const t = setup([gif('a', 'local', 'a happy dog')])
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    t.gifs[0].aiDescription = ''
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(t.suggest).not.toHaveBeenCalled()
    expect(t.store.row(keyA)).toBeUndefined()
  })

  it('does not save an empty generated description', async () => {
    const t = setup([gif('a')])
    t.suggest.mockResolvedValueOnce({ description: '  ', tags: [] })
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(t.organizer.updateLocalGif).not.toHaveBeenCalled()
    expect(t.gifs[0].aiDescription).toBeNull()
  })

  it('the echo of its own write is a cheap no-op', async () => {
    const t = setup([gif('a')])
    const events: IndexProgress[] = []
    t.indexer.onProgress((p) => events.push(p))
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(events.at(-1)).toEqual({ done: 1, total: 1, running: false })
    events.length = 0
    t.indexer.enqueue(keyA) // unchanged: nothing to do
    await t.indexer.idle()
    expect(events).toEqual([])
    expect(t.status).toHaveBeenCalledTimes(1)
    expect(t.suggest).toHaveBeenCalledTimes(1)
    expect(t.embed).toHaveBeenCalledTimes(1)
  })

  it('re-embeds with the new hash after the description changes', async () => {
    const t = setup([gif('a', 'local', 'old text')])
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    t.gifs[0].aiDescription = 'new text'
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(t.store.row(keyA)?.hash).toBe(hashDescription('new text'))
    expect(t.embed).toHaveBeenCalledTimes(2)
  })

  it('does not keep a stale vector when the edit cannot be re-embedded', async () => {
    const t = setup([gif('a', 'local', 'old text')])
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    t.status.mockResolvedValue({ running: false, visionModel: false, embedModel: false })
    t.gifs[0].aiDescription = 'new text'
    t.indexer.enqueue(keyA)
    await t.indexer.idle()
    expect(t.store.row(keyA)).toBeUndefined()
  })

  it('re-embeds when the description is edited while being embedded', async () => {
    const t = setup([gif('a', 'local', 'old text')])
    const first = deferred<Float32Array[]>()
    t.embed.mockImplementationOnce(() => first.promise)
    t.indexer.enqueue(keyA)
    await vi.waitFor(() => expect(t.embed).toHaveBeenCalled())
    t.gifs[0].aiDescription = 'new text'
    t.indexer.enqueue(keyA)
    first.resolve([new Float32Array([1, 0])])
    await t.indexer.idle()
    expect(t.store.upsert).toHaveBeenCalledTimes(1)
    expect(t.store.row(keyA)?.hash).toBe(hashDescription('new text'))
  })

  it('never overwrites a description typed while generating', async () => {
    const t = setup([gif('a')])
    const first = deferred<{ description: string; tags: string[] }>()
    t.suggest.mockImplementationOnce(() => first.promise)
    t.indexer.enqueue(keyA)
    await vi.waitFor(() => expect(t.suggest).toHaveBeenCalled())
    t.gifs[0].aiDescription = 'typed by user'
    t.indexer.enqueue(keyA)
    first.resolve({ description: 'generated', tags: [] })
    await t.indexer.idle()
    expect(t.organizer.updateLocalGif).not.toHaveBeenCalled()
    expect(t.store.row(keyA)?.hash).toBe(hashDescription('typed by user'))
  })

  it('is a no-op when disabled', async () => {
    const t = setup([gif('a')])
    t.state.enabled = false
    t.indexer.enqueue(keyA)
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.status).not.toHaveBeenCalled()
    expect(t.suggest).not.toHaveBeenCalled()
    expect(t.store.pruned).toEqual([])
    expect(t.indexer.getProgress()).toEqual({ done: 0, total: 0, running: false })
  })

  it('discards an in-flight description after stop()', async () => {
    const t = setup([gif('a'), gif('b', 'bookmark')])
    const first = deferred<{ description: string; tags: string[] }>()
    t.suggest.mockImplementationOnce(() => first.promise)
    t.indexer.backfill()
    await vi.waitFor(() => expect(t.suggest).toHaveBeenCalled())
    t.indexer.stop()
    expect(t.suggest.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    first.resolve({ description: 'late', tags: [] })
    await t.indexer.idle()
    expect(t.suggest).toHaveBeenCalledTimes(1)
    expect(t.organizer.updateLocalGif).not.toHaveBeenCalled()
    expect(t.embed).not.toHaveBeenCalled()
    expect(t.store.upsert).not.toHaveBeenCalled()
  })

  it('discards an in-flight embedding after stop()', async () => {
    const t = setup([gif('a', 'local', 'text')])
    const first = deferred<Float32Array[]>()
    t.embed.mockImplementationOnce(() => first.promise)
    t.indexer.enqueue(keyA)
    await vi.waitFor(() => expect(t.embed).toHaveBeenCalled())
    t.indexer.stop()
    first.resolve([new Float32Array([1, 0])])
    await t.indexer.idle()
    expect(t.store.upsert).not.toHaveBeenCalled()
  })

  it('discards the result of a gif removed while in flight', async () => {
    const t = setup([gif('a')])
    const first = deferred<{ description: string; tags: string[] }>()
    t.suggest.mockImplementationOnce(() => first.promise)
    t.indexer.enqueue(keyA)
    await vi.waitFor(() => expect(t.suggest).toHaveBeenCalled())
    t.indexer.remove(keyA)
    first.resolve({ description: 'late', tags: [] })
    await t.indexer.idle()
    expect(t.organizer.updateLocalGif).not.toHaveBeenCalled()
    expect(t.store.delete).toHaveBeenCalledWith(keyA)
    expect(t.store.upsert).not.toHaveBeenCalled()
  })

  it('a failing describe leaves the description empty and the queue continues', async () => {
    const t = setup([gif('a'), gif('b', 'bookmark')])
    t.suggest.mockRejectedValueOnce(new Error('malformed output'))
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.gifs[0].aiDescription).toBeNull()
    expect(t.store.markFailed).not.toHaveBeenCalled()
    expect(t.store.row(keyB)?.status).toBe('ok')
  })

  it('a failing embed is recorded with the hash and the queue continues', async () => {
    const t = setup([gif('a', 'local', 'one'), gif('b', 'bookmark', 'two')])
    t.embed.mockRejectedValueOnce(new Error('bad vector'))
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.store.markFailed).toHaveBeenCalledWith(
      keyA,
      OLLAMA_EMBED_MODEL,
      hashDescription('one'),
      'bad vector'
    )
    expect(t.store.row(keyB)?.status).toBe('ok')
  })

  it.each([
    ['describe connection error', null, () => wrapped(connectionError())],
    ['embed connection error', 'text', connectionError]
  ])('stops draining on %s', async (_name, description, error) => {
    const t = setup([gif('a', 'local', description), gif('b', 'bookmark', description)])
    const failing = description ? t.embed : t.suggest
    failing.mockRejectedValueOnce(error())
    t.indexer.backfill()
    await t.indexer.idle()
    expect(failing).toHaveBeenCalledTimes(1)
    expect(t.store.markFailed).not.toHaveBeenCalled()
    expect(t.indexer.getProgress()).toEqual({ done: 0, total: 0, running: false })
  })

  it('a describe timeout skips only that gif and leaves its description empty', async () => {
    const t = setup([gif('a'), gif('b', 'bookmark')])
    t.suggest.mockRejectedValueOnce(wrapped(timeoutError()))
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.gifs[0].aiDescription).toBeNull()
    expect(t.store.markFailed).not.toHaveBeenCalled()
    expect(t.store.row(keyB)?.status).toBe('ok')
  })

  it('an embed timeout is recorded for that gif and the queue continues', async () => {
    const t = setup([gif('a', 'local', 'one'), gif('b', 'bookmark', 'two')])
    t.embed.mockRejectedValueOnce(timeoutError())
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.store.row(keyA)?.status).toBe('failed')
    expect(t.store.row(keyB)?.status).toBe('ok')
  })

  it.each([
    ['not running', { running: false, visionModel: false, embedModel: false }],
    ['missing the vision model', { ...READY, visionModel: false }],
    ['missing the embed model', { ...READY, embedModel: false }]
  ])('does nothing when Ollama is %s, and works once it is back', async (_name, status) => {
    const t = setup([gif('a')])
    t.status.mockResolvedValueOnce(status)
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.suggest).not.toHaveBeenCalled()
    expect(t.embed).not.toHaveBeenCalled()
    expect(t.indexer.getProgress()).toEqual({ done: 0, total: 0, running: false })
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.store.row(keyA)?.status).toBe('ok')
  })

  it('backfill prunes orphans', async () => {
    const t = setup([gif('a')])
    t.indexer.backfill()
    await t.indexer.idle()
    expect(t.store.pruned).toEqual([[keyA]])
  })
})
