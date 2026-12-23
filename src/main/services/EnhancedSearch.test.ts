import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { LocalGif } from '../../shared/types'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from '../database/Database'
import type { EnhancedSearch as EnhancedSearchClass } from './EnhancedSearch'
import type { GifOrganizer as GifOrganizerClass } from './GifOrganizer'

// EnhancedSearch/GifOrganizer both statically import Database.ts, which
// statically imports node:sqlite — unavailable before Node 22.5. That makes
// the module itself unimportable (not just its DB-touching code paths) on
// older Node, so every test here — even ones that never touch the database —
// has to gate behind dynamic import + this availability check.
const sqliteAvailable = await hasNodeSqlite()

// Minimal valid 1x1 transparent GIF89a, so sharp's metadata/thumbnail calls
// succeed instead of falling back to the copy-as-thumbnail error path.
const ONE_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')

function makeLocalGif(overrides: Partial<LocalGif> = {}): LocalGif {
  return {
    type: 'local',
    id: overrides.id ?? 'gif-1',
    title: overrides.title ?? 'Cat Dancing',
    filePath: '/tmp/gif.gif',
    thumbnailPath: '/tmp/gif.jpg',
    fileSize: overrides.fileSize ?? 100,
    width: 100,
    height: 100,
    folderId: overrides.folderId ?? null,
    tags: overrides.tags ?? [],
    sourceUrl: null,
    dateAdded: overrides.dateAdded ?? new Date('2024-01-01'),
    dateModified: undefined,
    timesUsed: overrides.timesUsed ?? 0,
    lastUsed: null,
    isFavorite: overrides.isFavorite ?? false,
    notes: overrides.notes ?? null
  }
}

describe.skipIf(!sqliteAvailable)('EnhancedSearch (pure filtering/sorting logic)', () => {
  let EnhancedSearch: typeof EnhancedSearchClass

  beforeAll(async () => {
    ;({ EnhancedSearch } = await import('./EnhancedSearch'))
  })

  const fixtures = [
    makeLocalGif({ id: 'a', title: 'Cat Dancing', tags: ['cat', 'dance'], timesUsed: 5 }),
    makeLocalGif({
      id: 'b',
      title: 'Dog Barking',
      tags: ['dog'],
      timesUsed: 20,
      isFavorite: true,
      dateAdded: new Date('2024-06-01')
    }),
    makeLocalGif({ id: 'c', title: 'Cat Sleeping', tags: ['cat', 'sleep'], fileSize: 9999 })
  ]

  function makeSearch(): EnhancedSearchClass {
    const fakeOrganizer = {
      getAllGifs: () => fixtures,
      getGifsInFolder: (folderId: string) => fixtures.filter((g) => g.folderId === folderId)
    } as unknown as GifOrganizerClass
    return new EnhancedSearch(fakeOrganizer)
  }

  it('filters by favorite status', async () => {
    const result = await makeSearch().search({ query: '', isFavorite: true })
    expect(result.items.map((g) => g.id)).toEqual(['b'])
  })

  it('filters by included tags', async () => {
    const result = await makeSearch().search({ query: '', includeTags: ['cat'] })
    expect(result.items.map((g) => g.id).sort()).toEqual(['a', 'c'])
  })

  it('filters by excluded tags', async () => {
    const result = await makeSearch().search({ query: '', excludeTags: ['cat'] })
    expect(result.items.map((g) => g.id)).toEqual(['b'])
  })

  it('filters by minimum usage', async () => {
    const result = await makeSearch().search({ query: '', minUsage: 10 })
    expect(result.items.map((g) => g.id)).toEqual(['b'])
  })

  it('finds items by fuzzy title match', async () => {
    const result = await makeSearch().search({ query: 'Cat' })
    expect(result.items.map((g) => g.id).sort()).toEqual(['a', 'c'])
  })

  it('sorts by usage descending by default', async () => {
    const result = await makeSearch().search({ query: '', sortBy: 'usage' })
    expect(result.items.map((g) => g.id)).toEqual(['b', 'a', 'c'])
  })

  it('sorts by size ascending when requested', async () => {
    const result = await makeSearch().search({ query: '', sortBy: 'size', sortOrder: 'asc' })
    expect(result.items.map((g) => g.id)).toEqual(['b', 'a', 'c'])
  })

  it('computes tag facets across the result set', async () => {
    const result = await makeSearch().search({ query: '' })
    const catFacet = result.facets?.tags.find((t) => t.tag === 'cat')
    expect(catFacet?.count).toBe(2)
  })
})

describe.skipIf(!sqliteAvailable)('EnhancedSearch.getSuggestedTags (with a real database)', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let initializeDatabase: typeof DatabaseModule.initializeDatabase
  let EnhancedSearch: typeof EnhancedSearchClass
  let GifOrganizer: typeof GifOrganizerClass
  let search: EnhancedSearchClass
  let organizer: GifOrganizerClass

  beforeAll(async () => {
    const dbMod = await import('../database/Database')
    closeDatabase = dbMod.closeDatabase
    initializeDatabase = dbMod.initializeDatabase
    ;({ EnhancedSearch } = await import('./EnhancedSearch'))
    ;({ GifOrganizer } = await import('./GifOrganizer'))
  })

  beforeEach(async () => {
    const dbPath = path.join(app.getPath('userData'), 'data', 'gifs.db')
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath)
    await initializeDatabase()
    organizer = new GifOrganizer()
    search = new EnhancedSearch(organizer)
  })

  afterEach(() => {
    closeDatabase()
  })

  it('suggests tags matching the input, case-insensitively', async () => {
    await organizer.addBookmark({ url: 'https://example.com/a.gif', tags: ['Reaction', 'funny'] })
    await organizer.addBookmark({ url: 'https://example.com/b.gif', tags: ['reaction-shot'] })

    expect(search.getSuggestedTags('react').sort()).toEqual(['Reaction', 'reaction-shot'])
  })

  it('getAllTagsWithCounts returns true global counts across local gifs and bookmarks, sorted alphabetically', async () => {
    await organizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF, tags: ['cat'] })
    await organizer.addBookmark({ url: 'https://example.com/b.gif', tags: ['cat', 'dog'] })
    await organizer.addBookmark({ url: 'https://example.com/c.gif', tags: ['dog'] })

    expect(search.getAllTagsWithCounts()).toEqual([
      { tag: 'cat', count: 2 },
      { tag: 'dog', count: 2 }
    ])
  })

  it('the noFolder option returns only gifs with no folder assignment, as a pure computed filter', async () => {
    const unassigned = await organizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF })
    const assigned = await organizer.addLocalGif({ fileName: 'b.gif', fileData: ONE_PIXEL_GIF })
    // 'all' is one of the four system view rows seeded by default — reused
    // here purely as a valid folders.id to satisfy the foreign key.
    await organizer.assignToFolder(assigned.id, 'all', 'local')

    const result = await search.search({ query: '', noFolder: true })

    expect(result.items.map((g) => g.id)).toEqual([unassigned.id])
  })
})
