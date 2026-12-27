import type { GifItem, GifKey, IndexProgress } from '../../shared/types'
import log from '../logger'
import type { GifOrganizer } from '../services/GifOrganizer'
import { OLLAMA_EMBED_MODEL } from './constants'
import { type DescriptionStore, hashDescription } from './DescriptionStore'
import type { LocalDescriber } from './LocalDescriber'
import type { OllamaClient } from './OllamaClient'

/** EmbeddingGemma's required document prefix. */
const DOCUMENT_PREFIX = 'title: none | text: '

interface Deps {
  describer: Pick<LocalDescriber, 'suggest'>
  ollama: Pick<OllamaClient, 'status' | 'embed'>
  store: DescriptionStore
  organizer: GifOrganizer
  /** When it returns false, enqueue/backfill are no-ops. */
  enabled: () => boolean
}

const keyOf = (k: GifKey) => `${k.type}:${k.id}`
const descriptionOf = (gif: GifItem) => gif.aiDescription?.trim() ?? ''
/**
 * Only a description that was never written is generated. An empty string means the user
 * cleared it on purpose, so it stays empty.
 */
const needsDescription = (gif: GifItem) => gif.aiDescription == null

/**
 * Ollama could not be reached, as opposed to a bad or slow answer. A timeout counts
 * against the one GIF, so a GIF that always takes too long cannot block the rest.
 */
function isConnectionError(err: unknown): boolean {
  if (!(err instanceof Error)) return false
  // What fetch throws when the server is gone or drops the connection.
  return err instanceof TypeError && /fetch failed|terminated/.test(err.message)
}

/**
 * Background queue that writes missing GIF descriptions and embeds them.
 * Same shape as EmbeddingIndexer.
 */
export class DescriptionIndexer {
  private queue: GifKey[] = []
  private queued = new Set<string>()
  /** Keys removed or stopped while in flight; their result must be discarded. */
  private cancelled = new Set<string>()
  /** Set when the in-flight key is enqueued again, so it is re-checked afterwards. */
  private rerun = false
  private done = 0
  private total = 0
  private running = false
  /** Bumped by stop(); an in-flight item from an older generation doesn't count toward progress. */
  private generation = 0
  private inFlight: string | null = null
  private abort = new AbortController()
  private unavailableLogged = false
  private listeners = new Set<(p: IndexProgress) => void>()
  private idleWaiters: (() => void)[] = []

  constructor(private deps: Deps) {}

  enqueue(key: GifKey): void {
    // Even when disabled: a vector of an edited description must not stay searchable.
    this.dropStaleVector(key)
    if (!this.deps.enabled()) return
    const k = keyOf(key)
    if (k === this.inFlight) {
      this.rerun = true
      return
    }
    if (this.queued.has(k) || !this.hasWork(key)) return
    this.push(key)
    if (!this.running) {
      this.running = true
      void this.drain()
    }
  }

  remove(key: GifKey): void {
    const k = keyOf(key)
    if (k === this.inFlight) {
      this.cancelled.add(k)
      this.rerun = false
    } else if (this.queued.has(k)) {
      this.queue = this.queue.filter((q) => keyOf(q) !== k)
      this.queued.delete(k)
      this.total--
      this.emit()
    }
    this.deps.store.delete(key)
  }

  backfill(): void {
    if (!this.deps.enabled()) return
    const all = this.deps.organizer.getAllGifs().map((g) => ({ id: g.id, type: g.type }))
    // Rows can be orphaned by bulk deletes that bypass the change listener.
    this.deps.store.pruneOrphans(all)
    for (const key of all) this.enqueue(key)
  }

