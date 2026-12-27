import { randomUUID } from 'crypto'
import { app } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import sharp from 'sharp'
import { BookmarkedGif, GifItem, GifKey, GifType, LocalGif } from '../../shared/types'
import { getDatabaseManager, SqlBindValue } from '../database/Database'
import log from '../logger'

// Without this, libvips keeps source files memory-mapped/fd-cached after
// processing completes, which causes EBUSY on unlink shortly after add on
// Windows (e.g. deleting a gif right after it was imported).
sharp.cache(false)

// Stored files get a server-chosen name (`${uuid}${ext}`); only the extension
// comes from user input, so restrict it to known image types.
const ALLOWED_GIF_EXTENSIONS = new Set(['.gif', '.webp', '.png', '.jpg', '.jpeg'])

interface LocalGifRow {
  id: string
  title: string | null
  file_path: string
  thumbnail_path: string
  file_size: number
  width: number
  height: number
  folder_id: string | null
  tags: string
  source_url: string | null
  date_added: string
  date_modified: string | null
  times_used: number
  last_used: string | null
  is_favorite: number
  notes: string | null
  ai_description?: string | null
}

interface BookmarkedGifRow {
  id: string
  title: string | null
  url: string
  thumbnail_url: string | null
  source: string
  folder_id: string | null
  tags: string
  date_added: string
  times_used: number
  last_used: string | null
  is_favorite: number
  notes: string | null
  ai_description?: string | null
}

/** 'updated' is emitted only when an update touches `aiDescription`. */
export type GifChangeEvent = { kind: 'added' | 'updated' | 'deleted'; key: GifKey }

export class GifOrganizer {
  private db = getDatabaseManager()
  private changeListener: ((e: GifChangeEvent) => void) | null = null
  private gifsDir: string
  private thumbnailsDir: string

  constructor() {
    const userDataPath = app.getPath('userData')
    this.gifsDir = path.join(userDataPath, 'gifs')
    this.thumbnailsDir = path.join(userDataPath, 'thumbnails')

    if (!fs.existsSync(this.gifsDir)) {
      fs.mkdirSync(this.gifsDir, { recursive: true })
    }
    if (!fs.existsSync(this.thumbnailsDir)) {
      fs.mkdirSync(this.thumbnailsDir, { recursive: true })
    }
  }

  /** Lets other layers (e.g. the AI indexer) react to adds/deletes/description edits without GifOrganizer importing them. */
  setChangeListener(cb: ((e: GifChangeEvent) => void) | null): void {
    this.changeListener = cb
  }

  private emitChange(e: GifChangeEvent): void {
    try {
      this.changeListener?.(e)
    } catch (err) {
      log.error('GIF change listener failed:', err)
    }
  }

