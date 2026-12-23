import Fuse from 'fuse.js'
import { TagInfo } from '../../shared/ipc-contract'
import { GifItem, SearchOptions, SearchResult } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'
import { GifOrganizer } from './GifOrganizer'

export class EnhancedSearch {
  private db = getDatabaseManager()
  private gifOrganizer: GifOrganizer

  constructor(gifOrganizer: GifOrganizer) {
    this.gifOrganizer = gifOrganizer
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
      gifs = this.fuzzySearch(gifs, options.query)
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
