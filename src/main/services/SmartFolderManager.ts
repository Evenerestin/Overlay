/**
 * SmartFolderManager - Auto-populated folders based on rules
 */

import { GifItem, SmartFolder, SmartFolderRules } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'
import { GifOrganizer } from './GifOrganizer'

export class SmartFolderManager {
  private db = getDatabaseManager()
  private gifOrganizer: GifOrganizer

  constructor(gifOrganizer: GifOrganizer) {
    this.gifOrganizer = gifOrganizer
  }

  /**
   * Create a smart folder with rules
   */
  async createSmartFolder(folderId: string, rules: SmartFolderRules): Promise<void> {
    this.db.run('INSERT OR REPLACE INTO smart_folders (id, folder_id, rules) VALUES (?, ?, ?)', [
      folderId,
      folderId,
      JSON.stringify(rules)
    ])

    await this.refreshSmartFolder(folderId)
  }

  /**
   * Get smart folder rules
   */
  getSmartFolderRules(folderId: string): SmartFolderRules | null {
    const row = this.db.get<{ rules: string }>(
      'SELECT rules FROM smart_folders WHERE folder_id = ?',
      [folderId]
    )

    if (!row) return null
    return JSON.parse(row.rules)
  }

  /**
   * Check if folder is a smart folder
   */
  isSmartFolder(folderId: string): boolean {
    const row = this.db.get<{ folder_id: string }>(
      'SELECT folder_id FROM smart_folders WHERE folder_id = ?',
      [folderId]
    )

    return !!row
  }

  /**
   * Refresh smart folder contents based on rules
   */
  async refreshSmartFolder(folderId: string): Promise<void> {
    const rules = this.getSmartFolderRules(folderId)
    if (!rules) return

    // Clear existing assignments for this smart folder
    this.db.run('DELETE FROM gif_folder_assignments WHERE folder_id = ?', [folderId])

    // Get all GIFs that match the rules
    const matchingGifs = this.findMatchingGifs(rules)

    // Assign matching GIFs to folder
    this.db.transaction(() => {
      for (const gif of matchingGifs) {
        this.gifOrganizer.assignToFolder(gif.id, folderId, gif.type)
      }
    })
  }

  /**
   * Find GIFs that match smart folder rules
   */
  private findMatchingGifs(rules: SmartFolderRules): GifItem[] {
    const allGifs = this.gifOrganizer.getAllGifs()

    return allGifs.filter((gif) => this.matchesRules(gif, rules))
  }

  /**
   * Check if a GIF matches smart folder rules
   */
  private matchesRules(gif: GifItem, rules: SmartFolderRules): boolean {
    // Check favorite flag
    if (rules.isFavorite !== undefined) {
      if (gif.isFavorite !== rules.isFavorite) return false
    }

    // Check tags (must have at least one matching tag)
    if (rules.tags && rules.tags.length > 0) {
      const hasMatchingTag = rules.tags.some((tag) =>
        gif.tags.some((gifTag) => gifTag.toLowerCase() === tag.toLowerCase())
      )
      if (!hasMatchingTag) return false
    }

    // Check minimum usage
    if (rules.minUsage !== undefined) {
      if (gif.timesUsed < rules.minUsage) return false
    }

    // Check max file size (local GIFs only)
    if (rules.maxFileSize !== undefined && gif.type === 'local') {
      if (gif.fileSize > rules.maxFileSize) return false
    }

    // Check added after date
    if (rules.addedAfter) {
      const afterDate =
        typeof rules.addedAfter === 'string'
          ? this.parseDateString(rules.addedAfter as any)
          : rules.addedAfter

      if (gif.dateAdded < afterDate) return false
    }

    // Check source (bookmarked GIFs only)
    if (rules.source && rules.source.length > 0 && gif.type === 'bookmark') {
      if (!rules.source.includes(gif.source)) return false
    }

    return true
  }

  /**
   * Parse date string like "7_days" to actual Date
   */
  private parseDateString(dateStr: string): Date {
    const match = dateStr.match(/^(\d+)_(days|hours|weeks|months)$/)
    if (!match) return new Date(dateStr)

    const amount = parseInt(match[1])
    const unit = match[2]
    const now = Date.now()

    const ms = {
      hours: 60 * 60 * 1000,
      days: 24 * 60 * 60 * 1000,
      weeks: 7 * 24 * 60 * 60 * 1000,
      months: 30 * 24 * 60 * 60 * 1000
    }

    return new Date(now - amount * ms[unit])
  }

  /**
   * Get predefined smart folder configurations
   */
  static getPredefinedSmartFolders() {
    return {
      favorites: {
        name: 'Favorites',
        icon: 'star',
        color: '#F59E0B',
        rules: { isFavorite: true }
      },
      recent: {
        name: 'Recent',
        icon: 'clock',
        color: '#3B82F6',
        rules: { addedAfter: '7_days' as any }
      },
      mostUsed: {
        name: 'Most Used',
        icon: 'trending-up',
        color: '#10B981',
        rules: { minUsage: 10 }
      },
      largFiles: {
        name: 'Large Files',
        icon: 'hard-drive',
        color: '#EF4444',
        rules: { maxFileSize: 5 * 1024 * 1024 } // 5MB
      },
      untagged: {
        name: 'Untagged',
        icon: 'tag',
        color: '#6B7280',
        rules: {} // Special handling needed
      }
    }
  }

  /**
   * Refresh all smart folders
   */
  async refreshAllSmartFolders(): Promise<void> {
    const smartFolders = this.db.all<{ folder_id: string }>('SELECT folder_id FROM smart_folders')

    for (const folder of smartFolders) {
      await this.refreshSmartFolder(folder.folder_id)
    }
  }

  /**
   * Update smart folder rules
   */
  async updateSmartFolderRules(folderId: string, rules: SmartFolderRules): Promise<void> {
    this.db.run('UPDATE smart_folders SET rules = ? WHERE folder_id = ?', [
      JSON.stringify(rules),
      folderId
    ])

    await this.refreshSmartFolder(folderId)
  }

  /**
   * Delete smart folder (removes rules, keeps folder)
   */
  async deleteSmartFolder(folderId: string): Promise<void> {
    this.db.run('DELETE FROM smart_folders WHERE folder_id = ?', [folderId])
  }
}
