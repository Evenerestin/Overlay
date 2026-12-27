import { describe, expect, it, vi } from 'vitest'
import { ollamaQueryEmbedder } from './queryEmbedder'

describe('ollamaQueryEmbedder', () => {
  it('embeds the query with the EmbeddingGemma query prefix and the short timeout', async () => {
    const vector = new Float32Array([1, 0])
    const embed = vi.fn(async () => [vector])

    await expect(ollamaQueryEmbedder({ embed })('happy cat')).resolves.toBe(vector)

    expect(embed).toHaveBeenCalledWith(
      'embeddinggemma',
      ['task: search result | query: happy cat'],
      {
        timeoutMs: 1500
      }
    )
  })
})
