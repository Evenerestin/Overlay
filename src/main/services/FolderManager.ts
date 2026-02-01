/**
 * FolderManager - Handles all folder operations
 */

import { randomUUID } from 'crypto'
import {
  CreateFolderOptions,
  Folder,
  FolderStats,
  FolderTreeNode,
  GifItem,
  SYSTEM_FOLDERS,
  UpdateFolderOptions
} from '../../shared/types'
import { getDatabaseManager } from '../database/Database'

export class FolderManager {
  private db = getDatabaseManager()

  /**
   * Create a new folder
   */
  async createFolder(options: CreateFolderOptions): Promise<Folder> {
    const id = randomUUID()
    const now = new Date().toISOString()

    this.db.run(
      `INSERT INTO folders (id, name, parent_id, color, icon, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        options.name,
        options.parentId || null,
        options.color || '#8B5CF6',
        options.icon || 'folder',
        options.position || 0,
        now,
        now
      ]
    )

    return this.getFolder(id)!
  }

  /**
   * Get folder by ID
   */
  getFolder(id: string): Folder | null {
    const row = this.db.get<any>('SELECT * FROM folders WHERE id = ?', [id])

    if (!row) return null

    return this.mapRowToFolder(row)
  }

  /**
   * Update folder
   */
  async updateFolder(id: string, updates: UpdateFolderOptions): Promise<void> {
    const setClauses: string[] = []
    const values: any[] = []

    if (updates.name !== undefined) {
      setClauses.push('name = ?')
      values.push(updates.name)
    }
    if (updates.parentId !== undefined) {
      setClauses.push('parent_id = ?')
      values.push(updates.parentId)
    }
    if (updates.color !== undefined) {
      setClauses.push('color = ?')
      values.push(updates.color)
    }
    if (updates.icon !== undefined) {
      setClauses.push('icon = ?')
      values.push(updates.icon)
    }
    if (updates.position !== undefined) {
      setClauses.push('position = ?')
      values.push(updates.position)
    }

    if (setClauses.length === 0) return

    setClauses.push('updated_at = CURRENT_TIMESTAMP')
    values.push(id)

    this.db.run(`UPDATE folders SET ${setClauses.join(', ')} WHERE id = ?`, values)
  }

  /**
   * Delete folder (and optionally its GIFs)
   */
  async deleteFolder(id: string, deleteGifs: boolean = false): Promise<void> {
    // Check if it's a system folder
    if (Object.values(SYSTEM_FOLDERS).some((f) => f.id === id)) {
      throw new Error('Cannot delete system folders')
    }

    this.db.transaction(() => {
      if (deleteGifs) {
        // Delete all GIFs in this folder
        this.db.run('DELETE FROM local_gifs WHERE folder_id = ?', [id])
        this.db.run('DELETE FROM bookmarked_gifs WHERE folder_id = ?', [id])
      } else {
        // Just unassign GIFs from folder
        this.db.run('UPDATE local_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
        this.db.run('UPDATE bookmarked_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
      }

      // Delete folder assignments
      this.db.run('DELETE FROM gif_folder_assignments WHERE folder_id = ?', [id])

      // Delete smart folder rules if exists
      this.db.run('DELETE FROM smart_folders WHERE folder_id = ?', [id])

      // Delete the folder (cascade will handle children)
      this.db.run('DELETE FROM folders WHERE id = ?', [id])
    })
  }

  /**
   * Empty folder (remove all GIF assignments but keep the folder)
   */
  async emptyFolder(id: string): Promise<void> {
    // Check if it's a system folder
    if (Object.values(SYSTEM_FOLDERS).some((f) => f.id === id)) {
      throw new Error('Cannot empty system folders')
    }

    this.db.transaction(() => {
      // Unassign GIFs from folder (move to unassigned)
      this.db.run('UPDATE local_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
      this.db.run('UPDATE bookmarked_gifs SET folder_id = NULL WHERE folder_id = ?', [id])

      // Delete folder assignments
      this.db.run('DELETE FROM gif_folder_assignments WHERE folder_id = ?', [id])
    })
  }

  /**
   * Move folder to new parent
   */
  async moveFolder(id: string, newParentId: string | null): Promise<void> {
    // Prevent circular references
    if (newParentId && (await this.isDescendant(newParentId, id))) {
      throw new Error('Cannot move folder into its own descendant')
    }

    this.db.run('UPDATE folders SET parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
      newParentId,
      id
    ])
  }

  /**
   * Check if potentialDescendant is a descendant of ancestor
   */
  async isDescendant(potentialDescendant: string, ancestor: string): Promise<boolean> {
    let currentId: string | null = potentialDescendant

    while (currentId) {
      if (currentId === ancestor) return true

      const folder = this.db.get<{ parent_id: string | null }>(
        'SELECT parent_id FROM folders WHERE id = ?',
        [currentId]
      )

      currentId = folder?.parent_id || null
    }

    return false
  }

  /**
   * Get folder path (breadcrumb)
   */
  async getFolderPath(folderId: string): Promise<string[]> {
    const path: string[] = []
    let currentId: string | null = folderId

    while (currentId) {
      const folder = this.db.get<{ name: string; parent_id: string | null }>(
        'SELECT name, parent_id FROM folders WHERE id = ?',
        [currentId]
      )

      if (!folder) break
      path.unshift(folder.name)
      currentId = folder.parent_id
    }

    return path
  }

  /**
   * Get all root folders (no parent)
   */
  getRootFolders(): Folder[] {
    const rows = this.db.all<any>(
      'SELECT * FROM folders WHERE parent_id IS NULL ORDER BY position, name'
    )

    return rows.map(this.mapRowToFolder)
  }

  /**
   * Get children of a folder
   */
  getChildFolders(parentId: string): Folder[] {
    const rows = this.db.all<any>(
      'SELECT * FROM folders WHERE parent_id = ? ORDER BY position, name',
      [parentId]
    )

    return rows.map(this.mapRowToFolder)
  }

  /**
   * Get complete folder tree
   */
  getFolderTree(): FolderTreeNode[] {
    const rootFolders = this.getRootFolders()
    return rootFolders.map((folder) => this.buildTreeNode(folder))
  }

  /**
   * Build tree node recursively
   */
  private buildTreeNode(folder: Folder): FolderTreeNode {
    const children = this.getChildFolders(folder.id)
    const gifCount = this.getGifCount(folder.id)

    return {
      folder,
      children: children.map((child) => this.buildTreeNode(child)),
      isExpanded: false,
      gifCount
    }
  }

  /**
   * Get number of GIFs in folder (direct only, not recursive)
   */
  getGifCount(folderId: string): number {
    // System folders have special logic
    if (folderId === 'all') {
      const local = this.db.get<{ count: number }>('SELECT COUNT(*) as count FROM local_gifs')
      const bookmarked = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM bookmarked_gifs'
      )
      return (local?.count || 0) + (bookmarked?.count || 0)
    }

    if (folderId === 'favorites') {
      const local = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM local_gifs WHERE is_favorite = 1'
      )
      const bookmarked = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM bookmarked_gifs WHERE is_favorite = 1'
      )
      return (local?.count || 0) + (bookmarked?.count || 0)
    }

    if (folderId === 'recent') {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const local = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM local_gifs WHERE date_added > ?',
        [sevenDaysAgo]
      )
      const bookmarked = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM bookmarked_gifs WHERE date_added > ?',
        [sevenDaysAgo]
      )
      return (local?.count || 0) + (bookmarked?.count || 0)
    }

    if (folderId === 'unorganized') {
      const local = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM local_gifs WHERE folder_id IS NULL'
      )
      const bookmarked = this.db.get<{ count: number }>(
        'SELECT COUNT(*) as count FROM bookmarked_gifs WHERE folder_id IS NULL'
      )
      return (local?.count || 0) + (bookmarked?.count || 0)
    }

    // Regular folders: count direct assignments
    const result = this.db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM gif_folder_assignments WHERE folder_id = ?`,
      [folderId]
    )

    return result?.count || 0
  }

