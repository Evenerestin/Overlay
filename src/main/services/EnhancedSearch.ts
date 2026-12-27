import Fuse from 'fuse.js'
import { TagInfo } from '../../shared/ipc-contract'
import { GifItem, SearchOptions, SearchResult } from '../../shared/types'
import type { Embedder } from '../ai/Embedder'
import type { EmbeddingStore } from '../ai/EmbeddingStore'
import { dot } from '../ai/vectorMath'
import { getDatabaseManager } from '../database/Database'
import log from '../logger'
import { GifOrganizer } from './GifOrganizer'

export interface SemanticDeps {
  store: Pick<EmbeddingStore, 'getAllVectors'>
  embedder: Embedder
  enabled: () => boolean
  /** Override for tests; defaults to TEXT_EMBED_TIMEOUT_MS. */
  textEmbedTimeoutMs?: number
}

/**
 * Max wait for the query embedding. The first request blocks on model load
 * (possibly a ~150 MB download) and can queue behind backfill image embeds;
 * search must stay responsive, so it degrades to fuzzy-only instead.
 */
export const TEXT_EMBED_TIMEOUT_MS = 1500
/** Min gap between repeated "semantic unavailable" warnings (avoid per-keystroke spam). */
const FALLBACK_LOG_INTERVAL_MS = 60_000

/**
 * Raw CLIP cosine at/above which a gif can count as a semantic match. Text-to-image
 * cosines are compressed (unrelated GIFs score about 0.21-0.24, real matches 0.26-0.31
 * for ViT-B/32), so an absolute cut alone lets almost everything through.
 */
const SEM_MATCH_THRESHOLD = 0.25
/** A semantic match must also be within this much of the best score for the query. */
const SEM_RELATIVE_MARGIN = 0.02
/** Linear rescale of raw cosine into [0, 1]: clamp((sem - OFFSET) / RANGE). */
const SEM_SCALE_OFFSET = 0.15
const SEM_SCALE_RANGE = 0.2

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

export class EnhancedSearch {
  private db = getDatabaseManager()
  private gifOrganizer: GifOrganizer
  private semantic?: SemanticDeps
  private lastFallbackLog = 0
  private embedInFlight: { query: string; promise: Promise<Float32Array> } | null = null
  private embedFollowUp: Promise<{ query: string; vec: Float32Array }> | null = null
  private latestEmbedQuery = ''

  constructor(gifOrganizer: GifOrganizer, semantic?: SemanticDeps) {
    this.gifOrganizer = gifOrganizer
    this.semantic = semantic
  }

  /**
   * Starts the worker and loads the text model ahead of the first query, which would
   * otherwise hit the timeout while the model loads and get fuzzy-only results.
   */
  warmUp(): void {
    const sem = this.semantic
    if (!sem || !sem.enabled() || this.embedInFlight) return
    this.coalescedEmbed(sem, 'a gif').catch((err) => log.debug('Search warm-up failed:', err))
  }

  async search(options: SearchOptions): Promise<SearchResult> {
    let gifs: GifItem[] = []

    if (options.noFolder) {
      gifs = this.gifOrganizer.getUnorganizedGifs()
    } else if (options.folders && options.folders.length > 0) {
      gifs = this.getGifsInFolders(options.folders)
    } else {
      gifs = this.gifOrganizer.getAllGifs()
    }

    gifs = this.applyFilters(gifs, options)

    if (options.query && options.query.trim()) {
      gifs = await this.hybridSearch(gifs, options.query.trim())
    }

    gifs = this.sortResults(gifs, options.sortBy || 'relevance', options.sortOrder || 'desc')

    const facets = this.calculateFacets(gifs)

    return {
      items: gifs,
      totalCount: gifs.length,
      facets
    }
  }

  private getGifsInFolders(folderIds: string[]): GifItem[] {
    const gifs: GifItem[] = []

    for (const folderId of folderIds) {
      const folderGifs = this.gifOrganizer.getGifsInFolder(folderId)
      gifs.push(...folderGifs)
    }

    const uniqueGifs = new Map<string, GifItem>()
    for (const gif of gifs) {
      uniqueGifs.set(gif.id, gif)
    }

    return Array.from(uniqueGifs.values())
  }

