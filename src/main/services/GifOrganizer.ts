/**
 * GifOrganizer - Manages local and bookmarked GIFs
 */

import { randomUUID } from 'crypto'
import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'
import { BookmarkedGif, GifFolderAssignment, GifItem, GifType, LocalGif } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'

export class GifOrganizer {
  private db = getDatabaseManager()
  private gifsDir: string
  private thumbnailsDir: string

  constructor() {
    const userDataPath = app.getPath('userData')
    this.gifsDir = path.join(userDataPath, 'gifs')
    this.thumbnailsDir = path.join(userDataPath, 'thumbnails')

    // Ensure directories exist
    if (!fs.existsSync(this.gifsDir)) {
      fs.mkdirSync(this.gifsDir, { recursive: true })
    }
    if (!fs.existsSync(this.thumbnailsDir)) {
      fs.mkdirSync(this.thumbnailsDir, { recursive: true })
    }
  }

  // ============================================
  // LOCAL GIF OPERATIONS
  // ============================================

  /**
   * Add a local GIF file to library
   */
  async addLocalGif(options: {
    filePath: string
    title?: string
    folderId?: string
    tags?: string[]
    sourceUrl?: string
  }): Promise<LocalGif> {
    const id = randomUUID()
    const now = new Date().toISOString()

    // Copy GIF to storage directory
    const ext = path.extname(options.filePath)
    const newFilePath = path.join(this.gifsDir, `${id}${ext}`)
    fs.copyFileSync(options.filePath, newFilePath)

    // Generate thumbnail (first frame as JPEG using sharp)
    const thumbnailPath = path.join(this.thumbnailsDir, `${id}.jpg`)
    try {
      await sharp(newFilePath, { animated: false, pages: 1 })
        .resize(320, 180, { fit: 'inside' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 80 })
        .toFile(thumbnailPath)
      console.log('Thumbnail generated:', thumbnailPath)
    } catch (err) {
      console.error('Failed to generate thumbnail with sharp:', err)
      // fallback: copy the gif file as thumbnail with gif extension
      const fallbackThumbnailPath = path.join(this.thumbnailsDir, `${id}${ext}`)
      fs.copyFileSync(newFilePath, fallbackThumbnailPath)
      console.log('Using GIF as thumbnail:', fallbackThumbnailPath)
    }

    // Get file stats
    const stats = fs.statSync(newFilePath)

    // TODO: Get actual dimensions - would need image processing library
    const width = 0
    const height = 0

    this.db.run(
      `INSERT INTO local_gifs 
       (id, title, file_path, thumbnail_path, file_size, width, height, folder_id, tags, source_url, date_added, date_modified)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        options.title || null,
        newFilePath,
        thumbnailPath,
        stats.size,
        width,
        height,
        options.folderId || null,
        JSON.stringify(options.tags || []),
        options.sourceUrl || null,
        now,
        now
      ]
    )

    // If folder specified, also create assignment
    if (options.folderId) {
      await this.assignToFolder(id, options.folderId, 'local')
    }

    return this.getLocalGif(id)!
  }

  /**
   * Get local GIF by ID
   */
  getLocalGif(id: string): LocalGif | null {
    const row = this.db.get<any>('SELECT * FROM local_gifs WHERE id = ?', [id])
    if (!row) return null
    return this.mapRowToLocalGif(row)
  }

  /**
   * Update local GIF
   */
  async updateLocalGif(id: string, updates: Partial<LocalGif>): Promise<void> {
    const setClauses: string[] = []
    const values: any[] = []

    if (updates.title !== undefined) {
      setClauses.push('title = ?')
      values.push(updates.title)
    }
    if (updates.folderId !== undefined) {
      setClauses.push('folder_id = ?')
      values.push(updates.folderId)
    }
    if (updates.tags !== undefined) {
      setClauses.push('tags = ?')
      values.push(JSON.stringify(updates.tags))
    }
    if (updates.isFavorite !== undefined) {
      setClauses.push('is_favorite = ?')
      values.push(updates.isFavorite ? 1 : 0)
    }
    if (updates.notes !== undefined) {
      setClauses.push('notes = ?')
      values.push(updates.notes)
    }

    if (setClauses.length === 0) return

    setClauses.push('date_modified = CURRENT_TIMESTAMP')
    values.push(id)

    this.db.run(`UPDATE local_gifs SET ${setClauses.join(', ')} WHERE id = ?`, values)
  }

  /**
   * Delete local GIF
   */
  async deleteLocalGif(id: string): Promise<void> {
    const gif = this.getLocalGif(id)
    if (!gif) return

    this.db.transaction(() => {
      // Delete file and thumbnail
      if (fs.existsSync(gif.filePath)) {
        fs.unlinkSync(gif.filePath)
      }
      if (fs.existsSync(gif.thumbnailPath)) {
        fs.unlinkSync(gif.thumbnailPath)
      }

      // Delete folder assignments
      this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND gif_type = ?', [
        id,
        'local'
      ])

      // Delete from database
      this.db.run('DELETE FROM local_gifs WHERE id = ?', [id])
    })
  }

  // ============================================
  // BOOKMARKED GIF OPERATIONS
  // ============================================

  /**
   * Add bookmarked GIF (external URL)
   */
  async addBookmark(options: {
    url: string
    title?: string
    thumbnailUrl?: string
    source?: string
    folderId?: string
    tags?: string[]
  }): Promise<BookmarkedGif> {
    const id = randomUUID()
    const now = new Date().toISOString()

    this.db.run(
      `INSERT INTO bookmarked_gifs 
       (id, title, url, thumbnail_url, source, folder_id, tags, date_added)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        options.title || null,
        options.url,
        options.thumbnailUrl || null,
        options.source || 'manual',
        options.folderId || null,
        JSON.stringify(options.tags || []),
        now
      ]
    )

