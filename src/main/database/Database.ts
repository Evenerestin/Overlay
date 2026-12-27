import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'
import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { DatabaseStats } from '../../shared/types'
import log from '../logger'
import {
  CLEANUP_LEGACY_DATA_SQL,
  COLUMN_MIGRATIONS,
  CREATE_INDEXES_SQL,
  CREATE_TABLES_SQL,
  INSERT_DEFAULT_DATA_SQL
} from './schema'

interface RunResult {
  changes: number
  lastInsertRowid: number
}

export type SqlBindValue = string | number | bigint | null

export class DatabaseManager {
  private db: DatabaseSync | null = null
  private dbPath: string

  constructor() {
    const userDataPath = app.getPath('userData')
    const dbDir = path.join(userDataPath, 'data')

    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true })
    }

    this.dbPath = path.join(dbDir, 'gifs.db')
  }

  async initialize(): Promise<void> {
    if (this.db) {
      log.warn('Database already initialized')
      return
    }

    try {
      this.db = new DatabaseSync(this.dbPath)
      this.db.exec('PRAGMA journal_mode = WAL')
      this.db.exec('PRAGMA foreign_keys = ON')

      this.db.exec(CREATE_TABLES_SQL)
      this.db.exec(CREATE_INDEXES_SQL)
      this.db.exec(INSERT_DEFAULT_DATA_SQL)
      this.db.exec(CLEANUP_LEGACY_DATA_SQL)
      for (const { table, column, ddl } of COLUMN_MIGRATIONS) {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
        if (!cols.some((c) => c.name === column)) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
        }
      }

      log.info('Database initialized successfully at:', this.dbPath)
    } catch (error) {
      log.error('Failed to initialize database:', error)
      throw error
    }
  }

  getDatabase(): DatabaseSync {
    if (!this.db) {
      throw new Error('Database not initialized. Call initialize() first.')
    }
    return this.db
  }

  close(): void {
    if (this.db) {
      this.db.close()
      this.db = null
      log.info('Database connection closed')
    }
  }

  run(sql: string, params: SqlBindValue[] = []): RunResult {
    const info = this.getDatabase()
      .prepare(sql)
      .run(...params)
    return { changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) }
  }

  get<T = unknown>(sql: string, params: SqlBindValue[] = []): T | undefined {
    return this.getDatabase()
      .prepare(sql)
      .get(...params) as T | undefined
  }

  all<T = unknown>(sql: string, params: SqlBindValue[] = []): T[] {
    return this.getDatabase()
      .prepare(sql)
      .all(...params) as T[]
  }

  transaction<T>(fn: () => T): T {
    const db = this.getDatabase()
    db.exec('BEGIN')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (error) {
      if (db.isTransaction) {
        db.exec('ROLLBACK')
      }
      throw error
    }
  }

  async backup(destinationPath: string): Promise<void> {
    await sqliteBackup(this.getDatabase(), destinationPath)
    log.info('Database backed up to:', destinationPath)
  }

  getStats(): DatabaseStats {
    return {
      path: this.dbPath,
      size: fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0,
      tables: this.all(`SELECT name FROM sqlite_master WHERE type='table'`),
      folderCount: this.get<{ count: number }>('SELECT COUNT(*) as count FROM folders')?.count || 0,
      localGifCount:
        this.get<{ count: number }>('SELECT COUNT(*) as count FROM local_gifs')?.count || 0,
      bookmarkCount:
        this.get<{ count: number }>('SELECT COUNT(*) as count FROM bookmarked_gifs')?.count || 0
    }
  }
}

let dbManager: DatabaseManager | null = null

export function getDatabaseManager(): DatabaseManager {
  if (!dbManager) {
    dbManager = new DatabaseManager()
  }
  return dbManager
}

export async function initializeDatabase(): Promise<void> {
  const manager = getDatabaseManager()
  await manager.initialize()
}

export function closeDatabase(): void {
  if (dbManager) {
    dbManager.close()
    dbManager = null
  }
}
