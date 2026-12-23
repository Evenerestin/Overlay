import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GifKey } from '../../shared/types'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from '../database/Database'
import type { EmbeddingStore as EmbeddingStoreClass } from './EmbeddingStore'

const sqliteAvailable = await hasNodeSqlite()

describe.skipIf(!sqliteAvailable)('EmbeddingStore', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let initializeDatabase: typeof DatabaseModule.initializeDatabase
  let EmbeddingStore: typeof EmbeddingStoreClass
  let getDatabaseManager: typeof DatabaseModule.getDatabaseManager
  let store: EmbeddingStoreClass

  const a: GifKey = { id: 'a', type: 'local' }
  const b: GifKey = { id: 'b', type: 'bookmark' }

  beforeAll(async () => {
    const dbMod = await import('../database/Database')
    closeDatabase = dbMod.closeDatabase
    initializeDatabase = dbMod.initializeDatabase
    getDatabaseManager = dbMod.getDatabaseManager
    ;({ EmbeddingStore } = await import('./EmbeddingStore'))
  })

  beforeEach(async () => {
    const dbPath = path.join(app.getPath('userData'), 'data', 'gifs.db')
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath)
    await initializeDatabase()
    store = new EmbeddingStore()
  })

  afterEach(() => {
    closeDatabase()
  })

  it('upsert then getVector returns same values', () => {
    const v = new Float32Array([0.5, -1.25, 3])
    store.upsert(a, 'm1', v)
    expect(Array.from(store.getVector(a, 'm1') as Float32Array)).toEqual(Array.from(v))
  })

  it('upsert overwrites an earlier row for the same gif', () => {
    store.markFailed(a, 'm1', 'boom')
    store.upsert(a, 'm1', new Float32Array([1, 2]))
    expect(Array.from(store.getVector(a, 'm1') as Float32Array)).toEqual([1, 2])
  })

  it('getVector returns null for other model or missing', () => {
    store.upsert(a, 'm1', new Float32Array([1]))
    expect(store.getVector(a, 'm2')).toBeNull()
    expect(store.getVector(b, 'm1')).toBeNull()
  })

  it('deleteEmbedding removes vector', () => {
    store.upsert(a, 'm1', new Float32Array([1]))
    store.deleteEmbedding(a)
    expect(store.getVector(a, 'm1')).toBeNull()
  })

  it('pruneOrphans deletes rows not in validKeys and returns count', () => {
    store.upsert(a, 'm1', new Float32Array([1]))
    store.markFailed(b, 'm1', 'bad')
    expect(store.pruneOrphans([a])).toBe(1)
    expect(store.getVector(a, 'm1')).not.toBeNull()
    expect(store.getMissingKeys('m1', [b])).toEqual([b])
  })

  it('getAllVectors filters by model', () => {
    store.upsert(a, 'm1', new Float32Array([1]))
    store.upsert(b, 'old', new Float32Array([2]))
    const all = store.getAllVectors('m1')
    expect(all).toHaveLength(1)
    expect(all[0].key).toEqual(a)
  })

  it('getAllVectors skips failed rows', () => {
    store.upsert(a, 'm1', new Float32Array([1]))
    store.markFailed(b, 'm1', 'bad')
    expect(store.getAllVectors('m1').map((r) => r.key)).toEqual([a])
  })

  it('getMissingKeys excludes failed rows for the same model', () => {
    const c: GifKey = { id: 'c', type: 'local' }
    const d: GifKey = { id: 'd', type: 'local' }
    store.upsert(a, 'm1', new Float32Array([1]))
    store.markFailed(b, 'm1', 'bad')
    store.upsert(d, 'old', new Float32Array([1]))
    expect(store.getMissingKeys('m1', [a, b, c, d])).toEqual([c, d])
  })

  it('creates the gif_embeddings table', () => {
    const row = getDatabaseManager().get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE name='gif_embeddings'"
    )
    expect(row?.name).toBe('gif_embeddings')
  })
})