    // If folder specified, also create assignment
    if (options.folderId) {
      await this.assignToFolder(id, options.folderId, 'bookmark')
    }

    return this.getBookmark(id)!
  }

  /**
   * Get bookmarked GIF by ID
   */
  getBookmark(id: string): BookmarkedGif | null {
    const row = this.db.get<any>('SELECT * FROM bookmarked_gifs WHERE id = ?', [id])
    if (!row) return null
    return this.mapRowToBookmark(row)
  }

  /**
   * Update bookmark
   */
  async updateBookmark(id: string, updates: Partial<BookmarkedGif>): Promise<void> {
    const setClauses: string[] = []
    const values: any[] = []

    if (updates.title !== undefined) {
      setClauses.push('title = ?')
      values.push(updates.title)
    }
    if (updates.folderId !== undefined) {
      setClauses.push('folder_id = ?')
      values.push(updates.folderId)
    }
    if (updates.tags !== undefined) {
      setClauses.push('tags = ?')
      values.push(JSON.stringify(updates.tags))
    }
    if (updates.isFavorite !== undefined) {
      setClauses.push('is_favorite = ?')
      values.push(updates.isFavorite ? 1 : 0)
    }
    if (updates.notes !== undefined) {
      setClauses.push('notes = ?')
      values.push(updates.notes)
    }

    if (setClauses.length === 0) return

    values.push(id)

    this.db.run(`UPDATE bookmarked_gifs SET ${setClauses.join(', ')} WHERE id = ?`, values)
  }

  /**
   * Delete bookmark
   */
  async deleteBookmark(id: string): Promise<void> {
    this.db.transaction(() => {
      // Delete folder assignments
      this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND gif_type = ?', [
        id,
        'bookmark'
      ])

      // Delete from database
      this.db.run('DELETE FROM bookmarked_gifs WHERE id = ?', [id])
    })
  }

  // ============================================
  // FOLDER ASSIGNMENT OPERATIONS
  // ============================================

  /**
   * Assign GIF to folder (multi-folder support)
   */
  async assignToFolder(gifId: string, folderId: string, gifType: GifType): Promise<void> {
    const assignmentId = randomUUID()
    const now = new Date().toISOString()

    try {
      this.db.run(
        `INSERT INTO gif_folder_assignments (id, gif_id, folder_id, gif_type, assigned_at)
         VALUES (?, ?, ?, ?, ?)`,
        [assignmentId, gifId, folderId, gifType, now]
      )
    } catch (error: any) {
      // Ignore unique constraint violations (already assigned)
      if (!error.message.includes('UNIQUE constraint failed')) {
        throw error
      }
    }
  }

  /**
   * Remove GIF from folder
   */
  async removeFromFolder(gifId: string, folderId: string): Promise<void> {
    this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND folder_id = ?', [
      gifId,
      folderId
    ])
  }

  /**
   * Get all folders a GIF is assigned to
   */
  getGifFolders(gifId: string, gifType: GifType): string[] {
    const rows = this.db.all<{ folder_id: string }>(
      `SELECT folder_id FROM gif_folder_assignments 
       WHERE gif_id = ? AND gif_type = ?`,
      [gifId, gifType]
    )

    return rows.map((r) => r.folder_id)
  }

  /**
   * Get all GIFs in a folder
   */
  getGifsInFolder(folderId: string, recursive: boolean = false): GifItem[] {
    const gifs: GifItem[] = []

    // Get local GIFs
    const localRows = this.db.all<any>(
      `SELECT lg.* FROM local_gifs lg
       JOIN gif_folder_assignments gfa ON lg.id = gfa.gif_id
       WHERE gfa.folder_id = ? AND gfa.gif_type = 'local'
       ORDER BY lg.date_added DESC`,
      [folderId]
    )
    gifs.push(...localRows.map(this.mapRowToLocalGif))

    // Get bookmarked GIFs
    const bookmarkRows = this.db.all<any>(
      `SELECT bg.* FROM bookmarked_gifs bg
       JOIN gif_folder_assignments gfa ON bg.id = gfa.gif_id
       WHERE gfa.folder_id = ? AND gfa.gif_type = 'bookmark'
       ORDER BY bg.date_added DESC`,
      [folderId]
    )
    gifs.push(...bookmarkRows.map(this.mapRowToBookmark))

    if (recursive) {
      // Get all descendant folders
      const descendantIds = this.getAllDescendantFolderIds(folderId)
      for (const childId of descendantIds) {
        const childGifs = this.getGifsInFolder(childId, false)
        gifs.push(...childGifs)
      }
    }

    return gifs
  }

  // Helper to get all descendant folder IDs
  getAllDescendantFolderIds(folderId: string): string[] {
    const ids: string[] = []
    const stack: string[] = [folderId]
    while (stack.length > 0) {
      const current = stack.pop()!
      const children = this.db.all<any>('SELECT id FROM folders WHERE parent_id = ?', [current])
      for (const child of children) {
        ids.push(child.id)
        stack.push(child.id)
      }
    }
    // Remove the root folderId itself
    return ids.filter((id) => id !== folderId)
  }

  /**
   * Bulk assign GIFs to folder
   */
  async bulkAddToFolder(gifIds: { id: string; type: GifType }[], folderId: string): Promise<void> {
    this.db.transaction(() => {
      for (const gif of gifIds) {
        this.assignToFolder(gif.id, folderId, gif.type)
      }
    })
  }

  /**
   * Increment usage counter
   */
  async incrementUsage(gifId: string, gifType: GifType): Promise<void> {
    const table = gifType === 'local' ? 'local_gifs' : 'bookmarked_gifs'
    const now = new Date().toISOString()

    this.db.run(`UPDATE ${table} SET times_used = times_used + 1, last_used = ? WHERE id = ?`, [
      now,
      gifId
    ])
  }

  // ============================================
  // UTILITIES
  // ============================================

  /**
   * Get all local GIFs
   */
  getAllLocalGifs(): LocalGif[] {
    const rows = this.db.all<any>('SELECT * FROM local_gifs ORDER BY date_added DESC')
    return rows.map(this.mapRowToLocalGif)
  }

  /**
   * Get all bookmarks
   */
  getAllBookmarks(): BookmarkedGif[] {
    const rows = this.db.all<any>('SELECT * FROM bookmarked_gifs ORDER BY date_added DESC')
    return rows.map(this.mapRowToBookmark)
  }

  /**
   * Get all GIFs (combined)
   */
  getAllGifs(): GifItem[] {
    return [...this.getAllLocalGifs(), ...this.getAllBookmarks()]
  }

  /**
   * Delete all GIFs (local and bookmarks)
   */
  async deleteAllGifs(): Promise<void> {
    // Get all GIFs before deleting from DB
    const allLocal = this.getAllLocalGifs()

    // Delete from DB first (so UI stops loading them)
    this.db.run('DELETE FROM gif_folder_assignments')
    this.db.run('DELETE FROM local_gifs')
    this.db.run('DELETE FROM bookmarked_gifs')

    // Wait a bit for files to be released
    await new Promise((resolve) => setTimeout(resolve, 100))

    // Delete all local GIF files and thumbnails (with error handling)
    for (const gif of allLocal) {
      try {
        if (fs.existsSync(gif.filePath)) {
          fs.unlinkSync(gif.filePath)
        }
      } catch (error) {
        console.error(`Failed to delete GIF file: ${gif.filePath}`, error)
      }
      try {
        if (fs.existsSync(gif.thumbnailPath)) {
          fs.unlinkSync(gif.thumbnailPath)
        }
      } catch (error) {
        console.error(`Failed to delete thumbnail: ${gif.thumbnailPath}`, error)
      }
    }
  }

  // ============================================
  // MAPPING FUNCTIONS
  // ============================================

  private mapRowToLocalGif(row: any): LocalGif {
    return {
      type: 'local',
      id: row.id,
      title: row.title,
      filePath: row.file_path,
      thumbnailPath: row.thumbnail_path,
      fileSize: row.file_size,
      width: row.width,
      height: row.height,
      folderId: row.folder_id,
      tags: JSON.parse(row.tags || '[]'),
      sourceUrl: row.source_url,
      dateAdded: new Date(row.date_added),
      dateModified: row.date_modified ? new Date(row.date_modified) : undefined,
      timesUsed: row.times_used,
      lastUsed: row.last_used ? new Date(row.last_used) : null,
      isFavorite: Boolean(row.is_favorite),
      notes: row.notes
    }
  }

  private mapRowToBookmark(row: any): BookmarkedGif {
    return {
      type: 'bookmark',
      id: row.id,
      title: row.title,
      url: row.url,
      thumbnailUrl: row.thumbnail_url,
      source: row.source,
      folderId: row.folder_id,
      tags: JSON.parse(row.tags || '[]'),
      dateAdded: new Date(row.date_added),
      timesUsed: row.times_used,
      lastUsed: row.last_used ? new Date(row.last_used) : null,
      isFavorite: Boolean(row.is_favorite),
      notes: row.notes
    }
  }
}
