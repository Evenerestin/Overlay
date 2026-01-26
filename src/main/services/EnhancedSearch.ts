/**
 * EnhancedSearch - Search with folder filtering, tags, and fuzzy matching
 */

import Fuse from 'fuse.js'
import { GifItem, SearchOptions, SearchResult } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'
import { GifOrganizer } from './GifOrganizer'

export class EnhancedSearch {
  private db = getDatabaseManager()
  private gifOrganizer: GifOrganizer

  constructor(gifOrganizer: GifOrganizer) {
    this.gifOrganizer = gifOrganizer
  }

  /**
   * Main search function
   */
  async search(options: SearchOptions): Promise<SearchResult> {
    let gifs: GifItem[] = []

    // Step 1: Get base set of GIFs based on type and folder filters
    if (options.folders && options.folders.length > 0) {
      // Search in specific folders
      gifs = this.getGifsInFolders(options.folders)
    } else {
      // Search all GIFs
      gifs = this.gifOrganizer.getAllGifs()
    }

    // Step 2: Apply filters
    gifs = this.applyFilters(gifs, options)

    // Step 3: Apply text search with fuzzy matching
    if (options.query && options.query.trim()) {
      gifs = this.fuzzySearch(gifs, options.query)
    }

    // Step 4: Sort results
    gifs = this.sortResults(gifs, options.sortBy || 'relevance', options.sortOrder || 'desc')

    // Step 5: Calculate facets (for UI filters)
    const facets = this.calculateFacets(gifs)

    return {
      items: gifs,
      totalCount: gifs.length,
      facets
    }
  }

  /**
   * Get GIFs in specific folders
   */
  private getGifsInFolders(folderIds: string[]): GifItem[] {
    const gifs: GifItem[] = []

    for (const folderId of folderIds) {
      const folderGifs = this.gifOrganizer.getGifsInFolder(folderId)
      gifs.push(...folderGifs)
    }

    // Remove duplicates (GIFs can be in multiple folders)
    const uniqueGifs = new Map<string, GifItem>()
    for (const gif of gifs) {
      uniqueGifs.set(gif.id, gif)
    }

    return Array.from(uniqueGifs.values())
  }

  /**
   * Apply filters to GIF list
   */
  private applyFilters(gifs: GifItem[], options: SearchOptions): GifItem[] {
    let filtered = [...gifs]

    // Filter by type
    if (options.type && options.type !== 'all') {
      filtered = filtered.filter((gif) => gif.type === options.type)
    }

    // Filter by favorite
    if (options.isFavorite !== undefined) {
      filtered = filtered.filter((gif) => gif.isFavorite === options.isFavorite)
    }

    // Filter by included tags (OR logic)
    if (options.includeTags && options.includeTags.length > 0) {
      filtered = filtered.filter((gif) =>
        options.includeTags!.some((tag) =>
          gif.tags.some((gifTag) => gifTag.toLowerCase().includes(tag.toLowerCase()))
        )
      )
    }

    // Filter by excluded tags (NOT logic)
    if (options.excludeTags && options.excludeTags.length > 0) {
      filtered = filtered.filter(
        (gif) =>
          !options.excludeTags!.some((tag) =>
            gif.tags.some((gifTag) => gifTag.toLowerCase().includes(tag.toLowerCase()))
          )
      )
    }

    // Filter by minimum usage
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
   * Fuzzy search using Fuse.js
   */
  private fuzzySearch(gifs: GifItem[], query: string): GifItem[] {
    const fuse = new Fuse(gifs, {
      keys: [
        { name: 'title', weight: 0.6 },
        { name: 'tags', weight: 0.3 },
        { name: 'notes', weight: 0.1 }
      ],
      threshold: 0.4,
      includeScore: true,
      ignoreLocation: true
    })

    const results = fuse.search(query)
    return results.map((result) => result.item)
  }

  /**
   * Sort results
   */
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
        // Keep fuzzy search order
        break
    }

    if (sortOrder === 'asc') {
      sorted.reverse()
    }

    return sorted
  }

  /**
   * Calculate facets for filtering UI
   */
  private calculateFacets(gifs: GifItem[]) {
    // Count tags
    const tagCounts = new Map<string, number>()
    for (const gif of gifs) {
      for (const tag of gif.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) || 0) + 1)
      }
    }

    const tags = Array.from(tagCounts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20) // Top 20 tags

    // Count folders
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

  /**
   * Search in current folder only
   */
  async searchInFolder(folderId: string, query: string): Promise<GifItem[]> {
    const result = await this.search({
      query,
      folders: [folderId]
    })
    return result.items
  }

  /**
   * Search in current folder + subfolders
   */
  async searchInFolderRecursive(folderId: string, query: string): Promise<GifItem[]> {
    const folderIds = await this.getAllDescendantFolders(folderId)
    folderIds.push(folderId)

    const result = await this.search({
      query,
      folders: folderIds
    })
    return result.items
  }

  /**
   * Get all descendant folder IDs
   */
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

  /**
   * Get suggested tags based on input
   */
  getSuggestedTags(input: string): string[] {
    const allTags = this.getAllTags()

    if (!input) {
      return allTags.slice(0, 10) // Return top 10
    }

    const filtered = allTags.filter((tag) => tag.toLowerCase().includes(input.toLowerCase()))

    return filtered.slice(0, 10)
  }

  /**
   * Get all unique tags from all GIFs
   */
  private getAllTags(): string[] {
    const tags = new Set<string>()

    const localTags = this.db.all<{ tags: string }>('SELECT tags FROM local_gifs')
    const bookmarkTags = this.db.all<{ tags: string }>('SELECT tags FROM bookmarked_gifs')

    for (const row of [...localTags, ...bookmarkTags]) {
      const gifTags = JSON.parse(row.tags || '[]')
      for (const tag of gifTags) {
        tags.add(tag)
      }
    }

    return Array.from(tags).sort()
  }
}
