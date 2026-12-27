import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { LocalGif } from '../../shared/types'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import { OllamaClient } from '../ai/OllamaClient'
import { ollamaQueryEmbedder } from '../ai/queryEmbedder'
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
    notes: overrides.notes ?? null,
    aiDescription: overrides.aiDescription ?? null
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

describe.skipIf(!sqliteAvailable)('EnhancedSearch (hybrid semantic search)', () => {
  let EnhancedSearch: typeof EnhancedSearchClass

  beforeAll(async () => {
    ;({ EnhancedSearch } = await import('./EnhancedSearch'))
  })

  // 2-D unit vectors: query "happy" maps to [1, 0]; dot product == cosine.
  const vec = (x: number, y: number) => new Float32Array([x, y])
  const fixtures = [
    makeLocalGif({ id: 'joy', title: 'Party Time', tags: [], folderId: 'f1' }),
    makeLocalGif({ id: 'joy2', title: 'Smiling Kid', tags: [], folderId: 'f2' }),
    makeLocalGif({ id: 'cat', title: 'Cat Dancing', tags: ['cat'] }),
    makeLocalGif({ id: 'meh', title: 'Rainy Window', tags: [] })
  ]
  const vectors: Record<string, Float32Array> = {
    joy: vec(0.6, 0.8), // sem 0.6 -> above threshold
    joy2: vec(0.6, 0.8),
    meh: vec(0.1, 0.995) // sem 0.1 -> below threshold
    // 'cat' has no embedding
  }

  function makeSearch(
    opts: { enabled?: boolean; embedFails?: boolean; embedHangs?: boolean } = {}
  ) {
    const fakeOrganizer = {
      getAllGifs: () => fixtures,
      getGifsInFolder: (folderId: string) => fixtures.filter((g) => g.folderId === folderId)
    } as unknown as GifOrganizerClass
    const store = {
      getAllVectors: () =>
        Object.entries(vectors).map(([id, vector]) => ({ key: { id, type: 'local' }, vector }))
    }
    const embedder = {
      modelId: 'test',
      dim: 2,
      embedImage: async () => vec(0, 0),
      embedText: async (text: string) => {
        if (opts.embedFails) throw new Error('model not downloaded')
        if (opts.embedHangs) return new Promise<Float32Array>(() => undefined)
        return text === 'happy' ? vec(1, 0) : vec(0, 1)
      },
      dispose: () => undefined
    }
    return new EnhancedSearch(fakeOrganizer, {
      store: store as never,
      embedder,
      enabled: () => opts.enabled ?? true,
      textEmbedTimeoutMs: 20
    })
  }

  it('returns semantic-only match above threshold', async () => {
    const result = await makeSearch().search({ query: 'happy' })
    const ids = result.items.map((g) => g.id)
    expect(ids).toContain('joy')
    expect(ids).not.toContain('meh')
  })

  it('keeps fuzzy-only matches for gifs without embeddings', async () => {
    const result = await makeSearch().search({ query: 'Cat' })
    expect(result.items.map((g) => g.id)).toContain('cat')
  })

  it('semantic disabled falls back to fuzzy only', async () => {
    const result = await makeSearch({ enabled: false }).search({ query: 'happy' })
    expect(result.items).toEqual([])
  })

  it('falls back to fuzzy only when embedText throws', async () => {
    const result = await makeSearch({ embedFails: true }).search({ query: 'Cat' })
    expect(result.items.map((g) => g.id)).toEqual(['cat'])
  })

  it('falls back to fuzzy only when embedText never resolves (timeout)', async () => {
    const result = await makeSearch({ embedHangs: true }).search({ query: 'Cat' })
    expect(result.items.map((g) => g.id)).toEqual(['cat'])
  })

  it('coalesces text embeddings: one in flight, identical query reused, latest query wins', async () => {
    const fakeOrganizer = { getAllGifs: () => fixtures } as unknown as GifOrganizerClass
    const resolvers: (() => void)[] = []
    const calls: string[] = []
    const embedder = {
      modelId: 'test',
      dim: 2,
      embedImage: async () => vec(0, 0),
      embedText: (text: string) => {
        calls.push(text)
        return new Promise<Float32Array>((res) => {
          resolvers.push(() => res(text === 'happy' ? vec(1, 0) : vec(0, 1)))
        })
      },
      dispose: () => undefined
    }
    const search = new EnhancedSearch(fakeOrganizer, {
      store: { getAllVectors: () => [] } as never,
      embedder,
      enabled: () => true,
      textEmbedTimeoutMs: 5
    })
    // Each search times out (5 ms) while the worker call stays pending.
    await search.search({ query: 'h' })
    await search.search({ query: 'h' })
    await search.search({ query: 'ha' })
    await search.search({ query: 'happy' })
    expect(calls).toEqual(['h'])
    resolvers[0]()
    await vi.waitFor(() => expect(calls).toEqual(['h', 'happy']))
    resolvers[1]()
  })

  it('warmUp embeds once ahead of the first query, and only when enabled', async () => {
    const calls: string[] = []
    const make = (enabled: boolean) =>
      new EnhancedSearch({ getAllGifs: () => fixtures } as unknown as GifOrganizerClass, {
        store: { getAllVectors: () => [] } as never,
        embedder: {
          modelId: 'test',
          dim: 2,
          embedImage: async () => vec(0, 0),
          embedText: (text: string) => {
            calls.push(text)
            return new Promise<Float32Array>(() => undefined)
          },
          dispose: () => undefined
        },
        enabled: () => enabled
      })
    make(false).warmUp()
    expect(calls).toEqual([])
    const search = make(true)
    search.warmUp()
    search.warmUp()
    expect(calls).toHaveLength(1)
  })

  it('keeps only semantic matches close to the best one', async () => {
    vectors.close = vec(0.59, 0.807) // 0.59: within the margin of joy's 0.6
    vectors.far = vec(0.3, 0.954) // 0.3: above the absolute threshold, far below the best
    fixtures.push(
      makeLocalGif({ id: 'close', title: 'Zzz', tags: [] }),
      makeLocalGif({ id: 'far', title: 'Qqq', tags: [] })
    )
    try {
      const ids = (await makeSearch().search({ query: 'happy' })).items.map((g) => g.id)
      expect(ids).toContain('close')
      expect(ids).not.toContain('far')
    } finally {
      fixtures.splice(-2)
      delete vectors.close
      delete vectors.far
    }
  })

  it('respects folder filter for semantic matches', async () => {
    const result = await makeSearch().search({ query: 'happy', folders: ['f2'] })
    expect(result.items.map((g) => g.id)).toEqual(['joy2'])
  })
})