  async addLocalGif(options: {
    fileName: string
    fileData: Buffer
    title?: string
    folderId?: string
    tags?: string[]
    sourceUrl?: string
  }): Promise<LocalGif> {
    const id = randomUUID()
    const now = new Date().toISOString()

    const rawExt = path.extname(options.fileName).toLowerCase()
    const ext = ALLOWED_GIF_EXTENSIONS.has(rawExt) ? rawExt : '.gif'
    const newFilePath = path.join(this.gifsDir, `${id}${ext}`)
    fs.writeFileSync(newFilePath, options.fileData)

    let width = 0
    let height = 0
    try {
      const metadata = await sharp(newFilePath).metadata()
      width = metadata.width ?? 0
      height = metadata.height ?? 0
    } catch (err) {
      log.error('Failed to read image metadata:', err)
    }

    const thumbnailPath = path.join(this.thumbnailsDir, `${id}.jpg`)
    try {
      await sharp(newFilePath, { animated: false, pages: 1 })
        .resize(320, 180, { fit: 'inside' })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 80 })
        .toFile(thumbnailPath)
      log.info('Thumbnail generated:', thumbnailPath)
    } catch (err) {
      log.error('Failed to generate thumbnail with sharp:', err)
      const fallbackThumbnailPath = path.join(this.thumbnailsDir, `${id}${ext}`)
      fs.copyFileSync(newFilePath, fallbackThumbnailPath)
      log.info('Using GIF as thumbnail:', fallbackThumbnailPath)
    }

    const stats = fs.statSync(newFilePath)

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

    if (options.folderId) {
      await this.assignToFolder(id, options.folderId, 'local')
    }

    this.emitChange({ kind: 'added', key: { id, type: 'local' } })
    return this.getLocalGif(id)!
  }

  getLocalGif(id: string): LocalGif | null {
    const row = this.db.get<LocalGifRow>('SELECT * FROM local_gifs WHERE id = ?', [id])
    if (!row) return null
    return this.mapRowToLocalGif(row)
  }

  /** One-time backfill for rows added before sharp metadata probing existed (width/height were hardcoded to 0). */
  async backfillMissingDimensions(): Promise<void> {
    const rows = this.db.all<LocalGifRow>('SELECT * FROM local_gifs WHERE width = 0 OR height = 0')

    for (const row of rows) {
      try {
        const metadata = await sharp(row.file_path).metadata()
        if (!metadata.width || !metadata.height) continue

        this.db.run('UPDATE local_gifs SET width = ?, height = ? WHERE id = ?', [
          metadata.width,
          metadata.height,
          row.id
        ])
      } catch (err) {
        log.error(`Failed to backfill dimensions for ${row.file_path}:`, err)
      }
    }
  }

  async updateLocalGif(id: string, updates: Partial<LocalGif>): Promise<void> {
    const setClauses: string[] = []
    const values: SqlBindValue[] = []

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
    if (updates.aiDescription !== undefined) {
      setClauses.push('ai_description = ?')
      values.push(updates.aiDescription)
    }

    if (setClauses.length === 0) return

    setClauses.push('date_modified = CURRENT_TIMESTAMP')
    values.push(id)

    this.db.run(`UPDATE local_gifs SET ${setClauses.join(', ')} WHERE id = ?`, values)
    if (updates.aiDescription !== undefined) {
      this.emitChange({ kind: 'updated', key: { id, type: 'local' } })
    }
  }

  async deleteLocalGif(id: string): Promise<void> {
    const gif = this.getLocalGif(id)
    if (!gif) return

    this.db.transaction(() => {
      if (fs.existsSync(gif.filePath)) {
        fs.unlinkSync(gif.filePath)
      }
      if (fs.existsSync(gif.thumbnailPath)) {
        fs.unlinkSync(gif.thumbnailPath)
      }

      this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND gif_type = ?', [
        id,
        'local'
      ])

      this.db.run('DELETE FROM local_gifs WHERE id = ?', [id])
    })
    this.emitChange({ kind: 'deleted', key: { id, type: 'local' } })
  }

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

    if (options.folderId) {
      await this.assignToFolder(id, options.folderId, 'bookmark')
    }

    this.emitChange({ kind: 'added', key: { id, type: 'bookmark' } })
    return this.getBookmark(id)!
  }

  getBookmark(id: string): BookmarkedGif | null {
    const row = this.db.get<BookmarkedGifRow>('SELECT * FROM bookmarked_gifs WHERE id = ?', [id])
    if (!row) return null
    return this.mapRowToBookmark(row)
  }

  async updateBookmark(id: string, updates: Partial<BookmarkedGif>): Promise<void> {
    const setClauses: string[] = []
    const values: SqlBindValue[] = []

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
    if (updates.aiDescription !== undefined) {
      setClauses.push('ai_description = ?')
      values.push(updates.aiDescription)
    }

    if (setClauses.length === 0) return

    values.push(id)

    this.db.run(`UPDATE bookmarked_gifs SET ${setClauses.join(', ')} WHERE id = ?`, values)
    if (updates.aiDescription !== undefined) {
      this.emitChange({ kind: 'updated', key: { id, type: 'bookmark' } })
    }
  }

  /**
   * Renames a tag across every local gif and bookmark that has it. If a gif
   * already has both `oldTag` and `newTag`, the result has `newTag` once —
   * this merges rather than blindly string-replacing.
   */
  async renameTagGlobally(oldTag: string, newTag: string): Promise<{ updatedCount: number }> {
    if (oldTag === newTag) return { updatedCount: 0 }

    let updatedCount = 0

    this.db.transaction(() => {
      updatedCount += this.rewriteTagsInTable('local_gifs', (tags) =>
        renameTagInList(tags, oldTag, newTag)
      )
      updatedCount += this.rewriteTagsInTable('bookmarked_gifs', (tags) =>
        renameTagInList(tags, oldTag, newTag)
      )
    })

    return { updatedCount }
  }

  /** Removes a tag from every local gif and bookmark that has it. */
  async deleteTagGlobally(tag: string): Promise<{ updatedCount: number }> {
    let updatedCount = 0

    this.db.transaction(() => {
      updatedCount += this.rewriteTagsInTable('local_gifs', (tags) =>
        tags.includes(tag) ? tags.filter((t) => t !== tag) : null
      )
      updatedCount += this.rewriteTagsInTable('bookmarked_gifs', (tags) =>
        tags.includes(tag) ? tags.filter((t) => t !== tag) : null
      )
    })

    return { updatedCount }
  }

  /**
   * Applies `transform` to every row's parsed tag array in `table`; rows
   * where `transform` returns null are left untouched. Returns the number of
   * rows actually modified.
   */
  private rewriteTagsInTable(
    table: 'local_gifs' | 'bookmarked_gifs',
    transform: (tags: string[]) => string[] | null
  ): number {
    const rows = this.db.all<{ id: string; tags: string }>(`SELECT id, tags FROM ${table}`)
    let updated = 0

    for (const row of rows) {
      const currentTags: string[] = JSON.parse(row.tags || '[]')
      const nextTags = transform(currentTags)
      if (nextTags === null) continue

      this.db.run(`UPDATE ${table} SET tags = ? WHERE id = ?`, [JSON.stringify(nextTags), row.id])
      updated++
    }

    return updated
  }

  async deleteBookmark(id: string): Promise<void> {
    this.db.transaction(() => {
      this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND gif_type = ?', [
        id,
        'bookmark'
      ])

      this.db.run('DELETE FROM bookmarked_gifs WHERE id = ?', [id])
    })
    this.emitChange({ kind: 'deleted', key: { id, type: 'bookmark' } })
  }

  async assignToFolder(gifId: string, folderId: string, gifType: GifType): Promise<void> {
    const assignmentId = randomUUID()
    const now = new Date().toISOString()

    try {
      this.db.run(
        `INSERT INTO gif_folder_assignments (id, gif_id, folder_id, gif_type, assigned_at)
         VALUES (?, ?, ?, ?, ?)`,
        [assignmentId, gifId, folderId, gifType, now]
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      if (!message.includes('UNIQUE constraint failed')) {
        throw error
      }
    }
  }

  async removeFromFolder(gifId: string, folderId: string): Promise<void> {
    this.db.run('DELETE FROM gif_folder_assignments WHERE gif_id = ? AND folder_id = ?', [
      gifId,
      folderId
    ])
  }

  getGifFolders(gifId: string, gifType: GifType): string[] {
    const rows = this.db.all<{ folder_id: string }>(
      `SELECT folder_id FROM gif_folder_assignments 
       WHERE gif_id = ? AND gif_type = ?`,
      [gifId, gifType]
    )

    return rows.map((r) => r.folder_id)
  }

  getGifsInFolder(folderId: string, recursive: boolean = false): GifItem[] {
    const gifs: GifItem[] = []

    const localRows = this.db.all<LocalGifRow>(
      `SELECT lg.* FROM local_gifs lg
       JOIN gif_folder_assignments gfa ON lg.id = gfa.gif_id
       WHERE gfa.folder_id = ? AND gfa.gif_type = 'local'
       ORDER BY lg.date_added DESC`,
      [folderId]
    )
    gifs.push(...localRows.map(this.mapRowToLocalGif))

    const bookmarkRows = this.db.all<BookmarkedGifRow>(
      `SELECT bg.* FROM bookmarked_gifs bg
       JOIN gif_folder_assignments gfa ON bg.id = gfa.gif_id
       WHERE gfa.folder_id = ? AND gfa.gif_type = 'bookmark'
       ORDER BY bg.date_added DESC`,
      [folderId]
    )
    gifs.push(...bookmarkRows.map(this.mapRowToBookmark))

    if (recursive) {
      const descendantIds = this.getAllDescendantFolderIds(folderId)
      for (const childId of descendantIds) {
        const childGifs = this.getGifsInFolder(childId, false)
        gifs.push(...childGifs)
      }
    }

    // A gif can be assigned to both a folder and one of its descendants (the
    // many-to-many join table has no notion of hierarchy), so a recursive
    // listing can otherwise return the same gif once per assignment.
    const seen = new Set<string>()
    return gifs.filter((gif) => {
      const key = `${gif.type}:${gif.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /** Gifs with no folder assignment at all — the "Unsorted" system folder. */
  getUnorganizedGifs(): GifItem[] {
    const gifs: GifItem[] = []

    const localRows = this.db.all<LocalGifRow>(
      `SELECT lg.* FROM local_gifs lg
       WHERE NOT EXISTS (
         SELECT 1 FROM gif_folder_assignments gfa
         WHERE gfa.gif_id = lg.id AND gfa.gif_type = 'local'
       )
       ORDER BY lg.date_added DESC`
    )
    gifs.push(...localRows.map(this.mapRowToLocalGif))

    const bookmarkRows = this.db.all<BookmarkedGifRow>(
      `SELECT bg.* FROM bookmarked_gifs bg
       WHERE NOT EXISTS (
         SELECT 1 FROM gif_folder_assignments gfa
         WHERE gfa.gif_id = bg.id AND gfa.gif_type = 'bookmark'
       )
       ORDER BY bg.date_added DESC`
    )
    gifs.push(...bookmarkRows.map(this.mapRowToBookmark))

    return gifs
  }

  getAllDescendantFolderIds(folderId: string): string[] {
    const ids: string[] = []
    const stack: string[] = [folderId]
    while (stack.length > 0) {
      const current = stack.pop()!
      const children = this.db.all<{ id: string }>('SELECT id FROM folders WHERE parent_id = ?', [
        current
      ])
      for (const child of children) {
        ids.push(child.id)
        stack.push(child.id)
      }
    }
    return ids.filter((id) => id !== folderId)
  }

  async bulkAddToFolder(gifIds: { id: string; type: GifType }[], folderId: string): Promise<void> {
    this.db.transaction(() => {
      for (const gif of gifIds) {
        this.assignToFolder(gif.id, folderId, gif.type)
      }
    })
  }

  async incrementUsage(gifId: string, gifType: GifType): Promise<void> {
    const table = gifType === 'local' ? 'local_gifs' : 'bookmarked_gifs'
    const now = new Date().toISOString()

    this.db.run(`UPDATE ${table} SET times_used = times_used + 1, last_used = ? WHERE id = ?`, [
      now,
      gifId
    ])
  }

  getAllLocalGifs(): LocalGif[] {
    const rows = this.db.all<LocalGifRow>('SELECT * FROM local_gifs ORDER BY date_added DESC')
    return rows.map(this.mapRowToLocalGif)
  }

  getAllBookmarks(): BookmarkedGif[] {
    const rows = this.db.all<BookmarkedGifRow>(
      'SELECT * FROM bookmarked_gifs ORDER BY date_added DESC'
    )
    return rows.map(this.mapRowToBookmark)
  }

  getAllGifs(): GifItem[] {
    return [...this.getAllLocalGifs(), ...this.getAllBookmarks()]
  }

  async deleteAllGifs(): Promise<void> {
    const allLocal = this.getAllLocalGifs()
    const allKeys: GifKey[] = this.getAllGifs().map((g) => ({ id: g.id, type: g.type }))

    this.db.run('DELETE FROM gif_folder_assignments')
    this.db.run('DELETE FROM local_gifs')
    this.db.run('DELETE FROM bookmarked_gifs')
    for (const key of allKeys) this.emitChange({ kind: 'deleted', key })

    for (const gif of allLocal) {
      try {
        if (fs.existsSync(gif.filePath)) {
          fs.unlinkSync(gif.filePath)
        }
      } catch (error) {
        log.error(`Failed to delete GIF file: ${gif.filePath}`, error)
      }
      try {
        if (fs.existsSync(gif.thumbnailPath)) {
          fs.unlinkSync(gif.thumbnailPath)
        }
      } catch (error) {
        log.error(`Failed to delete thumbnail: ${gif.thumbnailPath}`, error)
      }
    }
  }

  private mapRowToLocalGif(row: LocalGifRow): LocalGif {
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
      notes: row.notes,
      aiDescription: row.ai_description ?? null
    }
  }

  private mapRowToBookmark(row: BookmarkedGifRow): BookmarkedGif {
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
      notes: row.notes,
      aiDescription: row.ai_description ?? null
    }
  }
}

/**
 * Renames `oldTag` to `newTag` within one gif's tag list, merging (deduping)
 * if `newTag` is already present. Returns null if `oldTag` isn't in the list.
 */
function renameTagInList(tags: string[], oldTag: string, newTag: string): string[] | null {
  if (!tags.includes(oldTag)) return null
  const withoutOld = tags.filter((t) => t !== oldTag && t !== newTag)
  return [...withoutOld, newTag]
}