  /**
   * Get folder statistics
   */
  async getFolderStats(folderId: string): Promise<FolderStats> {
    // This is a placeholder - will be implemented with GifOrganizer
    return {
      totalGifs: this.getGifCount(folderId),
      totalSize: 0,
      mostUsedGif: null,
      recentlyAdded: [],
      popularTags: [],
      averageUseCount: 0
    }
  }

  /**
   * Duplicate folder structure (without GIFs)
   */
  async duplicateFolder(folderId: string): Promise<Folder> {
    const original = this.getFolder(folderId)
    if (!original) throw new Error('Folder not found')

    const newFolder = await this.createFolder({
      name: `${original.name} (Copy)`,
      parentId: original.parentId,
      color: original.color,
      icon: original.icon
    })

    // Recursively duplicate children
    const children = this.getChildFolders(folderId)
    for (const child of children) {
      await this.duplicateFolderRecursive(child.id, newFolder.id)
    }

    return newFolder
  }

  private async duplicateFolderRecursive(sourceId: string, newParentId: string): Promise<void> {
    const source = this.getFolder(sourceId)
    if (!source) return

    const newFolder = await this.createFolder({
      name: source.name,
      parentId: newParentId,
      color: source.color,
      icon: source.icon
    })

    const children = this.getChildFolders(sourceId)
    for (const child of children) {
      await this.duplicateFolderRecursive(child.id, newFolder.id)
    }
  }

  /**
   * Get all empty folders
   */
  getEmptyFolders(): Folder[] {
    const allFolders = this.db.all<any>('SELECT * FROM folders')
    return allFolders.map(this.mapRowToFolder).filter((folder) => {
      const count = this.getGifCount(folder.id)
      return count === 0
    })
  }

  /**
   * Map database row to Folder object
   */
  private mapRowToFolder(row: any): Folder {
    return {
      id: row.id,
      name: row.name,
      parentId: row.parent_id,
      color: row.color,
      icon: row.icon,
      position: row.position,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at)
    }
  }
}
