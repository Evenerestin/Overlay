import log from '../logger'
import { OLLAMA_EMBED_MODEL } from './constants'
import type { OllamaClient } from './OllamaClient'

/**
 * Max wait for a query embedding. The first request blocks on model load
 * (for CLIP possibly a ~150 MB download) and can queue behind backfill embeds;
 * search must stay responsive, so it goes on without that source instead.
 */
export const TEXT_EMBED_TIMEOUT_MS = 1500
/** Min gap between repeated "unavailable" warnings (avoid per-keystroke spam). */
const FALLBACK_LOG_INTERVAL_MS = 60_000
/** EmbeddingGemma's required query prefix. */
const OLLAMA_QUERY_PREFIX = 'task: search result | query: '

/**
 * Embeds a search query with the local Ollama text model. The request keeps the
 * client's default (long) timeout: QueryEmbedder stops the search waiting, but
 * aborting the request would cancel a cold model load before it finishes.
 */
export function ollamaQueryEmbedder(
  ollama: Pick<OllamaClient, 'embed'>
): (query: string) => Promise<Float32Array> {
  return async (query) => {
    const [vector] = await ollama.embed(OLLAMA_EMBED_MODEL, [OLLAMA_QUERY_PREFIX + query])
    return vector as Float32Array
  }
}

/**
 * Query embedding for one search source: bounded by a timeout, coalesced, and
 * with failures logged at a throttled rate. Use one instance per source so they
 * don't share in-flight state.
 */
export class QueryEmbedder {
  private lastFallbackLog = 0
  private inFlight: { query: string; promise: Promise<Float32Array> } | null = null
  private followUp: Promise<{ query: string; vec: Float32Array }> | null = null
  private latestQuery = ''

  constructor(
    private readonly embed: (query: string) => Promise<Float32Array>,
    private readonly source: string,
    private readonly timeoutMs: number = TEXT_EMBED_TIMEOUT_MS
  ) {}

  /**
   * Starts loading the model ahead of the first query, which would otherwise hit the
   * timeout while it loads. Skipped while an embed is already running.
   */
  warmUp(): void {
    if (this.inFlight) return
    this.coalesced('a gif').catch((err) => log.debug(`${this.source} warm-up failed:`, err))
  }

  /** Applies `use` to the query vector, or returns null if this source is unavailable. */
  async run<T>(query: string, use: (vector: Float32Array) => T): Promise<T | null> {
    try {
      return use(await this.embedWithTimeout(query))
    } catch (err) {
      const now = Date.now()
      if (now - this.lastFallbackLog >= FALLBACK_LOG_INTERVAL_MS) {
        this.lastFallbackLog = now
        log.warn(`${this.source} unavailable, searching without it:`, err)
      } else {
        log.debug(`${this.source} unavailable:`, err)
      }
      return null
    }
  }

  private embedWithTimeout(query: string): Promise<Float32Array> {
    const ms = this.timeoutMs
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Text embedding timed out after ${ms} ms`)), ms)
    })
    const embed = this.coalesced(query)
    embed.catch(() => undefined) // a late rejection after the timeout must not go unhandled
    return Promise.race([embed, timeout]).finally(() => clearTimeout(timer))
  }

  /**
   * At most one embed call runs at a time (a timed-out call keeps running). An
   * identical query reuses the in-flight promise; a different one waits for it
   * to settle, then a single follow-up call embeds the latest query. Callers
   * whose query was superseded meanwhile get a rejection.
   */
  private coalesced(query: string): Promise<Float32Array> {
    this.latestQuery = query
    const current = this.inFlight
    if (!current) return this.start(query)
    if (current.query === query) return current.promise
    if (!this.followUp) {
      this.followUp = current.promise
        .then(
          () => undefined,
          () => undefined
        )
        .then(() => {
          this.followUp = null
          const q = this.latestQuery
          return this.start(q).then((vec) => ({ query: q, vec }))
        })
    }
    return this.followUp.then((r) => {
      if (r.query !== query) throw new Error('Text embedding superseded by a newer query')
      return r.vec
    })
  }

  private start(query: string): Promise<Float32Array> {
    const promise = this.embed(query)
    const entry = { query, promise }
    this.inFlight = entry
    const clear = () => {
      if (this.inFlight === entry) this.inFlight = null
    }
    promise.then(clear, clear)
    return promise
  }
}
