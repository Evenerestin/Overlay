import Anthropic from '@anthropic-ai/sdk'
import { BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import { IpcChannel, IpcChannels, IpcResult } from '../shared/ipc-contract'
import { BookmarkedGif, FolderTreeNode, GifKey, LocalGif, SYSTEM_FOLDERS } from '../shared/types'
import { AutoTagger } from './ai/AutoTagger'
import { AutoTagQueue } from './ai/AutoTagQueue'
import { getApiKey, getSecret, hasApiKey, hasSecret, setApiKey, setSecret } from './ai/apiKeyStore'
import { MODEL_ID, OLLAMA_EMBED_MODEL } from './ai/constants'
import { DescriptionIndexer } from './ai/DescriptionIndexer'
import { DescriptionStore } from './ai/DescriptionStore'
import { disposeEmbedder, getEmbedder } from './ai/Embedder'
import { EmbeddingIndexer } from './ai/EmbeddingIndexer'
import { EmbeddingStore } from './ai/EmbeddingStore'
import { LocalDescriber } from './ai/LocalDescriber'
import { OllamaClient } from './ai/OllamaClient'
import { ollamaQueryEmbedder } from './ai/queryEmbedder'
import { clusterVectors, findDuplicates, suggestFolders } from './ai/vectorInsights'
import { getDatabaseManager, initializeDatabase } from './database/Database'
import { updateAccelerator } from './globalShortcutManager'
import { ipcSchemas } from './ipc-schemas'
import log from './logger'
import { copyFileToClipboard, pasteToLastFocusedWindow } from './pasteAutomation'
import type { GifProvider } from './remote/GifProvider'
import { GiphyProvider } from './remote/GiphyProvider'
import { KlipyProvider } from './remote/KlipyProvider'
import { validateRemoteSend } from './remote/validateRemoteSend'
import { EnhancedSearch } from './services/EnhancedSearch'
import { FolderManager } from './services/FolderManager'
import { GifOrganizer } from './services/GifOrganizer'
import { SettingsManager } from './services/SettingsManager'

let folderManager: FolderManager
let gifOrganizer: GifOrganizer
let embeddingIndexer: EmbeddingIndexer
let embeddingStore: EmbeddingStore
let descriptionIndexer: DescriptionIndexer
let ollama: OllamaClient
let localDescriber: LocalDescriber
let enhancedSearch: EnhancedSearch
let settingsManager: SettingsManager
/** Builds a tagger with a fresh client so a changed API key takes effect immediately. */
function getAutoTagger(): AutoTagger {
  const apiKey = getApiKey()
  if (!apiKey) throw new Error('Brak klucza API Anthropic — dodaj go w Ustawieniach → AI.')
  return new AutoTagger({ client: new Anthropic({ apiKey }).messages, organizer: gifOrganizer })
}

function findGif(key: GifKey): LocalGif | BookmarkedGif {
  const gif =
    key.type === 'local' ? gifOrganizer.getLocalGif(key.id) : gifOrganizer.getBookmark(key.id)
  if (!gif) throw new Error('GIF nie istnieje.')
  return gif
}

/** Built per call so a changed provider or key takes effect immediately. */
function getGifProvider(): GifProvider {
  const id = settingsManager.getAll().gifProvider
  const options = { apiKey: getSecret(id) ?? '' }
  return id === 'giphy' ? new GiphyProvider(options) : new KlipyProvider(options)
}

/**
 * The send path shared by local, bookmarked and remote GIFs: put the GIF on the
 * clipboard, then paste it if auto-paste is on. `afterCopy` runs only when the
 * copy succeeded, before the paste.
 */
async function copyAndAutoPaste(
  channel: 'send-gif' | 'remote:send',
  copy: () => void | Promise<void>,
  afterCopy?: () => Promise<void>
): Promise<IpcChannels['remote:send']['result']> {
  try {
    await copy()
  } catch (error) {
    return {
      success: false,
      method: 'clipboard',
      error: error instanceof Error ? error.message : String(error)
    }
  }

  await afterCopy?.()

  if (settingsManager.getAll().autoPasteEnabled) {
    // Awaited (not fire-and-forget) so it completes — and hides the overlay
    // itself — before the handler returns and the renderer calls
    // overlay.close(). Auto-paste needs the overlay to remain the foreground
    // window while it restores focus to the target (see pasteToLastFocusedWindow);
    // letting the renderer hide it first would break that. Failures are
    // swallowed: the GIF is already on the clipboard for a manual paste.
    try {
      const result = await pasteToLastFocusedWindow()
      if (!result.ok) {
        log.warn(`[${channel}] Auto-paste did not run:`, result.error)
      }
    } catch (error) {
      log.error(`[${channel}] Auto-paste failed:`, error)
    }
  }

  return { success: true, method: 'clipboard' }
}

// Sequential auto-tag queue, separate from the embedding indexer so an API
// failure (or slowness) never affects indexing or the add itself. Consent is
// re-checked per job, and the queue is cancelled when tagging is turned off
// or the key is removed.
const autoTagQueue = new AutoTagQueue({
  isAllowed: () => settingsManager.getAll().aiTaggingEnabled && hasApiKey(),
  run: async (key, signal) => {
    const gif = findGif(key)
    const tagger = getAutoTagger()
    const suggestion = await tagger.suggest(gif, { signal })
    if (signal.aborted) return
    await tagger.apply(findGif(key), suggestion)
  },
  onError: (key, error) => log.warn('Auto-tagging failed for', key, error)
})

/**
 * Stops AI background work before the database closes on quit. Safe when the
 * services were never initialized; disposes the embedder only if it exists.
 */
export function shutdownServices(): void {
  embeddingIndexer?.stop()
  descriptionIndexer?.stop()
  autoTagQueue.cancelAll()
  disposeEmbedder()
}

let mainWindowGetter: () => BrowserWindow | null = () => null

/** Lets index.ts (which owns the actual BrowserWindow instance) supply it here without a circular import — same pattern as setOverlayWindowGetter in pasteAutomation.ts. */
/** Loads the search model before the user types; a no-op when semantic search is off. */
export function warmUpSearch(): void {
  enhancedSearch?.warmUp()
}

export function setMainWindowGetter(getter: () => BrowserWindow | null): void {
  mainWindowGetter = getter
}

export async function initializeServices() {
  await initializeDatabase()

  folderManager = new FolderManager()
  gifOrganizer = new GifOrganizer()
  settingsManager = new SettingsManager()
  const semanticEnabled = () => settingsManager.getAll().semanticSearchEnabled
  embeddingStore = new EmbeddingStore()
  const localAiEnabled = () => settingsManager.getAll().localAiEnabled
  ollama = new OllamaClient()
  localDescriber = new LocalDescriber({ ollama })
  const descriptionStore = new DescriptionStore()
  enhancedSearch = new EnhancedSearch(gifOrganizer, {
    store: embeddingStore,
    embedder: getEmbedder(),
    enabled: semanticEnabled,
    description: {
      embedQuery: ollamaQueryEmbedder(ollama),
      getVectors: () => descriptionStore.getAllVectors(OLLAMA_EMBED_MODEL),
      enabled: localAiEnabled
    }
  })

  embeddingIndexer = new EmbeddingIndexer({
    embedder: getEmbedder(),
    store: embeddingStore,
    organizer: gifOrganizer,
    enabled: semanticEnabled
  })
  embeddingIndexer.onProgress((p) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('ai:index-progress', p)
    }
  })
  descriptionIndexer = new DescriptionIndexer({
    describer: localDescriber,
    ollama,
    store: descriptionStore,
    organizer: gifOrganizer,
    enabled: localAiEnabled
  })
  descriptionIndexer.onProgress((p) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send('ai:describe-progress', p)
    }
  })

  gifOrganizer.setChangeListener((e) => {
    if (e.kind === 'added') {
      embeddingIndexer.enqueue(e.key)
      descriptionIndexer.enqueue(e.key)
      autoTagQueue.enqueue(e.key)
    } else if (e.kind === 'updated') {
      descriptionIndexer.enqueue(e.key)
    } else {
      embeddingIndexer.remove(e.key)
      descriptionIndexer.remove(e.key) // also deletes the stored vector
    }
  })

  await gifOrganizer.backfillMissingDimensions()

  if (semanticEnabled()) embeddingIndexer.backfill()
  if (localAiEnabled()) descriptionIndexer.backfill()
  enhancedSearch.warmUp()

  log.info('Services initialized')
}

