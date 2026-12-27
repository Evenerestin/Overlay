import Fuse from 'fuse.js'
import { TagInfo } from '../../shared/ipc-contract'
import { GifItem, GifKey, SearchOptions, SearchResult } from '../../shared/types'
import type { Embedder } from '../ai/Embedder'
import type { EmbeddingStore } from '../ai/EmbeddingStore'
import { QueryEmbedder } from '../ai/queryEmbedder'
import { reciprocalRankFusion } from '../ai/rrf'
import { dot, normalize } from '../ai/vectorMath'
import { getDatabaseManager } from '../database/Database'
import { GifOrganizer } from './GifOrganizer'

export interface SemanticDeps {
  store: Pick<EmbeddingStore, 'getAllVectors'>
  embedder: Embedder
  enabled: () => boolean
  /** Override for tests; applies to both sources. Defaults to TEXT_EMBED_TIMEOUT_MS. */
  textEmbedTimeoutMs?: number
  /** Vectors of GIF descriptions, searched alongside CLIP. */
  description?: {
    embedQuery: (query: string) => Promise<Float32Array>
    getVectors: () => StoredVector[]
    enabled: () => boolean
  }
}

type StoredVector = { key: GifKey; vector: Float32Array }

/**
 * Raw CLIP cosine at/above which a gif can count as a semantic match. Text-to-image
 * cosines are compressed (unrelated GIFs score about 0.21-0.24, real matches 0.26-0.31
 * for ViT-B/32), so an absolute cut alone lets almost everything through.
 */
const SEM_MATCH_THRESHOLD = 0.25
/** A CLIP match must also be within this much of the best CLIP score for the query. */
const SEM_RELATIVE_MARGIN = 0.02
/** Cosine between query and description vectors at/above which a gif matches. */
export const DESC_MATCH_THRESHOLD = 0.35

/**
 * "type:id" keys of the candidates whose cosine reaches the threshold and, when a
 * margin is given, is within it of the best candidate's cosine; best first.
 */
function rankByCosine(
  query: Float32Array,
  stored: StoredVector[],
  threshold: number,
  candidates: Map<string, GifItem>,
  margin = Number.POSITIVE_INFINITY
): string[] {
  const unitQuery = normalize(query)
  const scored = stored
    .map(({ key, vector }) => ({
      id: `${key.type}:${key.id}`,
      cosine: dot(unitQuery, normalize(vector))
    }))
    .filter((m) => candidates.has(m.id))
    .sort((a, b) => b.cosine - a.cosine)
  const cutoff = Math.max(threshold, (scored[0]?.cosine ?? 0) - margin)
  return scored.filter((m) => m.cosine >= cutoff).map((m) => m.id)
}

export class EnhancedSearch {
  private db = getDatabaseManager()
  private gifOrganizer: GifOrganizer
  private semantic?: SemanticDeps
  private clipQuery?: QueryEmbedder
  private descriptionQuery?: QueryEmbedder

  constructor(gifOrganizer: GifOrganizer, semantic?: SemanticDeps) {
    this.gifOrganizer = gifOrganizer
    this.semantic = semantic
    if (!semantic) return
    const { embedder, description, textEmbedTimeoutMs } = semantic
    this.clipQuery = new QueryEmbedder(
      (q) => embedder.embedText(q),
      'Semantic search',
      textEmbedTimeoutMs
    )
    if (description) {
      this.descriptionQuery = new QueryEmbedder(
        description.embedQuery,
        'Description search',
        textEmbedTimeoutMs
      )
    }
  }

  /**
   * Starts the worker and loads the text model ahead of the first query, which would
   * otherwise hit the timeout while the model loads and get fuzzy-only results.
   */
  warmUp(): void {
    const sem = this.semantic
    if (!sem) return
    if (sem.enabled()) this.clipQuery?.warmUp()
    if (sem.description?.enabled()) this.descriptionQuery?.warmUp()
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
   * Fuzzy, CLIP and description-vector matches fused by rank (RRF). Returns the
   * union ordered by fused score; a source that is disabled or unavailable
   * (e.g. model not downloaded, Ollama not running) is left out.
   */
  private async hybridSearch(gifs: GifItem[], query: string): Promise<GifItem[]> {
    const byKey = new Map(gifs.map((gif) => [`${gif.type}:${gif.id}`, gif]))
    const fuzzy = [...this.fuzzyScores(gifs, query).keys()]
    // In parallel, so the two timeouts don't add up.
    const [clip, description] = await Promise.all([
      this.clipMatches(query, byKey),
      this.descriptionMatches(query, byKey)
    ])

    return [...reciprocalRankFusion([fuzzy, clip, description])]
      .sort((a, b) => b[1] - a[1])
      .map(([key]) => byKey.get(key) as GifItem)
  }

  private async clipMatches(query: string, candidates: Map<string, GifItem>): Promise<string[]> {
    const sem = this.semantic
    if (!sem || !this.clipQuery || !sem.enabled()) return []
    const matches = await this.clipQuery.run(query, (vector) =>
      rankByCosine(
        vector,
        sem.store.getAllVectors(sem.embedder.modelId),
        SEM_MATCH_THRESHOLD,
        candidates,
        SEM_RELATIVE_MARGIN
      )
    )
    return matches ?? []
  }

  private async descriptionMatches(
    query: string,
    candidates: Map<string, GifItem>
  ): Promise<string[]> {
    const description = this.semantic?.description
    if (!description || !this.descriptionQuery || !description.enabled()) return []
    const matches = await this.descriptionQuery.run(query, (vector) =>
      rankByCosine(vector, description.getVectors(), DESC_MATCH_THRESHOLD, candidates)
    )
    return matches ?? []
  }

  /** Map of "type:id" -> fuzzy similarity (1 - fuse score) for fuzzy matches, best first. */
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
