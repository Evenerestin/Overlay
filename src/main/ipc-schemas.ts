import { z } from 'zod'
import { IpcChannel } from '../shared/ipc-contract'
import { MAX_STORED_DESCRIPTION_LENGTH } from '../shared/types'
import { MAX_ID_LENGTH, MAX_MEDIA_URL_LENGTH, MAX_TITLE_LENGTH } from './remote/constants'

const gifType = z.enum(['local', 'bookmark'])

const folderOptionsShape = {
  name: z.string().min(1).optional(),
  parentId: z.string().nullable().optional(),
  color: z.string().optional(),
  icon: z.string().optional(),
  position: z.number().optional()
}

/** Only http(s) URLs: bookmarks are fetched by the main process (see ai/netGuard.ts). */
const httpUrl = z.string().refine((value) => {
  try {
    const { protocol } = new URL(value)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}, 'Must be an http(s) URL')

/** Other fields pass through to the services; a typed description is capped. */
const gifUpdates = z.looseObject({
  aiDescription: z.string().max(MAX_STORED_DESCRIPTION_LENGTH).nullable().optional()
})

const gifProvider = z.enum(['klipy', 'giphy'])
const remoteCursor = z.string().max(200).nullable()
const mediaUrl = z.string().max(MAX_MEDIA_URL_LENGTH)
const dimension = z.number().finite().nonnegative()

/** Shape only: where `url` may point is checked in remote/validateRemoteSend.ts. */
const remoteGif = z.object({
  provider: gifProvider,
  id: z.string().max(MAX_ID_LENGTH),
  title: z.string().max(MAX_TITLE_LENGTH),
  previewUrl: mediaUrl,
  previewWidth: dimension,
  previewHeight: dimension,
  url: mediaUrl
})

export const ipcSchemas = {
  'get-folder-tree': z.tuple([]),
  'create-folder': z.tuple([z.object({ ...folderOptionsShape, name: z.string().min(1) })]),
  'update-folder': z.tuple([z.string(), z.object(folderOptionsShape)]),
  'delete-folder': z.tuple([z.string(), z.boolean().optional()]),
  'empty-folder': z.tuple([z.string()]),
  'move-folder': z.tuple([z.string(), z.string().nullable(), z.string().nullable().optional()]),
  'get-folder-path': z.tuple([z.string()]),
  'rename-folder': z.tuple([z.string(), z.string().min(1)]),

  'add-local-gif': z.tuple([
    z.object({
      fileName: z.string().min(1),
      fileData: z.array(z.number()),
      folderId: z.string().nullable().optional()
    })
  ]),
  'add-bookmark': z.tuple([
    z.object({
      url: httpUrl,
      title: z.string().optional(),
      folderId: z.string().nullable().optional(),
      tags: z.array(z.string()).optional(),
      thumbnailUrl: httpUrl.nullable().optional(),
      source: z.string()
    })
  ]),
  'update-local-gif': z.tuple([z.string(), gifUpdates]),
  'update-bookmark': z.tuple([z.string(), gifUpdates]),
  'delete-gif': z.tuple([z.string(), gifType]),
  'toggle-favorite': z.tuple([z.string(), gifType]),
  'assign-to-folder': z.tuple([z.string(), z.string(), gifType]),
  'remove-from-folder': z.tuple([z.string(), z.string()]),
  'get-gifs-in-folder': z.tuple([z.string(), z.boolean().optional()]),
  'get-gif-details': z.tuple([z.string()]),

  'search-gifs': z.tuple([
    z.object({
      query: z.string(),
      folders: z.array(z.string()).optional(),
      includeTags: z.array(z.string()).optional(),
      excludeTags: z.array(z.string()).optional(),
      type: z.union([gifType, z.literal('all')]).optional(),
      minUsage: z.number().optional(),
      isFavorite: z.boolean().optional(),
      addedAfter: z.coerce.date().optional(),
      noFolder: z.boolean().optional(),
      sortBy: z.enum(['relevance', 'recent', 'usage', 'name', 'size']).optional(),
      sortOrder: z.enum(['asc', 'desc']).optional()
    })
  ]),
  'search-in-folder': z.tuple([z.string(), z.string()]),
  'get-suggested-tags': z.tuple([z.string()]),
  'list-tags': z.tuple([]),
  'rename-tag': z.tuple([z.string().min(1), z.string().min(1)]),
  'delete-tag': z.tuple([z.string().min(1)]),

  'send-gif': z.tuple([z.string()]),
  'get-database-stats': z.tuple([]),
  'get-settings': z.tuple([]),
  'update-settings': z.tuple([
    z.object({
      theme: z.enum(['light', 'dark', 'auto']).optional(),
      hotkey: z.string().min(1).optional(),
      downloadDir: z.string().nullable().optional(),
      autoPasteEnabled: z.boolean().optional(),
      semanticSearchEnabled: z.boolean().optional(),
      aiTaggingEnabled: z.boolean().optional(),
      localAiEnabled: z.boolean().optional(),
      gifProvider: gifProvider.optional()
    })
  ]),
  'choose-directory': z.tuple([]),
  'open-in-explorer': z.tuple([z.string()]),
  'delete-all-gifs': z.tuple([]),
  'get-main-window-maximized': z.tuple([]),
  'ai:index-status': z.tuple([]),
  'ai:reindex': z.tuple([]),
  'ai:find-duplicates': z.tuple([]),
  'ai:suggest-folders': z.tuple([z.object({ id: z.string(), type: gifType })]),
  'ai:cluster-unsorted': z.tuple([]),
  'ai:set-api-key': z.tuple([z.string().max(500).nullable()]),
  'ai:has-api-key': z.tuple([]),
  'ai:suggest-tags': z.tuple([z.object({ id: z.string(), type: gifType })]),
  'ai:apply-tags': z.tuple([
    z.object({ id: z.string(), type: gifType }),
    z.object({
      tags: z.array(z.string().max(100)).max(50),
      description: z.string().max(MAX_STORED_DESCRIPTION_LENGTH)
    })
  ]),
  'ai:ollama-status': z.tuple([]),
  'ai:describe-status': z.tuple([]),
  'ai:suggest-tags-local': z.tuple([z.object({ id: z.string(), type: gifType })]),
  'remote:search': z.tuple([z.string().max(200), remoteCursor]),
  'remote:trending': z.tuple([remoteCursor]),
  'remote:send': z.tuple([remoteGif]),
  'remote:set-key': z.tuple([gifProvider, z.string().max(500).nullable()]),
  'remote:has-key': z.tuple([gifProvider])
} satisfies Record<IpcChannel, z.ZodTuple>
