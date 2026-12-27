import { electronAPI } from '@electron-toolkit/preload'
import { contextBridge, ipcRenderer } from 'electron'
// Exposes window.__electronLog via contextBridge so the renderer's
// electron-log/renderer import can forward logs to the main process's log
// file (see src/main/logger.ts).
import 'electron-log/preload'
import type { IpcChannel, IpcChannels, IpcResult } from '../shared/ipc-contract'
import type { IndexProgress } from '../shared/types'

async function call<C extends IpcChannel>(
  channel: C,
  ...args: IpcChannels[C]['args']
): Promise<IpcChannels[C]['result']> {
  const result: IpcResult<IpcChannels[C]['result']> = await ipcRenderer.invoke(channel, ...args)
  if (!result.ok) {
    throw new Error(result.error)
  }
  return result.data
}

const api = {
  folders: {
    getTree: () => call('get-folder-tree'),
    create: (options: IpcChannels['create-folder']['args'][0]) => call('create-folder', options),
    update: (id: string, updates: IpcChannels['update-folder']['args'][1]) =>
      call('update-folder', id, updates),
    delete: (id: string, deleteGifs?: boolean) => call('delete-folder', id, deleteGifs),
    empty: (id: string) => call('empty-folder', id),
    move: (id: string, newParentId: string | null, beforeFolderId?: string | null) =>
      call('move-folder', id, newParentId, beforeFolderId),
    getPath: (folderId: string) => call('get-folder-path', folderId),
    rename: (id: string, newName: string) => call('rename-folder', id, newName)
  },
  gifs: {
    addLocal: (payload: IpcChannels['add-local-gif']['args'][0]) => call('add-local-gif', payload),
    addBookmark: (payload: IpcChannels['add-bookmark']['args'][0]) => call('add-bookmark', payload),
    updateLocal: (id: string, updates: IpcChannels['update-local-gif']['args'][1]) =>
      call('update-local-gif', id, updates),
    updateBookmark: (id: string, updates: IpcChannels['update-bookmark']['args'][1]) =>
      call('update-bookmark', id, updates),
    delete: (id: string, type: IpcChannels['delete-gif']['args'][1]) =>
      call('delete-gif', id, type),
    toggleFavorite: (id: string, type: IpcChannels['toggle-favorite']['args'][1]) =>
      call('toggle-favorite', id, type),
    assignToFolder: (
      gifId: string,
      folderId: string,
      gifType: IpcChannels['assign-to-folder']['args'][2]
    ) => call('assign-to-folder', gifId, folderId, gifType),
    removeFromFolder: (gifId: string, folderId: string) =>
      call('remove-from-folder', gifId, folderId),
    getInFolder: (folderId: string, recursive?: boolean) =>
      call('get-gifs-in-folder', folderId, recursive),
    getDetails: (gifId: string) => call('get-gif-details', gifId),
    send: (gifId: string) => call('send-gif', gifId),
    deleteAll: () => call('delete-all-gifs')
  },
  search: {
    search: (options: IpcChannels['search-gifs']['args'][0]) => call('search-gifs', options),
    searchInFolder: (folderId: string, query: string) => call('search-in-folder', folderId, query),
    getSuggestedTags: (input: string) => call('get-suggested-tags', input)
  },
  tags: {
    list: () => call('list-tags'),
    rename: (oldTag: string, newTag: string) => call('rename-tag', oldTag, newTag),
    delete: (tag: string) => call('delete-tag', tag)
  },
  system: {
    getDatabaseStats: () => call('get-database-stats'),
    getSettings: () => call('get-settings'),
    updateSettings: (updates: IpcChannels['update-settings']['args'][0]) =>
      call('update-settings', updates),
    chooseDirectory: () => call('choose-directory'),
    openInExplorer: (filePath: string) => call('open-in-explorer', filePath)
  },
  ai: {
    getIndexStatus: () => call('ai:index-status'),
    reindex: () => call('ai:reindex'),
    findDuplicates: () => call('ai:find-duplicates'),
    suggestFolders: (key: IpcChannels['ai:suggest-folders']['args'][0]) =>
      call('ai:suggest-folders', key),
    clusterUnsorted: () => call('ai:cluster-unsorted'),
    setApiKey: (key: string | null) => call('ai:set-api-key', key),
    hasApiKey: () => call('ai:has-api-key'),
    suggestTags: (key: IpcChannels['ai:suggest-tags']['args'][0]) => call('ai:suggest-tags', key),
    applyTags: (
      key: IpcChannels['ai:apply-tags']['args'][0],
      suggestion: IpcChannels['ai:apply-tags']['args'][1]
    ) => call('ai:apply-tags', key, suggestion),
    onIndexProgress: (callback: (progress: IndexProgress) => void) => {
      const listener = (_event: unknown, progress: IndexProgress) => callback(progress)
      ipcRenderer.on('ai:index-progress', listener)
      return (): void => {
        ipcRenderer.removeListener('ai:index-progress', listener)
      }
    },
    getOllamaStatus: () => call('ai:ollama-status'),
    getDescribeStatus: () => call('ai:describe-status'),
    suggestTagsLocal: (key: IpcChannels['ai:suggest-tags-local']['args'][0]) =>
      call('ai:suggest-tags-local', key),
    onDescribeProgress: (callback: (progress: IndexProgress) => void) => {
      const listener = (_event: unknown, progress: IndexProgress) => callback(progress)
      ipcRenderer.on('ai:describe-progress', listener)
      return (): void => {
        ipcRenderer.removeListener('ai:describe-progress', listener)
      }
    }
  },
  remote: {
    search: (query: string, cursor: string | null) => call('remote:search', query, cursor),
    trending: (cursor: string | null) => call('remote:trending', cursor),
    send: (gif: IpcChannels['remote:send']['args'][0]) => call('remote:send', gif),
    setKey: (provider: IpcChannels['remote:set-key']['args'][0], key: string | null) =>
      call('remote:set-key', provider, key),
    hasKey: (provider: IpcChannels['remote:has-key']['args'][0]) => call('remote:has-key', provider)
  },
  overlay: {
    toggle: () => ipcRenderer.send('toggle-overlay'),
    close: () => ipcRenderer.send('close-overlay'),
    suppressAutoHide: (value: boolean) => ipcRenderer.send('overlay-suppress-autohide', value),
    onVisibilityChange: (callback: (visible: boolean) => void) => {
      const listener = (_event: unknown, visible: boolean) => callback(visible)
      ipcRenderer.on('overlay-visibility', listener)
      return (): void => {
        ipcRenderer.removeListener('overlay-visibility', listener)
      }
    }
  },
  windowControls: {
    minimize: () => ipcRenderer.send('main-window-minimize'),
    toggleMaximize: () => ipcRenderer.send('main-window-toggle-maximize'),
    close: () => ipcRenderer.send('main-window-close'),
    isMaximized: () => call('get-main-window-maximized'),
    onMaximizedChange: (callback: (isMaximized: boolean) => void) => {
      const listener = (_event: unknown, isMaximized: boolean) => callback(isMaximized)
      ipcRenderer.on('main-window-maximized-changed', listener)
      return (): void => {
        ipcRenderer.removeListener('main-window-maximized-changed', listener)
      }
    }
  }
}

export type OverlayApi = typeof api

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
