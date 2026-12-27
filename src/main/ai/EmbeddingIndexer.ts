import type { GifKey, IndexProgress } from '../../shared/types'
import log from '../logger'
import type { GifOrganizer } from '../services/GifOrganizer'
import type { Embedder } from './Embedder'
import type { EmbeddingStore } from './EmbeddingStore'
import { extractFrames as defaultExtractFrames, loadGifImage } from './frames'
import { centroid } from './vectorMath'

export type { IndexProgress }

const FRAME_COUNT = 3

interface Deps {
  embedder: Embedder
  store: EmbeddingStore
  organizer: GifOrganizer
  loadImage?: typeof loadGifImage
  extractFrames?: typeof defaultExtractFrames
  /** When it returns false, enqueue/backfill are no-ops. Defaults to always enabled. */
  enabled?: () => boolean
}

const keyOf = (k: GifKey) => `${k.type}:${k.id}`

export class EmbeddingIndexer {
  private queue: GifKey[] = []
  private queued = new Set<string>()
  /** Keys removed while their embedding was in flight; their result must be discarded. */
  private cancelled = new Set<string>()
  private done = 0
  private total = 0
  private running = false
  /** Bumped by stop(); an in-flight item from an older generation doesn't count toward progress. */
  private generation = 0
  private inFlight: string | null = null
  private listeners = new Set<(p: IndexProgress) => void>()
  private idleWaiters: (() => void)[] = []
  private readonly loadImage: typeof loadGifImage
  private readonly extractFrames: typeof defaultExtractFrames
  private readonly enabled: () => boolean

  constructor(private deps: Deps) {
    this.loadImage = deps.loadImage ?? loadGifImage
    this.extractFrames = deps.extractFrames ?? defaultExtractFrames
    this.enabled = deps.enabled ?? (() => true)
  }

  enqueue(key: GifKey): void {
    if (!this.enabled()) return
    const k = keyOf(key)
    if (this.queued.has(k)) return
    this.queued.add(k)
    this.queue.push(key)
    this.total++
    this.emit()
    if (!this.running) {
      this.running = true
      void this.drain()
    }
  }

  remove(key: GifKey): void {
    const k = keyOf(key)
    if (this.queued.has(k)) {
      const before = this.queue.length
      this.queue = this.queue.filter((q) => keyOf(q) !== k)
      if (this.queue.length < before) {
        // Still waiting: drop it from the batch entirely.
        this.queued.delete(k)
        this.total--
        this.emit()
      } else {
        // In flight: let it finish but discard the result.
        this.cancelled.add(k)
      }
    }
    this.deps.store.deleteEmbedding(key)
  }

  backfill(): void {
    if (!this.enabled()) return
    const all = this.deps.organizer.getAllGifs().map((g) => ({ id: g.id, type: g.type }))
    // Rows can be orphaned by bulk deletes that bypass the change listener.
    this.deps.store.pruneOrphans(all)
    for (const key of this.deps.store.getMissingKeys(this.deps.embedder.modelId, all)) {
      this.enqueue(key)
    }
  }

  /** Drops all pending work, discards the in-flight result and resets progress. */
  stop(): void {
    for (const k of this.queued) {
      if (k !== this.inFlight) this.queued.delete(k)
    }
    this.queue = []
    if (this.inFlight) this.cancelled.add(this.inFlight)
    this.generation++
    this.done = 0
    this.total = 0
    const wasRunning = this.running
    this.running = false
    this.emit()
    this.running = wasRunning // the drain loop still owns the in-flight item
  }

  getProgress(): IndexProgress {
    return { done: this.done, total: this.total, running: this.running }
  }

  onProgress(cb: (p: IndexProgress) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  idle(): Promise<void> {
    if (!this.running) return Promise.resolve()
    return new Promise((resolve) => this.idleWaiters.push(resolve))
  }

  private emit(): void {
    const p = this.getProgress()
    for (const cb of this.listeners) {
      try {
        cb(p)
      } catch (err) {
        log.error('Index progress listener failed:', err)
      }
    }
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0) {
      if (!this.enabled()) {
        this.stop()
        break
      }
      const key = this.queue.shift() as GifKey
      const gen = this.generation
      this.inFlight = keyOf(key)
      try {
        await this.indexOne(key)
      } catch (err) {
        // A cancelled item's failure is irrelevant; still fall through to bookkeeping.
        if (!this.cancelled.has(keyOf(key))) {
          log.warn(`Embedding failed for ${keyOf(key)}:`, err)
          try {
            this.deps.store.markFailed(
              key,
              this.deps.embedder.modelId,
              err instanceof Error ? err.message : String(err)
            )
          } catch (storeErr) {
            log.error('Failed to record embedding failure:', storeErr)
          }
        }
      }
      this.inFlight = null
      this.queued.delete(keyOf(key))
      this.cancelled.delete(keyOf(key))
      if (gen !== this.generation) continue // stopped meanwhile; progress was reset
      this.done++
      this.emit()
    }
    this.running = false
    if (this.total > 0) this.emit() // final event: running=false, done === total
    if (this.running) return // a listener enqueued more work; the new drain owns the counters
    // Counters restart for the next batch.
    this.done = 0
    this.total = 0
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const w of waiters) w()
  }

  private async indexOne(key: GifKey): Promise<void> {
    const gif =
      key.type === 'local'
        ? this.deps.organizer.getLocalGif(key.id)
        : this.deps.organizer.getBookmark(key.id)
    if (!gif) return // deleted while queued
    const buf = await this.loadImage(gif)
    const frames = await this.extractFrames(buf, FRAME_COUNT)
    const vectors: Float32Array[] = []
    for (const f of frames) vectors.push(await this.deps.embedder.embedImage(f))
    if (this.cancelled.has(keyOf(key)) || !this.enabled()) return // removed/disabled while in flight
    this.deps.store.upsert(key, this.deps.embedder.modelId, centroid(vectors))
  }
}
