/**
 * Shared TypeScript types for Discord GIF Manager
 */

// ============================================
// FOLDER TYPES
// ============================================

export interface Folder {
  id: string
  name: string
  parentId: string | null
  icon: string
  position: number
  createdAt: Date
  updatedAt: Date
  children?: Folder[]
}

export interface FolderTreeNode {
  folder: Folder
  children: FolderTreeNode[]
  isExpanded: boolean
  gifCount: number
  unreadCount?: number
}

export interface SmartFolderRules {
  tags?: string[]
  minUsage?: number
  maxFileSize?: number
  addedAfter?: Date
  isFavorite?: boolean
  source?: string[]
}

export interface SmartFolder extends Folder {
  rules: SmartFolderRules
}

export const SYSTEM_FOLDERS = {
  ALL: { id: 'all', name: 'All GIFs', icon: 'grid' },
  FAVORITES: { id: 'favorites', name: 'Favorites', icon: 'star' },
  RECENT: { id: 'recent', name: 'Recent', icon: 'clock' },
  UNORGANIZED: { id: 'unorganized', name: 'Unsorted', icon: 'inbox' }
} as const

// ============================================
// GIF TYPES
// ============================================

export type GifType = 'local' | 'bookmark'

export interface BaseGifItem {
  id: string
  title: string | null
  folderId: string | null
  tags: string[]
  dateAdded: Date
  dateModified?: Date
  timesUsed: number
  lastUsed: Date | null
  isFavorite: boolean
  notes: string | null
}

export interface LocalGif extends BaseGifItem {
  type: 'local'
  filePath: string
  thumbnailPath: string
  fileSize: number
  width: number
  height: number
  sourceUrl: string | null
}

export interface BookmarkedGif extends BaseGifItem {
  type: 'bookmark'
  url: string
  thumbnailUrl: string | null
  source: string
}

export type GifItem = LocalGif | BookmarkedGif

export interface GifFolderAssignment {
  id: string
  gifId: string
  folderId: string
  gifType: GifType
  assignedAt: Date
}

// ============================================
// SEARCH & FILTER TYPES
// ============================================

export interface SearchOptions {
  query: string
  folders?: string[]
  includeTags?: string[]
  excludeTags?: string[]
  type?: GifType | 'all'
  minUsage?: number
  isFavorite?: boolean
  addedAfter?: Date
  sortBy?: 'relevance' | 'recent' | 'usage' | 'name' | 'size'
  sortOrder?: 'asc' | 'desc'
}

export interface SearchResult {
  items: GifItem[]
  totalCount: number
  facets?: {
    tags: { tag: string; count: number }[]
    folders: { folderId: string; count: number }[]
  }
}

// ============================================
// FOLDER OPERATIONS
// ============================================

export interface CreateFolderOptions {
  name: string
  parentId?: string | null
  color?: string
  icon?: string
  position?: number
}

export interface UpdateFolderOptions {
  name?: string
  parentId?: string | null
  color?: string
  icon?: string
  position?: number
}

export interface FolderStats {
  totalGifs: number
  totalSize: number
  mostUsedGif: GifItem | null
  recentlyAdded: GifItem[]
  popularTags: { tag: string; count: number }[]
  averageUseCount: number
}

// ============================================
// FOLDER TEMPLATES
// ============================================

export interface FolderTemplate {
  name: string
  color?: string
  icon?: string
  children?: FolderTemplate[]
}

export const FOLDER_TEMPLATES: Record<string, FolderTemplate> = {
  reactions: {
    name: 'Reactions',
    icon: 'smile',
    children: [
      { name: 'Happy', color: '#10B981', icon: 'smile' },
      { name: 'Sad', color: '#3B82F6', icon: 'frown' },
      { name: 'Angry', color: '#EF4444', icon: 'angry' },
      { name: 'Surprised', color: '#F59E0B', icon: 'zap' },
      { name: 'Confused', color: '#8B5CF6', icon: 'help-circle' },
      { name: 'Love', color: '#EC4899', icon: 'heart' }
    ]
  },
  gaming: {
    name: 'Gaming',
    icon: 'gamepad',
    children: [
      { name: 'Victory', color: '#10B981', icon: 'trophy' },
      { name: 'Defeat', color: '#EF4444', icon: 'x-circle' },
      { name: 'Rage Quit', color: '#DC2626', icon: 'flame' },
      { name: 'GG', color: '#8B5CF6', icon: 'sparkles' }
    ]
  },
  memes: {
    name: 'Memes',
    icon: 'image',
    children: [
      { name: 'Cats', color: '#F59E0B', icon: 'cat' },
      { name: 'Dogs', color: '#10B981', icon: 'dog' },
      { name: 'Movies', color: '#3B82F6', icon: 'film' },
      { name: 'Politics', color: '#6B7280', icon: 'landmark' }
    ]
  },
  work: {
    name: 'Work',
    icon: 'briefcase',
    children: [
      { name: 'Professional', color: '#3B82F6', icon: 'tie' },
      { name: 'Team Jokes', color: '#8B5CF6', icon: 'users' },
      { name: 'Celebrations', color: '#10B981', icon: 'party-popper' }
    ]
  }
}

// ============================================
// DISCORD INTEGRATION
// ============================================

export type SendMethod = 'auto' | 'clipboard' | 'webhook'

export interface DiscordConfig {
  preferredMethod: SendMethod
  webhookUrl?: string
  autoDetectWindow: boolean
}

export interface SendResult {
  success: boolean
  method: SendMethod
  error?: string
}

// ============================================
// UI STATE
// ============================================

export interface AppState {
  currentFolder: string | null
  selectedGifs: string[]
  searchQuery: string
  viewMode: 'grid' | 'list'
  sortBy: SearchOptions['sortBy']
  sortOrder: 'asc' | 'desc'
  expandedFolders: Set<string>
}

// ============================================
// ANALYTICS
// ============================================

export interface AnalyticsEvent {
  action: 'gif_sent' | 'gif_added' | 'folder_created' | 'search_performed'
  gifId?: string
  folderId?: string
  folderName?: string
  searchQuery?: string
  method?: SendMethod
  timestamp: Date
}

// ============================================
// EXPORT/IMPORT
// ============================================

export interface FolderExport {
  folder: Folder
  gifs: GifItem[]
  structure: FolderTreeNode[]
  exportedAt: Date
  version: string
}