  /** Drops all pending work, discards the in-flight result and resets progress. */
  stop(): void {
    this.abort.abort()
    this.abort = new AbortController()
    this.clearPending()
    if (this.inFlight) this.cancelled.add(this.inFlight)
    this.generation++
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
        log.error('Describe progress listener failed:', err)
      }
    }
  }

  private push(key: GifKey): void {
    this.queued.add(keyOf(key))
    this.queue.push(key)
    this.total++
    this.emit()
  }

  private clearPending(): void {
    this.queue = []
    this.queued.clear()
    this.rerun = false
    this.done = 0
    this.total = 0
  }

  private find(key: GifKey): GifItem | null {
    return key.type === 'local'
      ? this.deps.organizer.getLocalGif(key.id)
      : this.deps.organizer.getBookmark(key.id)
  }

  private hasWork(key: GifKey): boolean {
    const gif = this.find(key)
    if (!gif) return false
    if (needsDescription(gif)) return true
    const text = descriptionOf(gif)
    return !!text && this.deps.store.needsEmbedding(key, OLLAMA_EMBED_MODEL, hashDescription(text))
  }

  private dropStaleVector(key: GifKey): void {
    const gif = this.find(key)
    if (!gif) return
    const text = descriptionOf(gif)
    if (!text || this.deps.store.needsEmbedding(key, OLLAMA_EMBED_MODEL, hashDescription(text))) {
      this.deps.store.delete(key)
    }
  }

  /** Logged once per outage, not once per GIF or edit. */
  private logUnavailable(reason: unknown): void {
    if (this.unavailableLogged) return
    this.unavailableLogged = true
    log.info('Ollama is unavailable, descriptions are postponed:', reason)
  }

  private async isAvailable(): Promise<boolean> {
    const status = await this.deps.ollama.status()
    const ok = status.running && status.visionModel && status.embedModel
    if (ok) this.unavailableLogged = false
    else this.logUnavailable(status)
    return ok
  }

  private async drain(): Promise<void> {
    try {
      if (!(await this.isAvailable())) this.clearPending()
    } catch (err) {
      this.logUnavailable(err)
      this.clearPending()
    }

    while (this.queue.length > 0) {
      if (!this.deps.enabled()) {
        this.stop()
        break
      }
      const key = this.queue.shift() as GifKey
      const k = keyOf(key)
      const gen = this.generation
      this.inFlight = k
      let unavailable = false
      try {
        unavailable = !(await this.indexOne(key))
      } catch (err) {
        log.warn(`Description job failed for ${k}:`, err)
      }
      const rerun = this.rerun
      this.rerun = false
      this.inFlight = null
      this.cancelled.delete(k)
      if (unavailable && gen === this.generation) {
        this.clearPending()
        break
      }
      // stop() may have been followed by a new enqueue of this key.
      if (!this.queue.some((q) => keyOf(q) === k)) this.queued.delete(k)
      if (gen === this.generation) this.done++
      if (rerun && !this.queued.has(k) && this.hasWork(key)) this.push(key)
      else if (gen === this.generation) this.emit()
    }
    this.running = false
    this.emit() // final event: running=false
    if (this.running) return // a listener enqueued more work; the new drain owns the counters
    // Counters restart for the next batch.
    this.done = 0
    this.total = 0
    const waiters = this.idleWaiters
    this.idleWaiters = []
    for (const w of waiters) w()
  }

  /** Returns false when Ollama stopped responding, so the rest of the queue should be dropped. */
  private async indexOne(key: GifKey): Promise<boolean> {
    const k = keyOf(key)
    const { signal } = this.abort
    // Checked after every await: removed, stopped or disabled means nothing more is written.
    const discarded = () => signal.aborted || this.cancelled.has(k) || !this.deps.enabled()

    let gif = this.find(key)
    if (!gif) return true // deleted while queued

    if (needsDescription(gif)) {
      let description: string
      try {
        description = (await this.deps.describer.suggest(gif, { signal })).description
      } catch (err) {
        if (discarded()) return true
        // LocalDescriber wraps Ollama request errors; image loading errors have no cause.
        const cause = (err as { cause?: unknown }).cause
        if (isConnectionError(cause)) {
          this.logUnavailable(cause)
          return false
        }
        // The description stays empty, so the next backfill retries.
        log.warn(`Describing ${k} failed:`, err)
        return true
      }
      if (discarded()) return true
      // An empty answer is not saved, so the next backfill tries again.
      if (!description.trim()) return true
      gif = this.find(key)
      if (!gif) return true
      // The user (or Claude) may have written or cleared one meanwhile; never overwrite it.
      if (needsDescription(gif)) {
        const update = { aiDescription: description }
        if (key.type === 'local') await this.deps.organizer.updateLocalGif(key.id, update)
        else await this.deps.organizer.updateBookmark(key.id, update)
        if (discarded()) return true
        gif = this.find(key)
        if (!gif) return true
      }
    }

    const text = descriptionOf(gif)
    if (!text) return true
    const hash = hashDescription(text)
    if (!this.deps.store.needsEmbedding(key, OLLAMA_EMBED_MODEL, hash)) return true

    /** False when the description was edited while it was being embedded. */
    const stillCurrent = () => {
      const now = this.find(key)
      return now !== null && hashDescription(descriptionOf(now)) === hash
    }
    try {
      const [vector] = await this.deps.ollama.embed(OLLAMA_EMBED_MODEL, [DOCUMENT_PREFIX + text], {
        signal
      })
      if (discarded() || !stillCurrent()) return true
      this.deps.store.upsert(key, OLLAMA_EMBED_MODEL, hash, vector as Float32Array)
    } catch (err) {
      if (discarded()) return true
      if (isConnectionError(err)) {
        this.logUnavailable(err)
        return false
      }
      log.warn(`Embedding the description of ${k} failed:`, err)
      if (stillCurrent()) {
        const message = err instanceof Error ? err.message : String(err)
        this.deps.store.markFailed(key, OLLAMA_EMBED_MODEL, hash, message)
      }
    }
    return true
  }
}
