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

  getFolder(id: string): Folder | null {
    const row = this.db.get<any>('SELECT * FROM folders WHERE id = ?', [id])

    if (!row) return null

    return this.mapRowToFolder(row)
  }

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

  async deleteFolder(id: string, deleteGifs: boolean = false): Promise<void> {
    if (Object.values(SYSTEM_FOLDERS).some((f) => f.id === id)) {
      throw new Error('Cannot delete system folders')
    }

    this.db.transaction(() => {
      if (deleteGifs) {
        this.db.run('DELETE FROM local_gifs WHERE folder_id = ?', [id])
        this.db.run('DELETE FROM bookmarked_gifs WHERE folder_id = ?', [id])
      } else {
        this.db.run('UPDATE local_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
        this.db.run('UPDATE bookmarked_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
      }

      this.db.run('DELETE FROM gif_folder_assignments WHERE folder_id = ?', [id])

      this.db.run('DELETE FROM smart_folders WHERE folder_id = ?', [id])

      this.db.run('DELETE FROM folders WHERE id = ?', [id])
    })
  }

  async emptyFolder(id: string): Promise<void> {
    if (Object.values(SYSTEM_FOLDERS).some((f) => f.id === id)) {
      throw new Error('Cannot empty system folders')
    }

    this.db.transaction(() => {
      this.db.run('UPDATE local_gifs SET folder_id = NULL WHERE folder_id = ?', [id])
      this.db.run('UPDATE bookmarked_gifs SET folder_id = NULL WHERE folder_id = ?', [id])

      this.db.run('DELETE FROM gif_folder_assignments WHERE folder_id = ?', [id])
    })
  }

  async moveFolder(id: string, newParentId: string | null): Promise<void> {
    if (newParentId && (await this.isDescendant(newParentId, id))) {
      throw new Error('Cannot move folder into its own descendant')
    }

    this.db.run('UPDATE folders SET parent_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
      newParentId,
      id
    ])
  }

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

  getRootFolders(): Folder[] {
    const rows = this.db.all<any>(
      'SELECT * FROM folders WHERE parent_id IS NULL ORDER BY position, name'
    )

    return rows.map(this.mapRowToFolder)
  }

  getChildFolders(parentId: string): Folder[] {
    const rows = this.db.all<any>(
      'SELECT * FROM folders WHERE parent_id = ? ORDER BY position, name',
      [parentId]
    )

    return rows.map(this.mapRowToFolder)
  }

  getFolderTree(): FolderTreeNode[] {
    const rootFolders = this.getRootFolders()
    return rootFolders.map((folder) => this.buildTreeNode(folder))
  }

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

  getGifCount(folderId: string): number {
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

    const result = this.db.get<{ count: number }>(
      `SELECT COUNT(*) as count FROM gif_folder_assignments WHERE folder_id = ?`,
      [folderId]
    )

    return result?.count || 0
  }

  async getFolderStats(folderId: string): Promise<FolderStats> {
    return {
      totalGifs: this.getGifCount(folderId),
      totalSize: 0,
      mostUsedGif: null,
      recentlyAdded: [],
      popularTags: [],
      averageUseCount: 0
    }
  }

  async duplicateFolder(folderId: string): Promise<Folder> {
    const original = this.getFolder(folderId)
    if (!original) throw new Error('Folder not found')

    const newFolder = await this.createFolder({
      name: `${original.name} (Copy)`,
      parentId: original.parentId,
      color: original.color,
      icon: original.icon
    })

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

  getEmptyFolders(): Folder[] {
    const allFolders = this.db.all<any>('SELECT * FROM folders')
    return allFolders.map(this.mapRowToFolder).filter((folder) => {
      const count = this.getGifCount(folder.id)
      return count === 0
    })
  }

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