export function getSettingsManager(): SettingsManager {
  return settingsManager
}

/**
 * Registers a validated, error-safe ipcMain.handle for one channel. Args are
 * parsed against the channel's zod schema before `fn` runs, and any thrown
 * error is converted to a discriminated IpcResult instead of rejecting the
 * IPC promise with a raw stack trace visible to the renderer.
 */
function handle<C extends IpcChannel>(
  channel: C,
  fn: (
    ...args: IpcChannels[C]['args']
  ) => Promise<IpcChannels[C]['result']> | IpcChannels[C]['result']
): void {
  ipcMain.handle(
    channel,
    async (_event, ...rawArgs): Promise<IpcResult<IpcChannels[C]['result']>> => {
      try {
        const args = ipcSchemas[channel].parse(rawArgs) as IpcChannels[C]['args']
        const data = await fn(...args)
        return { ok: true, data }
      } catch (error) {
        log.error(`[ipc:${channel}]`, error)
        return { ok: false, error: error instanceof Error ? error.message : String(error) }
      }
    }
  )
}

export function registerIpcHandlers() {
  // ======================================================================== Folder
  handle('get-folder-tree', async () => {
    return folderManager.getFolderTree()
  })

  handle('create-folder', async (options) => {
    return await folderManager.createFolder(options)
  })

  handle('update-folder', async (id, updates) => {
    return await folderManager.updateFolder(id, updates)
  })

  handle('delete-folder', async (id, deleteGifs = false) => {
    return await folderManager.deleteFolder(id, deleteGifs)
  })

  handle('empty-folder', async (id) => {
    return await folderManager.emptyFolder(id)
  })

  handle('move-folder', async (id, newParentId, beforeFolderId) => {
    return await folderManager.moveFolder(id, newParentId, beforeFolderId)
  })

  handle('get-folder-path', async (folderId) => {
    return await folderManager.getFolderPath(folderId)
  })

  handle('rename-folder', async (id, newName) => {
    return await folderManager.updateFolder(id, { name: newName })
  })

  // ======================================================================== GIFs

  handle('add-local-gif', async (options) => {
    const { fileName, fileData, folderId } = options

    return await gifOrganizer.addLocalGif({
      fileName,
      fileData: Buffer.from(fileData),
      folderId: folderId ?? undefined
    })
  })

  handle('add-bookmark', async (options) => {
    return await gifOrganizer.addBookmark(options)
  })

  handle('update-local-gif', async (id, updates) => {
    return await gifOrganizer.updateLocalGif(id, updates as Partial<LocalGif>)
  })

  handle('update-bookmark', async (id, updates) => {
    return await gifOrganizer.updateBookmark(id, updates as Partial<BookmarkedGif>)
  })

  handle('delete-gif', async (id, type) => {
    if (type === 'local') {
      return await gifOrganizer.deleteLocalGif(id)
    } else {
      return await gifOrganizer.deleteBookmark(id)
    }
  })

  handle('toggle-favorite', async (id, type) => {
    const gif = type === 'local' ? gifOrganizer.getLocalGif(id) : gifOrganizer.getBookmark(id)

    if (!gif) return

    const update = { isFavorite: !gif.isFavorite }

    if (type === 'local') {
      await gifOrganizer.updateLocalGif(id, update)
    } else {
      await gifOrganizer.updateBookmark(id, update)
    }
  })

  handle('assign-to-folder', async (gifId, folderId, gifType) => {
    return await gifOrganizer.assignToFolder(gifId, folderId, gifType)
  })

  handle('remove-from-folder', async (gifId, folderId) => {
    return await gifOrganizer.removeFromFolder(gifId, folderId)
  })

  handle('get-gifs-in-folder', async (folderId, recursive = false) => {
    return gifOrganizer.getGifsInFolder(folderId, recursive)
  })

  handle('get-gif-details', async (gifId) => {
    let gif: LocalGif | BookmarkedGif | null = gifOrganizer.getLocalGif(gifId)
    let type: 'local' | 'bookmark' = 'local'

    if (!gif) {
      gif = gifOrganizer.getBookmark(gifId)
      type = 'bookmark'
    }

    if (!gif) return null

    const folderIds = gifOrganizer.getGifFolders(gifId, type)
    const folders = folderIds.map((id) => folderManager.getFolder(id)).filter((f) => f !== null)

    return { gif, folders }
  })

  // ======================================================================== Search

  handle('search-gifs', async (options) => {
    return await enhancedSearch.search(options)
  })

  handle('search-in-folder', async (folderId, query) => {
    const items = await enhancedSearch.searchInFolder(folderId, query)
    return { items, totalCount: items.length }
  })

  handle('get-suggested-tags', async (input) => {
    return enhancedSearch.getSuggestedTags(input)
  })

  handle('list-tags', async () => {
    return enhancedSearch.getAllTagsWithCounts()
  })

  handle('rename-tag', async (oldTag, newTag) => {
    return await gifOrganizer.renameTagGlobally(oldTag, newTag)
  })

  handle('delete-tag', async (tag) => {
    return await gifOrganizer.deleteTagGlobally(tag)
  })

  // ======================================================================== Utility

  handle('send-gif', async (gifId) => {
    let gif: LocalGif | BookmarkedGif | null = gifOrganizer.getLocalGif(gifId)
    let type: 'local' | 'bookmark' = 'local'

    if (!gif) {
      gif = gifOrganizer.getBookmark(gifId)
      type = 'bookmark'
    }

    if (!gif) {
      return { success: false, method: 'clipboard' as const, error: 'GIF not found' }
    }

    return copyAndAutoPaste(
      'send-gif',
      async () => {
        if (type === 'local') {
          // nativeImage only reliably decodes PNG/JPEG (GIF support is not
          // guaranteed), and even when it does decode, clipboard.writeImage()
          // copies a static bitmap — animation would be lost either way. On
          // Windows, put the actual file on the clipboard instead (the same
          // as copying it in Explorer), so pasting attaches the real animated
          // GIF.
          if (process.platform === 'win32') {
            const result = await copyFileToClipboard((gif as LocalGif).filePath)
            if (!result.ok) {
              throw new Error(result.error || 'Failed to copy GIF file to clipboard')
            }
          } else {
            const image = nativeImage.createFromPath((gif as LocalGif).filePath)
            if (image.isEmpty()) {
              throw new Error('Failed to load image data for clipboard')
            }
            clipboard.writeImage(image)
          }
        } else {
          clipboard.writeText((gif as BookmarkedGif).url)
        }
      },
      () => gifOrganizer.incrementUsage(gifId, type)
    )
  })

  // ======================================================================== Misc

  handle('get-database-stats', async () => {
    return getDatabaseManager().getStats()
  })

  handle('get-settings', async () => {
    return settingsManager.getAll()
  })

  handle('update-settings', async (updates) => {
    if (updates.hotkey !== undefined) {
      const ok = updateAccelerator(updates.hotkey)
      if (!ok) {
        throw new Error(
          'Failed to register hotkey — it may already be in use by another application'
        )
      }
    }

    const wasSemanticEnabled = settingsManager.getAll().semanticSearchEnabled
    const wasTaggingEnabled = settingsManager.getAll().aiTaggingEnabled
    const wasLocalAiEnabled = settingsManager.getAll().localAiEnabled
    for (const [key, value] of Object.entries(updates)) {
      settingsManager.set(key as keyof typeof updates, value as never)
    }
    const isSemanticEnabled = settingsManager.getAll().semanticSearchEnabled
    if (!wasSemanticEnabled && isSemanticEnabled) {
      embeddingIndexer.backfill()
      enhancedSearch.warmUp()
    }
    if (wasSemanticEnabled && !isSemanticEnabled) embeddingIndexer.stop()
    if (wasTaggingEnabled && !settingsManager.getAll().aiTaggingEnabled) autoTagQueue.cancelAll()
    const isLocalAiEnabled = settingsManager.getAll().localAiEnabled
    if (!wasLocalAiEnabled && isLocalAiEnabled) {
      descriptionIndexer.backfill()
      enhancedSearch.warmUp()
    }
    if (wasLocalAiEnabled && !isLocalAiEnabled) descriptionIndexer.stop()

    return settingsManager.getAll()
  })

  handle('ai:set-api-key', async (key) => {
    setApiKey(key)
    if (!hasApiKey()) autoTagQueue.cancelAll()
  })

  handle('ai:has-api-key', async () => hasApiKey())

  handle('ai:suggest-tags', async (key) => {
    // Enforced here, not only in the renderer: images leave the machine only after opt-in.
    if (!settingsManager.getAll().aiTaggingEnabled) {
      throw new Error('Auto-tagowanie Claude jest wyłączone — włącz je w Ustawieniach → AI.')
    }
    return getAutoTagger().suggest(findGif(key))
  })

  handle('ai:apply-tags', async (key, suggestion) => {
    // Re-read the gif so we merge into its current tags, not a stale renderer copy.
    await new AutoTagger({ organizer: gifOrganizer }).apply(findGif(key), suggestion)
  })

  handle('ai:ollama-status', async () => {
    const status = await ollama.status()
    // Models may have been pulled since the last backfill. Skipped while a batch is running,
    // so repeated checks don't queue anything twice.
    const ready = status.running && status.visionModel && status.embedModel
    if (ready && !descriptionIndexer.getProgress().running) descriptionIndexer.backfill()
    return status
  })

  handle('ai:describe-status', async () => descriptionIndexer.getProgress())

  handle('ai:suggest-tags-local', async (key) => {
    if (!settingsManager.getAll().localAiEnabled) throw new Error('Lokalne AI jest wyłączone.')
    return localDescriber.suggest(findGif(key))
  })

  handle('ai:index-status', async () => {
    return embeddingIndexer.getProgress()
  })

  handle('ai:reindex', async () => {
    if (!settingsManager.getAll().semanticSearchEnabled) {
      throw new Error('Wyszukiwanie semantyczne jest wyłączone.')
    }
    embeddingIndexer.backfill()
  })

  handle('ai:find-duplicates', async () => {
    if (!settingsManager.getAll().semanticSearchEnabled) return []
    return findDuplicates(embeddingStore.getAllVectors(MODEL_ID))
  })

  handle('ai:suggest-folders', async (key) => {
    if (!settingsManager.getAll().semanticSearchEnabled) return []
    const target = embeddingStore.getVector(key, MODEL_ID)
    if (!target) return []

    const vectors = new Map<string, Float32Array>()
    for (const v of embeddingStore.getAllVectors(MODEL_ID)) {
      vectors.set(`${v.key.type}:${v.key.id}`, v.vector)
    }
    const alreadyIn = new Set(gifOrganizer.getGifFolders(key.id, key.type))
    const systemIds = new Set<string>(Object.values(SYSTEM_FOLDERS).map((f) => f.id))

    const folderIds: string[] = []
    const walk = (nodes: FolderTreeNode[]) => {
      for (const node of nodes) {
        const id = node.folder.id
        if (!systemIds.has(id) && !alreadyIn.has(id)) folderIds.push(id)
        walk(node.children)
      }
    }
    walk(folderManager.getFolderTree())

    const folders = folderIds.map((folderId) => ({
      folderId,
      members: gifOrganizer
        .getGifsInFolder(folderId)
        .filter((g) => !(g.id === key.id && g.type === key.type))
        .map((g) => vectors.get(`${g.type}:${g.id}`))
        .filter((v): v is Float32Array => v !== undefined)
    }))
    return suggestFolders(target, folders)
  })

  handle('ai:cluster-unsorted', async () => {
    if (!settingsManager.getAll().semanticSearchEnabled) return []
    const vectors = new Map<string, Float32Array>()
    for (const v of embeddingStore.getAllVectors(MODEL_ID)) {
      vectors.set(`${v.key.type}:${v.key.id}`, v.vector)
    }
    // getUnorganizedGifs is newest-first; clustering seeds from the oldest.
    const unsorted = gifOrganizer.getUnorganizedGifs().reverse()
    const vs: { key: GifKey; vector: Float32Array }[] = []
    for (const g of unsorted) {
      const vector = vectors.get(`${g.type}:${g.id}`)
      if (vector) vs.push({ key: { id: g.id, type: g.type }, vector })
    }
    return clusterVectors(vs)
  })

  handle('choose-directory', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] })
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths[0]
  })

  handle('open-in-explorer', async (filePath) => {
    shell.showItemInFolder(filePath)
  })

  handle('delete-all-gifs', async () => {
    await gifOrganizer.deleteAllGifs()
  })

  handle('get-main-window-maximized', async () => {
    return mainWindowGetter()?.isMaximized() ?? false
  })

  // ======================================================================== Remote providers
  // Results are returned as they come: nothing is cached or stored.

  handle('remote:search', async (query, cursor) => getGifProvider().search(query, cursor))

  handle('remote:trending', async (cursor) => getGifProvider().trending(cursor))

  handle('remote:send', async (gif) => {
    const error = validateRemoteSend(gif, settingsManager.getAll().gifProvider)
    if (error) return { success: false, method: 'clipboard' as const, error }
    return copyAndAutoPaste('remote:send', () => clipboard.writeText(gif.url))
  })

  handle('remote:set-key', async (provider, key) => setSecret(provider, key))

  handle('remote:has-key', async (provider) => hasSecret(provider))

  log.info('IPC handlers registered')
}
