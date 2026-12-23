import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from './Database'

const sqliteAvailable = await hasNodeSqlite()

describe.skipIf(!sqliteAvailable)('DatabaseManager', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let getDatabaseManager: typeof DatabaseModule.getDatabaseManager
  let initializeDatabase: typeof DatabaseModule.initializeDatabase

  beforeAll(async () => {
    // Dynamically imported: Database.ts statically imports node:sqlite, which
    // doesn't exist before Node 22.5 — a static top-level import here would
    // crash this file's module load even under describe.skipIf.
    const mod = await import('./Database')
    closeDatabase = mod.closeDatabase
    getDatabaseManager = mod.getDatabaseManager
    initializeDatabase = mod.initializeDatabase
  })

  beforeEach(async () => {
    const dbPath = path.join(app.getPath('userData'), 'data', 'gifs.db')
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath)
    await initializeDatabase()
  })

  afterEach(() => {
    closeDatabase()
  })

  it('seeds the four default system folders on initialize', () => {
    const rows = getDatabaseManager().all<{ id: string }>('SELECT id FROM folders')
    const ids = rows.map((r) => r.id).sort()
    expect(ids).toEqual(['all', 'favorites', 'recent', 'unorganized'])
  })

  it('does not create a smart_folders table (custom smart folders were removed)', () => {
    const row = getDatabaseManager().get<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'smart_folders'"
    )
    expect(row).toBeUndefined()
  })

  it('runs parameterized insert/select round-trips', () => {
    const db = getDatabaseManager()
    db.run('INSERT INTO folders (id, name) VALUES (?, ?)', ['f1', 'My Folder'])
    const row = db.get<{ name: string }>('SELECT name FROM folders WHERE id = ?', ['f1'])
    expect(row?.name).toBe('My Folder')
  })

  it('commits a transaction on success', () => {
    const db = getDatabaseManager()
    db.transaction(() => {
      db.run('INSERT INTO folders (id, name) VALUES (?, ?)', ['f2', 'Committed'])
    })
    expect(db.get('SELECT id FROM folders WHERE id = ?', ['f2'])).toBeDefined()
  })

  it('rolls back a transaction when the callback throws', () => {
    const db = getDatabaseManager()
    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO folders (id, name) VALUES (?, ?)', ['f3', 'Rolled back'])
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(db.get('SELECT id FROM folders WHERE id = ?', ['f3'])).toBeUndefined()
  })

  it('reports stats matching current table contents', () => {
    const db = getDatabaseManager()
    db.run('INSERT INTO folders (id, name) VALUES (?, ?)', ['f4', 'Extra'])
    const stats = db.getStats()
    expect(stats.folderCount).toBe(5) // 4 system folders + f4
    expect(stats.localGifCount).toBe(0)
    expect(stats.bookmarkCount).toBe(0)
    expect(stats.tables.map((t) => t.name)).toContain('folders')
  })

  it('backs up the database to a destination file', async () => {
    const db = getDatabaseManager()
    const destPath = path.join(app.getPath('userData'), 'backup.db')
    await db.backup(destPath)
    expect(fs.existsSync(destPath)).toBe(true)
  })

  it('running initialize twice is a no-op for column migrations', async () => {
    closeDatabase()
    await initializeDatabase()
    const cols = getDatabaseManager()
      .all<{ name: string }>('PRAGMA table_info(local_gifs)')
      .filter((c) => c.name === 'ai_description')
    expect(cols).toHaveLength(1)
  })

  it('adds a missing migrated column to an old database', async () => {
    getDatabaseManager()
      .getDatabase()
      .exec('ALTER TABLE bookmarked_gifs DROP COLUMN ai_description')
    const before = getDatabaseManager().all<{ name: string }>('PRAGMA table_info(bookmarked_gifs)')
    expect(before.some((c) => c.name === 'ai_description')).toBe(false)
    closeDatabase()
    await initializeDatabase()
    const after = getDatabaseManager().all<{ name: string }>('PRAGMA table_info(bookmarked_gifs)')
    expect(after.some((c) => c.name === 'ai_description')).toBe(true)
  })
})