describe.skipIf(!sqliteAvailable)('EnhancedSearch (RRF fusion with descriptions)', () => {
  let EnhancedSearch: typeof EnhancedSearchClass
  let DESC_MATCH_THRESHOLD: number

  beforeAll(async () => {
    ;({ EnhancedSearch, DESC_MATCH_THRESHOLD } = await import('./EnhancedSearch'))
  })

  const vec = (x: number, y: number) => new Float32Array([x, y])
  const fixtures = [
    makeLocalGif({ id: 'clip', title: 'Party Time' }),
    makeLocalGif({ id: 'desc', title: 'Smiling Kid' }),
    makeLocalGif({ id: 'both', title: 'Rainy Window' }),
    makeLocalGif({ id: 'weak', title: 'Blue Sky' }),
    makeLocalGif({ id: 'text', title: 'happy' })
  ]
  const organizer = { getAllGifs: () => fixtures } as unknown as GifOrganizerClass

  const hang = () => new Promise<Float32Array>(() => undefined)
  const entries = (vectors: Record<string, Float32Array>) =>
    Object.entries(vectors).map(([id, vector]) => ({
      key: { id, type: 'local' as const },
      vector
    }))

  function makeSearch(
    opts: {
      descEnabled?: boolean
      clipEnabled?: boolean
      clipQuery?: () => Promise<Float32Array>
      descQuery?: () => Promise<Float32Array>
    } = {}
  ) {
    const embedText = vi.fn(opts.clipQuery ?? (async () => vec(1, 0)))
    // Deliberately not unit length, as Ollama vectors may not be.
    const embedQuery = vi.fn(opts.descQuery ?? (async () => vec(2, 0)))
    const search = new EnhancedSearch(organizer, {
      store: {
        getAllVectors: () =>
          // Realistic CLIP cosines (0.30 and 0.29): close enough to both count as matches.
          entries({ clip: vec(0.3, 0.954), both: vec(0.29, 0.957) })
      },
      embedder: {
        modelId: 'test',
        dim: 2,
        embedImage: async () => vec(0, 0),
        embedText,
        dispose: () => undefined
      },
      enabled: () => opts.clipEnabled ?? true,
      textEmbedTimeoutMs: 20,
      description: {
        embedQuery,
        // 'weak' has a dot product of 2 with the query but a cosine of only ~0.1.
        getVectors: () => entries({ desc: vec(3, 4), both: vec(8, 6), weak: vec(1, 10) }),
        enabled: () => opts.descEnabled ?? true
      }
    })
    return { search, embedText, embedQuery }
  }

  const ids = async (search: EnhancedSearchClass) =>
    (await search.search({ query: 'happy' })).items.map((g) => g.id)

  it('includes a gif found only through its description vector', async () => {
    expect(await ids(makeSearch().search)).toContain('desc')
  })

  it('keeps a gif found only by CLIP when the description source is present', async () => {
    expect(await ids(makeSearch().search)).toContain('clip')
  })

  it('orders the union by RRF score', async () => {
    // fuzzy: text | CLIP: clip, both | description: both (0.8), desc (0.6)
    expect(await ids(makeSearch().search)).toEqual(['both', 'text', 'clip', 'desc'])
  })

  it('applies the description threshold to the cosine, not the dot product', async () => {
    expect(DESC_MATCH_THRESHOLD).toBe(0.35)
    expect(await ids(makeSearch().search)).not.toContain('weak')
  })

  it('works from descriptions when CLIP search is disabled', async () => {
    const { search, embedText } = makeSearch({ clipEnabled: false })
    expect(await ids(search)).toEqual(['text', 'both', 'desc'])
    expect(embedText).not.toHaveBeenCalled()
  })

  it('does not query Ollama when local AI is disabled', async () => {
    const { search, embedQuery } = makeSearch({ descEnabled: false })
    expect(await ids(search)).toEqual(['text', 'clip', 'both'])
    expect(embedQuery).not.toHaveBeenCalled()
  })

  it('returns the other sources when the description embedding times out', async () => {
    const { search } = makeSearch({ descQuery: hang })
    expect(await ids(search)).toEqual(['text', 'clip', 'both'])
  })

  it('returns the other sources when the description embedding fails', async () => {
    const { search } = makeSearch({
      descQuery: async () => {
        throw new TypeError('fetch failed')
      }
    })
    expect(await ids(search)).toEqual(['text', 'clip', 'both'])
  })

  it('returns the other sources when the CLIP embedding times out', async () => {
    const { search } = makeSearch({ clipQuery: hang })
    expect(await ids(search)).toEqual(['text', 'both', 'desc'])
  })

  it('runs both query embeddings in parallel', async () => {
    const { search, embedText, embedQuery } = makeSearch({ clipQuery: hang, descQuery: hang })
    const pending = ids(search)
    // Both started before either could time out.
    expect(embedText).toHaveBeenCalledTimes(1)
    expect(embedQuery).toHaveBeenCalledTimes(1)
    expect(await pending).toEqual(['text'])
  })

  it('stops waiting at 1500 ms without aborting a cold description request', async () => {
    const signals: AbortSignal[] = []
    let finishLoading: () => void = () => undefined
    const fetchStub = ((_url: unknown, init: RequestInit) => {
      const signal = init.signal as AbortSignal
      signals.push(signal)
      return new Promise<Response>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason))
        finishLoading = () => resolve(new Response(JSON.stringify({ embeddings: [[1, 0]] })))
      })
    }) as typeof fetch
    const search = new EnhancedSearch(organizer, {
      store: { getAllVectors: () => [] },
      embedder: {} as never,
      enabled: () => false,
      description: {
        embedQuery: ollamaQueryEmbedder(new OllamaClient({ fetch: fetchStub })),
        getVectors: () => entries({ desc: vec(1, 0) }),
        enabled: () => true
      }
    })

    expect(await ids(search)).toEqual(['text'])
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(signals[0]?.aborted).toBe(false)

    // The next search joins the request still in flight instead of piling up another.
    const next = ids(search)
    expect(signals).toHaveLength(1)
    finishLoading()
    expect(await next).toEqual(['text', 'desc'])
  })

  it('keeps the fuzzy order when there are no semantic sources', async () => {
    const gifs = [
      makeLocalGif({ id: 'partial', title: 'Concatenation of things' }),
      makeLocalGif({ id: 'exact', title: 'cat' })
    ]
    const search = new EnhancedSearch({
      getAllGifs: () => gifs
    } as unknown as GifOrganizerClass)

    const result = await search.search({ query: 'cat' })

    expect(result.items.map((g) => g.id)).toEqual(['exact', 'partial'])
  })

  it('leaves an explicit sort order in charge of the fused results', async () => {
    const { search } = makeSearch()
    const result = await search.search({ query: 'happy', sortBy: 'name' })
    expect(result.items.map((g) => g.id)).toEqual(['text', 'clip', 'both', 'desc'])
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
