import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Folder } from '../../shared/types'
import { SYSTEM_FOLDERS } from '../../shared/types'
import { hasNodeSqlite } from '../../test/nodeSqlite'
import type * as DatabaseModule from '../database/Database'
import type { FolderManager as FolderManagerClass } from './FolderManager'
import type { GifOrganizer as GifOrganizerClass } from './GifOrganizer'

const sqliteAvailable = await hasNodeSqlite()
const SYSTEM_FOLDER_IDS = new Set<string>(Object.values(SYSTEM_FOLDERS).map((f) => f.id))
const nonSystem = (folders: Folder[]): Folder[] =>
  folders.filter((f) => !SYSTEM_FOLDER_IDS.has(f.id))

describe.skipIf(!sqliteAvailable)('FolderManager', () => {
  let closeDatabase: typeof DatabaseModule.closeDatabase
  let getDatabaseManager: typeof DatabaseModule.getDatabaseManager
  let initializeDatabase: typeof DatabaseModule.initializeDatabase
  let FolderManager: typeof FolderManagerClass
  let GifOrganizer: typeof GifOrganizerClass
  let folderManager: FolderManagerClass
  let gifOrganizer: GifOrganizerClass

  // Minimal valid 1x1 transparent GIF89a, so sharp's metadata/thumbnail calls
  // succeed instead of falling back to the copy-as-thumbnail error path.
  const ONE_PIXEL_GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64')

  beforeAll(async () => {
    // Dynamically imported: these modules statically import node:sqlite via
    // Database.ts, which doesn't exist before Node 22.5 — a static top-level
    // import here would crash this file's module load even under skipIf.
    const dbMod = await import('../database/Database')
    closeDatabase = dbMod.closeDatabase
    getDatabaseManager = dbMod.getDatabaseManager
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

  it('creates a folder and reads it back', async () => {
    const folder = await folderManager.createFolder({ name: 'Reactions', color: '#123456' })
    expect(folder.name).toBe('Reactions')
    expect(folder.color).toBe('#123456')
    expect(folderManager.getFolder(folder.id)).toEqual(folder)
  })

  it('updates a folder', async () => {
    const folder = await folderManager.createFolder({ name: 'Original' })
    await folderManager.updateFolder(folder.id, { name: 'Renamed' })
    expect(folderManager.getFolder(folder.id)?.name).toBe('Renamed')
  })

  it('refuses to delete a system folder', async () => {
    await expect(folderManager.deleteFolder('favorites')).rejects.toThrow(
      'Cannot delete system folders'
    )
  })

  it('unassigns gifs from a deleted folder instead of deleting them by default', async () => {
    const folder = await folderManager.createFolder({ name: 'Temp' })
    const db = getDatabaseManager()
    db.run(
      `INSERT INTO local_gifs (id, file_path, thumbnail_path, file_size, width, height, folder_id, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['gif1', '/tmp/a.gif', '/tmp/a.jpg', 100, 10, 10, folder.id, '[]']
    )

    await folderManager.deleteFolder(folder.id)

    expect(folderManager.getFolder(folder.id)).toBeNull()
    const gif = db.get<{ folder_id: string | null }>(
      'SELECT folder_id FROM local_gifs WHERE id = ?',
      ['gif1']
    )
    expect(gif?.folder_id).toBeNull()
  })

  it('prevents moving a folder into its own descendant', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    const child = await folderManager.createFolder({ name: 'Child', parentId: parent.id })

    await expect(folderManager.moveFolder(parent.id, child.id)).rejects.toThrow(
      'Cannot move folder into its own descendant'
    )
  })

  it('reorders siblings when a beforeFolderId is given, since position is otherwise never set', async () => {
    const a = await folderManager.createFolder({ name: 'A' })
    const b = await folderManager.createFolder({ name: 'B' })
    const c = await folderManager.createFolder({ name: 'C' })

    // Without reordering, all three share position 0 and sort alphabetically.
    expect(nonSystem(folderManager.getRootFolders()).map((f) => f.id)).toEqual([a.id, b.id, c.id])

    // Move C to sit immediately before A.
    await folderManager.moveFolder(c.id, null, a.id)

    expect(nonSystem(folderManager.getRootFolders()).map((f) => f.id)).toEqual([c.id, a.id, b.id])
  })

  it('reorders to the end of the sibling list when beforeFolderId is null', async () => {
    const a = await folderManager.createFolder({ name: 'A' })
    const b = await folderManager.createFolder({ name: 'B' })

    await folderManager.moveFolder(a.id, null, null)

    expect(nonSystem(folderManager.getRootFolders()).map((f) => f.id)).toEqual([b.id, a.id])
  })

  it('reorders correctly when moving a folder to a new parent at the same time', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    const child1 = await folderManager.createFolder({ name: 'Child1', parentId: parent.id })
    const child2 = await folderManager.createFolder({ name: 'Child2', parentId: parent.id })
    const outsider = await folderManager.createFolder({ name: 'Outsider' })

    await folderManager.moveFolder(outsider.id, parent.id, child2.id)

    expect(folderManager.getChildFolders(parent.id).map((f) => f.id)).toEqual([
      child1.id,
      outsider.id,
      child2.id
    ])
  })

  it('leaves position untouched when beforeFolderId is omitted (plain re-parent)', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    const a = await folderManager.createFolder({ name: 'A' })
    const b = await folderManager.createFolder({ name: 'B' })

    await folderManager.moveFolder(b.id, parent.id)

    expect(folderManager.getFolder(b.id)?.position).toBe(0)
    expect(folderManager.getChildFolders(parent.id).map((f) => f.id)).toEqual([b.id])
    expect(nonSystem(folderManager.getRootFolders()).map((f) => f.id)).toEqual([a.id, parent.id])
  })

  it('builds a nested folder tree', async () => {
    const parent = await folderManager.createFolder({ name: 'Parent' })
    await folderManager.createFolder({ name: 'Child', parentId: parent.id })

    const tree = folderManager.getFolderTree()
    const parentNode = tree.find((node) => node.folder.id === parent.id)
    expect(parentNode?.children).toHaveLength(1)
    expect(parentNode?.children[0].folder.name).toBe('Child')
  })

  it('counts favorites via the favorites system folder', () => {
    const db = getDatabaseManager()
    db.run(
      `INSERT INTO local_gifs (id, file_path, thumbnail_path, file_size, width, height, is_favorite, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['gif1', '/tmp/a.gif', '/tmp/a.jpg', 100, 10, 10, 1, '[]']
    )
    db.run(
      `INSERT INTO local_gifs (id, file_path, thumbnail_path, file_size, width, height, is_favorite, tags)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ['gif2', '/tmp/b.gif', '/tmp/b.jpg', 100, 10, 10, 0, '[]']
    )

    expect(folderManager.getGifCount('favorites')).toBe(1)
  })

  it('counts gifs with no folder assignment as unorganized, even after being removed from a folder', async () => {
    const folder = await folderManager.createFolder({ name: 'Temp' })
    const inFolder = await gifOrganizer.addLocalGif({
      fileName: 'a.gif',
      fileData: ONE_PIXEL_GIF,
      folderId: folder.id
    })
    const neverAssigned = await gifOrganizer.addLocalGif({
      fileName: 'b.gif',
      fileData: ONE_PIXEL_GIF
    })

    expect(folderManager.getGifCount('unorganized')).toBe(1)

    await gifOrganizer.removeFromFolder(inFolder.id, folder.id)

    expect(folderManager.getGifCount('unorganized')).toBe(2)
    expect(
      gifOrganizer
        .getUnorganizedGifs()
        .map((g) => g.id)
        .sort()
    ).toEqual([inFolder.id, neverAssigned.id].sort())
  })
})
