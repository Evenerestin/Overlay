/**
 * IPC Handlers - Electron main process handlers for renderer communication
 */

import { ipcMain } from 'electron'
import { BookmarkedGif, LocalGif } from '../shared/types'
import { getDatabaseManager, initializeDatabase } from './database/Database'
import { EnhancedSearch } from './services/EnhancedSearch'
import { FolderManager } from './services/FolderManager'
import { GifOrganizer } from './services/GifOrganizer'
import { SmartFolderManager } from './services/SmartFolderManager'

let folderManager: FolderManager
let gifOrganizer: GifOrganizer
let smartFolderManager: SmartFolderManager
let enhancedSearch: EnhancedSearch

/**
 * Initialize all services
 */
export async function initializeServices() {
  await initializeDatabase()

  folderManager = new FolderManager()
  gifOrganizer = new GifOrganizer()
  smartFolderManager = new SmartFolderManager(gifOrganizer)
  enhancedSearch = new EnhancedSearch(gifOrganizer)

  console.log('Services initialized')
}

/**
 * Register all IPC handlers
 */
export function registerIpcHandlers() {
  // ============================================
  // FOLDER OPERATIONS
  // ============================================

  ipcMain.handle('get-folder-tree', async () => {
    return folderManager.getFolderTree()
  })

  ipcMain.handle('create-folder', async (_, options) => {
    return await folderManager.createFolder(options)
  })

  ipcMain.handle('update-folder', async (_, id, updates) => {
    return await folderManager.updateFolder(id, updates)
  })

  ipcMain.handle('delete-folder', async (_, id, deleteGifs = false) => {
    return await folderManager.deleteFolder(id, deleteGifs)
  })

  ipcMain.handle('move-folder', async (_, id, newParentId) => {
    return await folderManager.moveFolder(id, newParentId)
  })

  ipcMain.handle('get-folder-path', async (_, folderId) => {
    return await folderManager.getFolderPath(folderId)
  })

  ipcMain.handle('rename-folder', async (_, id, newName) => {
    return await folderManager.updateFolder(id, { name: newName })
  })

  // ============================================
  // GIF OPERATIONS
  // ============================================

  ipcMain.handle('add-local-gif', async (_, options) => {
    const { fileName, fileData, folderId } = options

    // Write buffer to temp file
    const { tmpdir } = require('os')
    const { join } = require('path')
    const { writeFileSync } = require('fs')
    const tempPath = join(tmpdir(), fileName)

    writeFileSync(tempPath, Buffer.from(fileData))

    // Add the GIF from temp path
    const result = await gifOrganizer.addLocalGif({
      filePath: tempPath,
      folderId
    })

    // Clean up temp file
    const { unlinkSync } = require('fs')
    try {
      unlinkSync(tempPath)
    } catch (error) {
      console.error('Failed to clean up temp file:', error)
    }

    return result
  })

  ipcMain.handle('add-bookmark', async (_, options) => {
    return await gifOrganizer.addBookmark(options)
  })

  ipcMain.handle('update-local-gif', async (_, id, updates) => {
    return await gifOrganizer.updateLocalGif(id, updates)
  })

  ipcMain.handle('update-bookmark', async (_, id, updates) => {
    return await gifOrganizer.updateBookmark(id, updates)
  })

  ipcMain.handle('delete-gif', async (_, id, type) => {
    if (type === 'local') {
      return await gifOrganizer.deleteLocalGif(id)
    } else {
      return await gifOrganizer.deleteBookmark(id)
    }
  })

  ipcMain.handle('toggle-favorite', async (_, id, type) => {
    const gif = type === 'local' ? gifOrganizer.getLocalGif(id) : gifOrganizer.getBookmark(id)

    if (!gif) return

    const update = { isFavorite: !gif.isFavorite }

    if (type === 'local') {
      await gifOrganizer.updateLocalGif(id, update)
    } else {
      await gifOrganizer.updateBookmark(id, update)
    }
  })

  ipcMain.handle('assign-to-folder', async (_, gifId, folderId, gifType) => {
    return await gifOrganizer.assignToFolder(gifId, folderId, gifType)
  })

  ipcMain.handle('remove-from-folder', async (_, gifId, folderId) => {
    return await gifOrganizer.removeFromFolder(gifId, folderId)
  })

  ipcMain.handle('get-gifs-in-folder', async (_, folderId, recursive = false) => {
    return gifOrganizer.getGifsInFolder(folderId, recursive)
  })

  ipcMain.handle('get-gif-details', async (_, gifId) => {
    // Try local first, then bookmark
    let gif: LocalGif | BookmarkedGif | null = gifOrganizer.getLocalGif(gifId)
    let type: 'local' | 'bookmark' = 'local'

    if (!gif) {
      gif = gifOrganizer.getBookmark(gifId)
      type = 'bookmark'
    }

    if (!gif) return null

    const folderIds = gifOrganizer.getGifFolders(gifId, type)
    const folders = folderIds.map((id) => folderManager.getFolder(id)).filter(Boolean)

    return { gif, folders }
  })

  // ============================================
  // SEARCH
  // ============================================

  ipcMain.handle('search-gifs', async (_, options) => {
    return await enhancedSearch.search(options)
  })

  ipcMain.handle('search-in-folder', async (_, folderId, query) => {
    const items = await enhancedSearch.searchInFolder(folderId, query)
    return { items, totalCount: items.length }
  })

  ipcMain.handle('get-suggested-tags', async (_, input) => {
    return enhancedSearch.getSuggestedTags(input)
  })

  // ============================================
  // SMART FOLDERS
  // ============================================

  ipcMain.handle('create-smart-folder', async (_, folderId, rules) => {
    return await smartFolderManager.createSmartFolder(folderId, rules)
  })

  ipcMain.handle('refresh-smart-folder', async (_, folderId) => {
    return await smartFolderManager.refreshSmartFolder(folderId)
  })

  ipcMain.handle('refresh-all-smart-folders', async () => {
    return await smartFolderManager.refreshAllSmartFolders()
  })

  // ============================================
  // DISCORD INTEGRATION (placeholder)
  // ============================================

  ipcMain.handle('send-gif', async (_, gifId) => {
    // TODO: Implement Discord sending
    console.log('Sending GIF:', gifId)

    // Try local first
    let gif: LocalGif | BookmarkedGif | null = gifOrganizer.getLocalGif(gifId)
    let type: 'local' | 'bookmark' = 'local'

    if (!gif) {
      gif = gifOrganizer.getBookmark(gifId)
      type = 'bookmark'
    }

    if (gif) {
      await gifOrganizer.incrementUsage(gifId, type)
      return { success: true, method: 'clipboard' }
    }

    return { success: false, error: 'GIF not found' }
  })

  ipcMain.handle('check-discord-status', async () => {
    // TODO: Implement Discord window detection
    return 'Not Connected'
  })

  // ============================================
  // UTILITY
  // ============================================

  ipcMain.handle('get-database-stats', async () => {
    return getDatabaseManager().getStats()
  })

  ipcMain.handle('open-settings', async () => {
    console.log('Opening settings...')
    // TODO: Implement settings window
  })

  ipcMain.handle('open-in-explorer', async (_, filePath) => {
    const { shell } = require('electron')
    shell.showItemInFolder(filePath)
  })

  // Delete all GIFs (local and bookmarks) in a single transaction
  ipcMain.handle('delete-all-gifs', async () => {
    await gifOrganizer.deleteAllGifs()
    return { success: true }
  })

  console.log('IPC handlers registered')
}
