/**
 * Database connection and initialization using sql.js (pure JavaScript SQLite)
 */

import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import initSqlJs, { Database as SqlJsDatabase } from 'sql.js'
import { CREATE_INDEXES_SQL, CREATE_TABLES_SQL, INSERT_DEFAULT_DATA_SQL } from './schema'

interface RunResult {
  changes: number
  lastInsertRowid: number
}

export class DatabaseManager {
  private db: SqlJsDatabase | null = null
  private dbPath: string
  private SQL: any = null

  constructor() {
    const userDataPath = app.getPath('userData')
    const dbDir = path.join(userDataPath, 'data')

    // Ensure directory exists
    if (!fs.existsSync(dbDir)) {
      fs.mkdirSync(dbDir, { recursive: true })
    }

    this.dbPath = path.join(dbDir, 'gifs.db')
  }

  /**
   * Initialize database connection and create tables
   */
  async initialize(): Promise<void> {
    if (this.db) {
      console.warn('Database already initialized')
      return
    }

    try {
      // Initialize sql.js
      this.SQL = await initSqlJs()

      // Load existing database or create new one
      if (fs.existsSync(this.dbPath)) {
        const fileBuffer = fs.readFileSync(this.dbPath)
        this.db = new this.SQL.Database(fileBuffer)
        console.log('Loaded existing database from:', this.dbPath)
      } else {
        this.db = new this.SQL.Database()
        console.log('Created new database')
      }

      // Enable foreign keys
      this.db!.run('PRAGMA foreign_keys = ON')
      // Create tables
      this.db!.run(CREATE_TABLES_SQL)

      // Create indexes (run each separately)
      const indexStatements = CREATE_INDEXES_SQL.split(';').filter((s) => s.trim())
      for (const stmt of indexStatements) {
        if (stmt.trim()) {
          this.db!.run(stmt)
        }
      }

      // Insert default data
      const insertStatements = INSERT_DEFAULT_DATA_SQL.split(';').filter((s) => s.trim())
      for (const stmt of insertStatements) {
        if (stmt.trim()) {
          try {
            this.db!.run(stmt)
          } catch {
            // Ignore duplicate key errors for default data
          }
        }
      }

      // Save to disk
      this.save()

      console.log('Database initialized successfully at:', this.dbPath)
    } catch (error) {
      console.error('Failed to initialize database:', error)
      throw error
    }
  }

  /**
   * Get database instance
   */
  getDatabase(): SqlJsDatabase {
    if (!this.db) {
      throw new Error('Database not initialized. Call initialize() first.')
    }
    return this.db
  }

  /**
   * Save database to disk
   */
  save(): void {
    if (!this.db) return

    const data = this.db.export()
    const buffer = Buffer.from(data)
    fs.writeFileSync(this.dbPath, buffer)
  }

  /**
   * Close database connection
   */
  close(): void {
    if (this.db) {
      this.save()
      this.db.close()
      this.db = null
      console.log('Database connection closed')
    }
  }

  /**
   * Run a query with parameters (INSERT, UPDATE, DELETE)
   */
  run(sql: string, params?: any[]): RunResult {
    const db = this.getDatabase()
    db.run(sql, params)
    this.save()

    // Get last insert id and changes
    const lastIdResult = db.exec('SELECT last_insert_rowid()')
    const lastId = (lastIdResult[0]?.values[0]?.[0] as number) || 0
    const changes = db.getRowsModified()

    return { changes, lastInsertRowid: lastId }
  }

  /**
   * Get a single row
   */
  get<T = any>(sql: string, params?: any[]): T | undefined {
    const db = this.getDatabase()
    const stmt = db.prepare(sql)

    if (params) {
      stmt.bind(params)
    }

    if (stmt.step()) {
      const columns = stmt.getColumnNames()
      const values = stmt.get()
      const row: any = {}
      columns.forEach((col, i) => {
        row[col] = values[i]
      })
      stmt.free()
      return row as T
    }

    stmt.free()
    return undefined
  }

  /**
   * Get multiple rows
   */
  all<T = any>(sql: string, params?: any[]): T[] {
    const db = this.getDatabase()
    const stmt = db.prepare(sql)

    if (params) {
      stmt.bind(params)
    }

    const results: T[] = []
    const columns = stmt.getColumnNames()

    while (stmt.step()) {
      const values = stmt.get()
      const row: any = {}
      columns.forEach((col, i) => {
        row[col] = values[i]
      })
      results.push(row as T)
    }

    stmt.free()
    return results
  }

  /**
   * Execute a transaction
   */
  transaction<T>(fn: () => T): T {
    const db = this.getDatabase()
    db.run('BEGIN TRANSACTION')
    try {
      const result = fn()
      db.run('COMMIT')
      this.save()
      return result
    } catch (error) {
      db.run('ROLLBACK')
      throw error
    }
  }

  /**
   * Backup database
   */
  async backup(destinationPath: string): Promise<void> {
    if (!this.db) throw new Error('Database not initialized')

    const data = this.db.export()
    const buffer = Buffer.from(data)
    fs.writeFileSync(destinationPath, buffer)
    console.log('Database backed up to:', destinationPath)
  }

  /**
   * Get database statistics
   */
  getStats() {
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

// Singleton instance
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
