import type { GifKey } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'
import { fromBlob, toBlob } from './vectorMath'

export type EmbeddingStatus = 'ok' | 'failed'

interface EmbeddingRow {
  gif_id: string
  gif_type: GifKey['type']
  vector: Uint8Array | null
}

export class EmbeddingStore {
  private get db() {
    return getDatabaseManager()
  }

  upsert(key: GifKey, model: string, vector: Float32Array): void {
    this.db.run(
      `INSERT OR REPLACE INTO gif_embeddings
         (gif_id, gif_type, model, dim, vector, status, error, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ok', NULL, CURRENT_TIMESTAMP)`,
      [key.id, key.type, model, vector.length, toBlob(vector) as unknown as string]
    )
  }

  markFailed(key: GifKey, model: string, error: string): void {
    this.db.run(
      `INSERT OR REPLACE INTO gif_embeddings
         (gif_id, gif_type, model, dim, vector, status, error, updated_at)
       VALUES (?, ?, ?, 0, NULL, 'failed', ?, CURRENT_TIMESTAMP)`,
      [key.id, key.type, model, error]
    )
  }

  deleteEmbedding(key: GifKey): void {
    this.db.run('DELETE FROM gif_embeddings WHERE gif_id = ? AND gif_type = ?', [key.id, key.type])
  }

  getVector(key: GifKey, model: string): Float32Array | null {
    const row = this.db.get<EmbeddingRow>(
      `SELECT gif_id, gif_type, vector FROM gif_embeddings
       WHERE gif_id = ? AND gif_type = ? AND model = ? AND status = 'ok'`,
      [key.id, key.type, model]
    )
    return row?.vector ? fromBlob(row.vector) : null
  }

  getAllVectors(model: string): { key: GifKey; vector: Float32Array }[] {
    const rows = this.db.all<EmbeddingRow>(
      `SELECT gif_id, gif_type, vector FROM gif_embeddings
       WHERE model = ? AND status = 'ok' AND vector IS NOT NULL`,
      [model]
    )
    return rows.map((r) => ({
      key: { id: r.gif_id, type: r.gif_type },
      vector: fromBlob(r.vector as Uint8Array)
    }))
  }

  /** Deletes rows whose gif is no longer in `validKeys`; returns how many were removed. */
  pruneOrphans(validKeys: GifKey[]): number {
    const valid = new Set(validKeys.map((k) => `${k.type}:${k.id}`))
    const rows = this.db.all<{ gif_id: string; gif_type: GifKey['type'] }>(
      'SELECT DISTINCT gif_id, gif_type FROM gif_embeddings'
    )
    let removed = 0
    for (const r of rows) {
      if (valid.has(`${r.gif_type}:${r.gif_id}`)) continue
      this.deleteEmbedding({ id: r.gif_id, type: r.gif_type })
      removed++
    }
    return removed
  }

  getMissingKeys(model: string, all: GifKey[]): GifKey[] {
    const rows = this.db.all<{ gif_id: string; gif_type: string }>(
      'SELECT gif_id, gif_type FROM gif_embeddings WHERE model = ?',
      [model]
    )
    const have = new Set(rows.map((r) => `${r.gif_type}:${r.gif_id}`))
    return all.filter((k) => !have.has(`${k.type}:${k.id}`))
  }
}
