import {
  AppSettings,
  BookmarkedGif,
  CreateFolderOptions,
  DatabaseStats,
  Folder,
  FolderSuggestion,
  FolderTreeNode,
  GifItem,
  GifKey,
  GifProviderId,
  GifType,
  IndexProgress,
  LocalGif,
  OllamaStatus,
  RemoteGif,
  RemoteGifPage,
  SearchOptions,
  SearchResult,
  SendResult,
  TagSuggestion,
  UpdateFolderOptions
} from './types'

export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: string }

export interface AddLocalGifPayload {
  fileName: string
  fileData: number[]
  folderId?: string | null
}

export interface AddBookmarkPayload {
  url: string
  title?: string
  folderId?: string
  tags?: string[]
  thumbnailUrl?: string
  source?: string
}

export interface GifDetails {
  gif: GifItem
  folders: Folder[]
}

export interface TagInfo {
  tag: string
  count: number
}

/**
 * Single source of truth for every ipcMain.handle channel: argument tuple and
 * return type. Both the preload bridge and the main-process registration are
 * typed against this so they can't drift out of sync.
 */
export interface IpcChannels {
  'get-folder-tree': { args: []; result: FolderTreeNode[] }
  'create-folder': { args: [CreateFolderOptions]; result: Folder }
  'update-folder': { args: [string, UpdateFolderOptions]; result: void }
  'delete-folder': { args: [string, boolean?]; result: void }
  'empty-folder': { args: [string]; result: void }
  'move-folder': { args: [string, string | null, (string | null)?]; result: void }
  'get-folder-path': { args: [string]; result: string[] }
  'rename-folder': { args: [string, string]; result: void }

  'add-local-gif': { args: [AddLocalGifPayload]; result: LocalGif }
  'add-bookmark': { args: [AddBookmarkPayload]; result: BookmarkedGif }
  'update-local-gif': { args: [string, Partial<LocalGif>]; result: void }
  'update-bookmark': { args: [string, Partial<BookmarkedGif>]; result: void }
  'delete-gif': { args: [string, GifType]; result: void }
  'toggle-favorite': { args: [string, GifType]; result: void }
  'assign-to-folder': { args: [string, string, GifType]; result: void }
  'remove-from-folder': { args: [string, string]; result: void }
  'get-gifs-in-folder': { args: [string, boolean?]; result: GifItem[] }
  'get-gif-details': { args: [string]; result: GifDetails | null }

  'search-gifs': { args: [SearchOptions]; result: SearchResult }
  'search-in-folder': { args: [string, string]; result: SearchResult }
  'get-suggested-tags': { args: [string]; result: string[] }
  'list-tags': { args: []; result: TagInfo[] }
  'rename-tag': { args: [string, string]; result: { updatedCount: number } }
  'delete-tag': { args: [string]; result: { updatedCount: number } }

  'send-gif': { args: [string]; result: SendResult }
  'get-database-stats': { args: []; result: DatabaseStats }
  'get-settings': { args: []; result: AppSettings }
  'update-settings': { args: [Partial<AppSettings>]; result: AppSettings }
  'choose-directory': { args: []; result: string | null }
  'open-in-explorer': { args: [string]; result: void }
  'delete-all-gifs': { args: []; result: void }
  'get-main-window-maximized': { args: []; result: boolean }
  'ai:index-status': { args: []; result: IndexProgress }
  'ai:reindex': { args: []; result: void }
  'ai:find-duplicates': { args: []; result: GifKey[][] }
  'ai:suggest-folders': { args: [GifKey]; result: FolderSuggestion[] }
  'ai:cluster-unsorted': { args: []; result: GifKey[][] }
  'ai:set-api-key': { args: [string | null]; result: void }
  'ai:has-api-key': { args: []; result: boolean }
  'ai:suggest-tags': { args: [GifKey]; result: TagSuggestion }
  'ai:apply-tags': { args: [GifKey, TagSuggestion]; result: void }
  'ai:ollama-status': { args: []; result: OllamaStatus }
  'ai:describe-status': { args: []; result: IndexProgress }
  'ai:suggest-tags-local': { args: [GifKey]; result: TagSuggestion }
  'remote:search': { args: [string, string | null]; result: RemoteGifPage }
  'remote:trending': { args: [string | null]; result: RemoteGifPage }
  'remote:send': {
    args: [RemoteGif]
    result: { success: boolean; method: 'clipboard'; error?: string }
  }
  'remote:set-key': { args: [GifProviderId, string | null]; result: void }
  'remote:has-key': { args: [GifProviderId]; result: boolean }
}

export type IpcChannel = keyof IpcChannels
