export const CREATE_TABLES_SQL = `
-- Folders for organization (supports nesting)
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  parent_id TEXT,
  color TEXT DEFAULT '#8B5CF6',
  icon TEXT DEFAULT 'folder',
  position INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (parent_id) REFERENCES folders(id) ON DELETE CASCADE
);

-- Local GIFs with folder support
CREATE TABLE IF NOT EXISTS local_gifs (
  id TEXT PRIMARY KEY,
  title TEXT,
  file_path TEXT NOT NULL,
  thumbnail_path TEXT NOT NULL,
  file_size INTEGER,
  width INTEGER,
  height INTEGER,
  folder_id TEXT,
  tags TEXT,
  source_url TEXT,
  date_added DATETIME DEFAULT CURRENT_TIMESTAMP,
  date_modified DATETIME DEFAULT CURRENT_TIMESTAMP,
  times_used INTEGER DEFAULT 0,
  last_used DATETIME,
  is_favorite BOOLEAN DEFAULT 0,
  notes TEXT,
  FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
);

-- Bookmarked GIFs with folder support
CREATE TABLE IF NOT EXISTS bookmarked_gifs (
  id TEXT PRIMARY KEY,
  title TEXT,
  url TEXT NOT NULL,
  thumbnail_url TEXT,
  source TEXT,
  folder_id TEXT,
  tags TEXT,
  date_added DATETIME DEFAULT CURRENT_TIMESTAMP,
  times_used INTEGER DEFAULT 0,
  last_used DATETIME,
  is_favorite BOOLEAN DEFAULT 0,
  notes TEXT,
  FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL
);

-- Many-to-many: GIFs can be in multiple folders (like Gmail labels)
CREATE TABLE IF NOT EXISTS gif_folder_assignments (
  id TEXT PRIMARY KEY,
  gif_id TEXT NOT NULL,
  folder_id TEXT NOT NULL,
  gif_type TEXT NOT NULL CHECK(gif_type IN ('local', 'bookmark')),
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(gif_id, folder_id, gif_type),
  FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE CASCADE
);

-- AI embeddings (one row per gif; model recorded so a model change forces re-embed)
CREATE TABLE IF NOT EXISTS gif_embeddings (
  gif_id TEXT NOT NULL,
  gif_type TEXT NOT NULL CHECK(gif_type IN ('local','bookmark')),
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vector BLOB,
  status TEXT NOT NULL CHECK(status IN ('ok','failed')),
  error TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (gif_id, gif_type)
);

-- Embeddings of gif text descriptions; text_hash detects edited descriptions
CREATE TABLE IF NOT EXISTS gif_text_embeddings (
  gif_id TEXT NOT NULL,
  gif_type TEXT NOT NULL CHECK(gif_type IN ('local','bookmark')),
  model TEXT NOT NULL,
  dim INTEGER NOT NULL,
  vector BLOB,
  text_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('ok','failed')),
  error TEXT,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (gif_id, gif_type)
);

-- Application settings
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Analytics/usage tracking
CREATE TABLE IF NOT EXISTS analytics (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  gif_id TEXT,
  folder_id TEXT,
  folder_name TEXT,
  search_query TEXT,
  method TEXT,
  timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
);
`

export const CREATE_INDEXES_SQL = `
-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_local_gifs_folder ON local_gifs(folder_id);
CREATE INDEX IF NOT EXISTS idx_bookmarked_gifs_folder ON bookmarked_gifs(folder_id);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(parent_id);
CREATE INDEX IF NOT EXISTS idx_gif_assignments_gif ON gif_folder_assignments(gif_id, gif_type);
CREATE INDEX IF NOT EXISTS idx_gif_assignments_folder ON gif_folder_assignments(folder_id);
CREATE INDEX IF NOT EXISTS idx_local_gifs_favorite ON local_gifs(is_favorite);
CREATE INDEX IF NOT EXISTS idx_bookmarked_gifs_favorite ON bookmarked_gifs(is_favorite);
CREATE INDEX IF NOT EXISTS idx_local_gifs_date_added ON local_gifs(date_added DESC);
CREATE INDEX IF NOT EXISTS idx_bookmarked_gifs_date_added ON bookmarked_gifs(date_added DESC);
CREATE INDEX IF NOT EXISTS idx_analytics_timestamp ON analytics(timestamp DESC);
`

export const INSERT_DEFAULT_DATA_SQL = `
-- Insert default system views. These are NOT smart folders — they're pure
-- computed filters (see EnhancedSearch.search()'s isFavorite/addedAfter/
-- noFolder options), so gifs are never actually assigned into them via
-- gif_folder_assignments. The folders rows below exist only so they have a
-- stable id/name/icon to render in the sidebar and can't be deleted.
INSERT OR IGNORE INTO folders (id, name, parent_id, color, icon, position) VALUES
  ('all', 'All GIFs', NULL, '#6B7280', 'grid', 0),
  ('favorites', 'Favorites', NULL, '#F59E0B', 'star', 1),
  ('recent', 'Recent', NULL, '#3B82F6', 'clock', 2),
  ('unorganized', 'Unsorted', NULL, '#8B5CF6', 'inbox', 3);

-- Insert default settings
INSERT OR IGNORE INTO settings (key, value) VALUES
  ('preferred_send_method', 'auto'),
  ('auto_detect_discord', 'true'),
  ('view_mode', 'grid'),
  ('sort_by', 'recent'),
  ('sort_order', 'desc'),
  ('theme', 'dark');
`

// One-time cleanup for databases created before (a) system views (favorites/
// recent/unorganized) stopped being materialized as smart folders, and (b)
// custom smart folders were removed entirely. Safe to run on every startup —
// a no-op once applied.
export const CLEANUP_LEGACY_DATA_SQL = `
DROP TABLE IF EXISTS smart_folders;
DELETE FROM gif_folder_assignments WHERE folder_id IN ('favorites', 'recent', 'unorganized');
`

// Additive column migrations, applied at startup only when the column is
// missing (checked via PRAGMA table_info), since SQLite has no
// "ADD COLUMN IF NOT EXISTS".
export interface ColumnMigration {
  table: string
  column: string
  /** Column definition after the name, e.g. "TEXT". */
  ddl: string
}

export const COLUMN_MIGRATIONS: ColumnMigration[] = [
  { table: 'local_gifs', column: 'ai_description', ddl: 'TEXT' },
  { table: 'bookmarked_gifs', column: 'ai_description', ddl: 'TEXT' }
]
