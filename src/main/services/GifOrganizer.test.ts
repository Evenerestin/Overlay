import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from '../database/Database'
import type { FolderManager as FolderManagerClass } from './FolderManager'
import type { GifOrganizer as GifOrganizerClass } from './GifOrganizer'

// GifOrganizer statically imports Database.ts, which statically imports
// node:sqlite — unavailable before Node 22.5. That makes the module itself
// unimportable on older Node, so this whole file gates on dynamic import.
const sqliteAvailable = await hasNodeSqlite()

// Minimal valid 1x1 transparent GIF89a, so sharp's metadata/thumbnail calls
// succeed instead of falling back to the copy-as-thumbnail error path.
const ONE_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')

describe.skipIf(!sqliteAvailable)('GifOrganizer', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let initializeDatabase: typeof DatabaseModule.initializeDatabase
  let FolderManager: typeof FolderManagerClass
  let GifOrganizer: typeof GifOrganizerClass
  let folderManager: FolderManagerClass
  let gifOrganizer: GifOrganizerClass

  beforeAll(async () => {
    const dbMod = await import('../database/Database')
    closeDatabase = dbMod.closeDatabase
    initializeDatabase = dbMod.initializeDatabase
    ;({ FolderManager } = await import('./FolderManager'))
    ;({ GifOrganizer } = await import('./GifOrganizer'))
  })

  beforeEach(async () => {
    const dbPath = path.join(app.getPath('userData'), 'data', 'gifs.db')
    if (fs.existsSync(dbPath)) fs.unlinkSync(dbPath)
    await initializeDatabase()
    folderManager = new FolderManager()
    gifOrganizer = new GifOrganizer()
  })

  afterEach(() => {
    closeDatabase()
  })

  it('adds a local gif, writing the file and thumbnail to disk', async () => {
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'reaction.gif',
      fileData: ONE_PIXEL_GIF,
      title: 'Reaction'
    })

    expect(gif.title).toBe('Reaction')
    expect(fs.existsSync(gif.filePath)).toBe(true)
    expect(fs.existsSync(gif.thumbnailPath)).toBe(true)
    expect(gifOrganizer.getLocalGif(gif.id)).toEqual(gif)
  })

  it('assigns a local gif to a folder on add when folderId is given', async () => {
    const folder = await folderManager.createFolder({ name: 'Reactions' })
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'reaction.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: folder.id
    })

    expect(gifOrganizer.getGifsInFolder(folder.id).map((g) => g.id)).toEqual([gif.id])
    expect(gifOrganizer.getGifFolders(gif.id, 'local')).toEqual([folder.id])
  })

  it('deletes a local gif, removing its files, row, and folder assignments', async () => {
    const folder = await folderManager.createFolder({ name: 'Temp' })
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'temp.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: folder.id
    })

    await gifOrganizer.deleteLocalGif(gif.id)

    expect(gifOrganizer.getLocalGif(gif.id)).toBeNull()
    expect(fs.existsSync(gif.filePath)).toBe(false)
    expect(fs.existsSync(gif.thumbnailPath)).toBe(false)
    expect(gifOrganizer.getGifsInFolder(folder.id)).toHaveLength(0)
  })

  it('deleting a nonexistent local gif is a no-op', async () => {
    await expect(gifOrganizer.deleteLocalGif('does-not-exist')).resolves.toBeUndefined()
  })

  it('updates local gif fields', async () => {
    const gif = await gifOrganizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF })

    await gifOrganizer.updateLocalGif(gif.id, { title: 'Renamed', isFavorite: true, notes: 'n' })

    const updated = gifOrganizer.getLocalGif(gif.id)
    expect(updated?.title).toBe('Renamed')
    expect(updated?.isFavorite).toBe(true)
    expect(updated?.notes).toBe('n')
  })

  it('moves a gif between folders via removeFromFolder/assignToFolder', async () => {
    const folderA = await folderManager.createFolder({ name: 'A' })
    const folderB = await folderManager.createFolder({ name: 'B' })
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'a.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: folderA.id
    })

    await gifOrganizer.removeFromFolder(gif.id, folderA.id)
    await gifOrganizer.assignToFolder(gif.id, folderB.id, 'local')

    expect(gifOrganizer.getGifsInFolder(folderA.id)).toHaveLength(0)
    expect(gifOrganizer.getGifsInFolder(folderB.id).map((g) => g.id)).toEqual([gif.id])
  })

  it('assigning the same gif to a folder twice does not throw or duplicate', async () => {
    const folder = await folderManager.createFolder({ name: 'Dup' })
    const gif = await gifOrganizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF })

    await gifOrganizer.assignToFolder(gif.id, folder.id, 'local')
    await gifOrganizer.assignToFolder(gif.id, folder.id, 'local')

    expect(gifOrganizer.getGifsInFolder(folder.id)).toHaveLength(1)
  })

  it('includes gifs from descendant folders when listing recursively', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    const child = await folderManager.createFolder({ name: 'Child', parentId: parent.id })
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'a.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: child.id
    })

    expect(gifOrganizer.getGifsInFolder(parent.id, false)).toHaveLength(0)
    expect(gifOrganizer.getGifsInFolder(parent.id, true).map((g) => g.id)).toEqual([gif.id])
  })

  it('does not duplicate a gif assigned to both a parent folder and its child when listing recursively', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    const child = await folderManager.createFolder({ name: 'Child', parentId: parent.id })
    const gif = await gifOrganizer.addLocalGif({
      fileName: 'a.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: parent.id
    })
    await gifOrganizer.assignToFolder(gif.id, child.id, 'local')

    const results = gifOrganizer.getGifsInFolder(parent.id, true)

    expect(results.map((g) => g.id)).toEqual([gif.id])
  })

  it('adds, updates, and deletes a bookmark', async () => {
    const bookmark = await gifOrganizer.addBookmark({
      url: 'https://example.com/a.gif',
      title: 'Bookmarked'
    })
    expect(gifOrganizer.getBookmark(bookmark.id)).toEqual(bookmark)

    await gifOrganizer.updateBookmark(bookmark.id, { title: 'Renamed', isFavorite: true })
    expect(gifOrganizer.getBookmark(bookmark.id)?.title).toBe('Renamed')

    await gifOrganizer.deleteBookmark(bookmark.id)
    expect(gifOrganizer.getBookmark(bookmark.id)).toBeNull()
  })

  it('increments usage stats for local gifs', async () => {
    const gif = await gifOrganizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF })

    await gifOrganizer.incrementUsage(gif.id, 'local')

    const updated = gifOrganizer.getLocalGif(gif.id)
    expect(updated?.timesUsed).toBe(1)
    expect(updated?.lastUsed).not.toBeNull()
  })

  describe('tag management', () => {
    it('renames a tag on a single local gif', async () => {
      const gif = await gifOrganizer.addLocalGif({
        fileName: 'a.gif',
        fileData: ONE_PIXEL_GIF,
        tags: ['foo']
      })

      const result = await gifOrganizer.renameTagGlobally('foo', 'bar')

      expect(result.updatedCount).toBe(1)
      expect(gifOrganizer.getLocalGif(gif.id)?.tags).toEqual(['bar'])
    })

    it('merges duplicates when renaming into a tag the gif already has', async () => {
      const gif = await gifOrganizer.addLocalGif({
        fileName: 'a.gif',
        fileData: ONE_PIXEL_GIF,
        tags: ['foo', 'bar']
      })

      await gifOrganizer.renameTagGlobally('foo', 'bar')

      expect(gifOrganizer.getLocalGif(gif.id)?.tags).toEqual(['bar'])
    })

    it('renames a tag across both local gifs and bookmarks in one call', async () => {
      const local = await gifOrganizer.addLocalGif({
        fileName: 'a.gif',
        fileData: ONE_PIXEL_GIF,
        tags: ['foo']
      })
      const bookmark = await gifOrganizer.addBookmark({
        url: 'https://example.com/a.gif',
        tags: ['foo']
      })

      const result = await gifOrganizer.renameTagGlobally('foo', 'bar')

      expect(result.updatedCount).toBe(2)
      expect(gifOrganizer.getLocalGif(local.id)?.tags).toEqual(['bar'])
      expect(gifOrganizer.getBookmark(bookmark.id)?.tags).toEqual(['bar'])
    })

    it('renaming a tag no gif has is a no-op', async () => {
      await gifOrganizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF, tags: ['foo'] })

      const result = await gifOrganizer.renameTagGlobally('missing', 'bar')

      expect(result.updatedCount).toBe(0)
    })

    it('deletes a tag from every gif/bookmark that has it, leaving other tags intact', async () => {
      const local = await gifOrganizer.addLocalGif({
        fileName: 'a.gif',
        fileData: ONE_PIXEL_GIF,
        tags: ['foo', 'keep']
      })
      const bookmark = await gifOrganizer.addBookmark({
        url: 'https://example.com/a.gif',
        tags: ['foo']
      })

      const result = await gifOrganizer.deleteTagGlobally('foo')

      expect(result.updatedCount).toBe(2)
      expect(gifOrganizer.getLocalGif(local.id)?.tags).toEqual(['keep'])
      expect(gifOrganizer.getBookmark(bookmark.id)?.tags).toEqual([])
    })

    it('deleting a tag no gif has is a no-op', async () => {
      const result = await gifOrganizer.deleteTagGlobally('missing')

      expect(result.updatedCount).toBe(0)
    })
  })

  it('emits updated only when an update includes aiDescription', async () => {
    const local = await gifOrganizer.addLocalGif({ fileName: 'a.gif', fileData: ONE_PIXEL_GIF })
    const bookmark = await gifOrganizer.addBookmark({ url: 'https://example.com/a.gif' })
    const events: unknown[] = []
    gifOrganizer.setChangeListener((e) => events.push(e))

    await gifOrganizer.updateLocalGif(local.id, { title: 'x', isFavorite: true })
    await gifOrganizer.updateBookmark(bookmark.id, { tags: ['a'] })
    expect(events).toEqual([])

    await gifOrganizer.updateLocalGif(local.id, { aiDescription: 'a cat' })
    await gifOrganizer.updateBookmark(bookmark.id, { aiDescription: null })
    expect(events).toEqual([
      { kind: 'updated', key: { id: local.id, type: 'local' } },
      { kind: 'updated', key: { id: bookmark.id, type: 'bookmark' } }
    ])
  })

  it('deleteAllGifs clears both tables, assignments, and files on disk', async () => {
    const folder = await folderManager.createFolder({ name: 'F' })
    const local = await gifOrganizer.addLocalGif({
      fileName: 'a.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: folder.id
    })
    await gifOrganizer.addBookmark({ url: 'https://example.com/a.gif' })

    await gifOrganizer.deleteAllGifs()

    expect(gifOrganizer.getAllGifs()).toHaveLength(0)
    expect(fs.existsSync(local.filePath)).toBe(false)
    expect(gifOrganizer.getGifsInFolder(folder.id)).toHaveLength(0)
  })
})
