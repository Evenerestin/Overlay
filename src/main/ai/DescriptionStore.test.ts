import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { GifKey } from '../../shared/types'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from '../database/Database'
import type * as StoreModule from './DescriptionStore'

const sqliteAvailable = await hasNodeSqlite()

describe.skipIf(!sqliteAvailable)('DescriptionStore', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let initializeDatabase: typeof DatabaseModule.initializeDatabase
  let DescriptionStore: typeof StoreModule.DescriptionStore
  let hashDescription: typeof StoreModule.hashDescription
  let store: StoreModule.DescriptionStore

  const a: GifKey = { id: 'a', type: 'local' }
  const b: GifKey = { id: 'b', type: 'bookmark' }

  beforeAll(async () => {
    const dbMod = await import('../database/Database')
    closeDatabase = dbMod.closeDatabase
    initializeDatabase = dbMod.initializeDatabase
    ;({ DescriptionStore, hashDescription } = await import('./DescriptionStore'))
  })

  beforeEach(async () => {
    const dbPath = path.join(app.getPath('userData'), 'data', 'gifs.db')
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath)
    await initializeDatabase()
    store = new DescriptionStore()
  })

  afterEach(() => {
    closeDatabase()
  })

  it('hashDescription is the sha256 hex of the trimmed text', () => {
    expect(hashDescription('  abc\n')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    )
  })

  it('upsert then getAllVectors returns the same key and values', () => {
    store.upsert(a, 'm1', 'h1', new Float32Array([0.5, -1.25, 3]))
    const all = store.getAllVectors('m1')
    expect(all).toHaveLength(1)
    expect(all[0].key).toEqual(a)
    expect(Array.from(all[0].vector)).toEqual([0.5, -1.25, 3])
  })

  it('getAllVectors excludes failed rows and other models', () => {
    const c: GifKey = { id: 'c', type: 'local' }
    store.upsert(a, 'm1', 'h', new Float32Array([1]))
    store.markFailed(b, 'm1', 'h', 'bad')
    store.upsert(c, 'old', 'h', new Float32Array([2]))
    expect(store.getAllVectors('m1').map((r) => r.key)).toEqual([a])
  })

  it('needsEmbedding is true when there is no row', () => {
    expect(store.needsEmbedding(a, 'm1', 'h1')).toBe(true)
  })

  it('needsEmbedding is false after upsert with the same hash', () => {
    store.upsert(a, 'm1', 'h1', new Float32Array([1]))
    expect(store.needsEmbedding(a, 'm1', 'h1')).toBe(false)
  })

  it('needsEmbedding is true after the text hash or model changes', () => {
    store.upsert(a, 'm1', 'h1', new Float32Array([1]))
    expect(store.needsEmbedding(a, 'm1', 'h2')).toBe(true)
    expect(store.needsEmbedding(a, 'm2', 'h1')).toBe(true)
  })

  it('needsEmbedding does not retry a failure for the same text, but does for new text', () => {
    store.markFailed(a, 'm1', 'h1', 'boom')
    expect(store.needsEmbedding(a, 'm1', 'h1')).toBe(false)
    expect(store.needsEmbedding(a, 'm1', 'h2')).toBe(true)
  })

  it('markFailed replaces an earlier vector so it is no longer returned', () => {
    store.upsert(a, 'm1', 'h1', new Float32Array([1]))
    store.markFailed(a, 'm1', 'h2', 'boom')
    expect(store.getAllVectors('m1')).toEqual([])
  })

  it('delete removes the row', () => {
    store.upsert(a, 'm1', 'h1', new Float32Array([1]))
    store.delete(a)
    expect(store.getAllVectors('m1')).toEqual([])
    expect(store.needsEmbedding(a, 'm1', 'h1')).toBe(true)
  })

  it('pruneOrphans deletes rows not in validKeys and returns count', () => {
    store.upsert(a, 'm1', 'h', new Float32Array([1]))
    store.markFailed(b, 'm1', 'h', 'bad')
    expect(store.pruneOrphans([a])).toBe(1)
    expect(store.getAllVectors('m1').map((r) => r.key)).toEqual([a])
    expect(store.needsEmbedding(b, 'm1', 'h')).toBe(true)
  })
})
