import { createHash } from 'crypto'
import type { GifKey } from '../../shared/types'
import { getDatabaseManager } from '../database/Database'
import { fromBlob, toBlob } from './vectorMath'

/** Identifies the description text a vector was computed from, so edits force a re-embed. */
export function hashDescription(text: string): string {
  return createHash('sha256').update(text.trim()).digest('hex')
}

interface VectorRow {
  gif_id: string
  gif_type: GifKey['type']
  vector: Uint8Array
}

export class DescriptionStore {
  private get db() {
    return getDatabaseManager()
  }

  upsert(key: GifKey, model: string, textHash: string, vector: Float32Array): void {
    this.db.run(
      `INSERT OR REPLACE INTO gif_text_embeddings
         (gif_id, gif_type, model, dim, vector, text_hash, status, error, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'ok', NULL, CURRENT_TIMESTAMP)`,
      [key.id, key.type, model, vector.length, toBlob(vector) as unknown as string, textHash]
    )
  }

  markFailed(key: GifKey, model: string, textHash: string, error: string): void {
    this.db.run(
      `INSERT OR REPLACE INTO gif_text_embeddings
         (gif_id, gif_type, model, dim, vector, text_hash, status, error, updated_at)
       VALUES (?, ?, ?, 0, NULL, ?, 'failed', ?, CURRENT_TIMESTAMP)`,
      [key.id, key.type, model, textHash, error]
    )
  }

  delete(key: GifKey): void {
    this.db.run('DELETE FROM gif_text_embeddings WHERE gif_id = ? AND gif_type = ?', [
      key.id,
      key.type
    ])
  }

  getAllVectors(model: string): { key: GifKey; vector: Float32Array }[] {
    const rows = this.db.all<VectorRow>(
      `SELECT gif_id, gif_type, vector FROM gif_text_embeddings
       WHERE model = ? AND status = 'ok' AND vector IS NOT NULL`,
      [model]
    )
    return rows.map((r) => ({
      key: { id: r.gif_id, type: r.gif_type },
      vector: fromBlob(r.vector)
    }))
  }

  /** False once this exact text was embedded (or failed) with this model. */
  needsEmbedding(key: GifKey, model: string, textHash: string): boolean {
    const row = this.db.get<{ found: number }>(
      `SELECT 1 AS found FROM gif_text_embeddings
       WHERE gif_id = ? AND gif_type = ? AND model = ? AND text_hash = ?`,
      [key.id, key.type, model, textHash]
    )
    return !row
  }

  /** Deletes rows whose gif is no longer in `validKeys`; returns how many were removed. */
  pruneOrphans(validKeys: GifKey[]): number {
    const valid = new Set(validKeys.map((k) => `${k.type}:${k.id}`))
    const rows = this.db.all<{ gif_id: string; gif_type: GifKey['type'] }>(
      'SELECT gif_id, gif_type FROM gif_text_embeddings'
    )
    let removed = 0
    for (const r of rows) {
      if (valid.has(`${r.gif_type}:${r.gif_id}`)) continue
      this.delete({ id: r.gif_id, type: r.gif_type })
      removed++
    }
    return removed
  }
}