  private applyFilters(gifs: GifItem[], options: SearchOptions): GifItem[] {
    let filtered = [...gifs]

    if (options.type && options.type !== 'all') {
      filtered = filtered.filter((gif) => gif.type === options.type)
    }

    if (options.isFavorite !== undefined) {
      filtered = filtered.filter((gif) => gif.isFavorite === options.isFavorite)
    }

    if (options.includeTags && options.includeTags.length > 0) {
      filtered = filtered.filter((gif) =>
        options.includeTags!.some((tag) =>
          gif.tags.some((gifTag) => gifTag.toLowerCase().includes(tag.toLowerCase()))
        )
      )
    }

    if (options.excludeTags && options.excludeTags.length > 0) {
      filtered = filtered.filter(
        (gif) =>
          !options.excludeTags!.some((tag) =>
            gif.tags.some((gifTag) => gifTag.toLowerCase().includes(tag.toLowerCase()))
          )
      )
    }

    if (options.minUsage !== undefined) {
      filtered = filtered.filter((gif) => gif.timesUsed >= options.minUsage!)
    }

    // Filter by date added
    if (options.addedAfter) {
      filtered = filtered.filter((gif) => gif.dateAdded >= options.addedAfter!)
    }

    return filtered
  }

  /**
   * Fuzzy + (optional) CLIP semantic scoring. Returns matching gifs ordered by
   * combined score (desc). Falls back to fuzzy-only if semantics are disabled
   * or the text embedding fails (e.g. model not downloaded / offline).
   */
  private async hybridSearch(gifs: GifItem[], query: string): Promise<GifItem[]> {
    const fuzzy = this.fuzzyScores(gifs, query)
    const semantic = await this.semanticScores(query)

    let best = Number.NEGATIVE_INFINITY
    for (const gif of gifs) {
      const sem = semantic?.get(`${gif.type}:${gif.id}`)
      if (sem !== undefined && sem > best) best = sem
    }
    const semCutoff = Math.max(SEM_MATCH_THRESHOLD, best - SEM_RELATIVE_MARGIN)

    const scored: { gif: GifItem; score: number }[] = []
    for (const gif of gifs) {
      const k = `${gif.type}:${gif.id}`
      const f = fuzzy.get(k)
      const sem = semantic?.get(k)
      const semMatch = sem !== undefined && sem >= semCutoff
      if (f === undefined && !semMatch) continue
      const semScaled = sem === undefined ? 0 : clamp01((sem - SEM_SCALE_OFFSET) / SEM_SCALE_RANGE)
      const score = semantic ? 0.5 * (f ?? 0) + 0.5 * semScaled : (f ?? 0)
      scored.push({ gif, score })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.map((s) => s.gif)
  }

  /** Map of "type:id" -> raw cosine similarity, or null when semantics are unavailable. */
  private async semanticScores(query: string): Promise<Map<string, number> | null> {
    const sem = this.semantic
    if (!sem || !sem.enabled()) return null
    try {
      const textVec = await this.embedWithTimeout(sem, query)
      const out = new Map<string, number>()
      for (const { key, vector } of sem.store.getAllVectors(sem.embedder.modelId)) {
        out.set(`${key.type}:${key.id}`, dot(textVec, vector))
      }
      return out
    } catch (err) {
      const now = Date.now()
      if (now - this.lastFallbackLog >= FALLBACK_LOG_INTERVAL_MS) {
        this.lastFallbackLog = now
        log.warn('Semantic search unavailable, falling back to fuzzy only:', err)
      } else {
        log.debug('Semantic search unavailable:', err)
      }
      return null
    }
  }

  private embedWithTimeout(sem: SemanticDeps, query: string): Promise<Float32Array> {
    const ms = sem.textEmbedTimeoutMs ?? TEXT_EMBED_TIMEOUT_MS
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Text embedding timed out after ${ms} ms`)), ms)
    })
    const embed = this.coalescedEmbed(sem, query)
    embed.catch(() => undefined) // a late rejection after the timeout must not go unhandled
    return Promise.race([embed, timeout]).finally(() => clearTimeout(timer))
  }

  /**
   * At most one embedText runs on the worker at a time (a timed-out call keeps
   * running there). An identical query reuses the in-flight promise; a different
   * one waits for it to settle, then a single follow-up call embeds the latest
   * query. Callers whose query was superseded meanwhile get a rejection.
   */
  private coalescedEmbed(sem: SemanticDeps, query: string): Promise<Float32Array> {
    this.latestEmbedQuery = query
    const current = this.embedInFlight
    if (!current) return this.startEmbed(sem, query)
    if (current.query === query) return current.promise
    if (!this.embedFollowUp) {
      this.embedFollowUp = current.promise
        .then(
          () => undefined,
          () => undefined
        )
        .then(() => {
          this.embedFollowUp = null
          const q = this.latestEmbedQuery
          return this.startEmbed(sem, q).then((vec) => ({ query: q, vec }))
        })
    }
    return this.embedFollowUp.then((r) => {
      if (r.query !== query) throw new Error('Text embedding superseded by a newer query')
      return r.vec
    })
  }

  private startEmbed(sem: SemanticDeps, query: string): Promise<Float32Array> {
    const promise = sem.embedder.embedText(query)
    const entry = { query, promise }
    this.embedInFlight = entry
    const clear = () => {
      if (this.embedInFlight === entry) this.embedInFlight = null
    }
    promise.then(clear, clear)
    return promise
  }

  /** Map of "type:id" -> fuzzy similarity (1 - fuse score) for fuzzy matches only. */
  private fuzzyScores(gifs: GifItem[], query: string): Map<string, number> {
    const fuse = new Fuse(gifs, {
      keys: [
        { name: 'title', weight: 0.6 },
        { name: 'tags', weight: 0.3 },
        { name: 'notes', weight: 0.1 },
        { name: 'aiDescription', weight: 0.3 }
      ],
      threshold: 0.4,
      includeScore: true,
      ignoreLocation: true
    })

    const out = new Map<string, number>()
    for (const r of fuse.search(query)) {
      out.set(`${r.item.type}:${r.item.id}`, 1 - (r.score ?? 1))
    }
    return out
  }

  private sortResults(
    gifs: GifItem[],
    sortBy: SearchOptions['sortBy'],
    sortOrder: 'asc' | 'desc'
  ): GifItem[] {
    const sorted = [...gifs]

    switch (sortBy) {
      case 'recent':
        sorted.sort((a, b) => b.dateAdded.getTime() - a.dateAdded.getTime())
        break

      case 'usage':
        sorted.sort((a, b) => b.timesUsed - a.timesUsed)
        break

      case 'name':
        sorted.sort((a, b) => {
          const nameA = (a.title || '').toLowerCase()
          const nameB = (b.title || '').toLowerCase()
          return nameA.localeCompare(nameB)
        })
        break

      case 'size':
        sorted.sort((a, b) => {
          const sizeA = a.type === 'local' ? a.fileSize : 0
          const sizeB = b.type === 'local' ? b.fileSize : 0
          return sizeB - sizeA
        })
        break

      case 'relevance':
      default:
        break
    }

    if (sortOrder === 'asc') {
      sorted.reverse()
    }

    return sorted
  }

  private calculateFacets(gifs: GifItem[]) {
    const tagCounts = new Map<string, number>()
    for (const gif of gifs) {
      for (const tag of gif.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
      }
    }

    const tags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20)

    const folderCounts = new Map<string, number>()
    for (const gif of gifs) {
      if (gif.folderId) {
        folderCounts.set(gif.folderId, (folderCounts.get(gif.folderId) || 0) + 1)
      }
    }

    const folders = Array.from(folderCounts.entries()).map(([folderId, count]) => ({
      folderId,
      count
    }))

    return { tags, folders }
  }

  async searchInFolder(folderId: string, query: string): Promise<GifItem[]> {
    const result = await this.search({
      query,
      folders: [folderId]
    })
    return result.items
  }

  async searchInFolderRecursive(folderId: string, query: string): Promise<GifItem[]> {
    const folderIds = await this.getAllDescendantFolders(folderId)
    folderIds.push(folderId)

    const result = await this.search({
      query,
      folders: folderIds
    })
    return result.items
  }

  private async getAllDescendantFolders(folderId: string): Promise<string[]> {
    const descendants: string[] = []

    const children = this.db.all<{ id: string }>('SELECT id FROM folders WHERE parent_id = ?', [
      folderId
    ])

    for (const child of children) {
      descendants.push(child.id)
      const childDescendants = await this.getAllDescendantFolders(child.id)
      descendants.push(...childDescendants)
    }

    return descendants
  }

  getSuggestedTags(input: string): string[] {
    const allTags = this.getAllTags()

    if (!input) {
      return allTags.slice(0, 10)
    }

    const filtered = allTags.filter((tag) => tag.toLowerCase().includes(input.toLowerCase()))

    return filtered.slice(0, 10)
  }

  getAllTagsWithCounts(): TagInfo[] {
    const counts = new Map<string, number>()

    const localTags = this.db.all<{ tags: string }>('SELECT tags FROM local_gifs')
    const bookmarkTags = this.db.all<{ tags: string }>('SELECT tags FROM bookmarked_gifs')

    for (const row of [...localTags, ...bookmarkTags]) {
      const gifTags = JSON.parse(row.tags || '[]') as string[]
      for (const tag of gifTags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1)
      }
    }

    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag))
  }

  private getAllTags(): string[] {
    return this.getAllTagsWithCounts().map((t) => t.tag)
  }
}
