import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { z } from 'zod'
import type { GifItem, TagSuggestion } from '../../shared/types'
import log from '../logger'
import type { GifOrganizer } from '../services/GifOrganizer'
import { extractFrames, loadGifImage } from './frames'

/** Model used for auto-tagging. Change here to switch models. */
export const AUTO_TAG_MODEL = 'claude-opus-5-5'

const MAX_NEW_TAGS = 8
const MAX_TAG_LENGTH = 32
export const MAX_DESCRIPTION_LENGTH = 200
const FRAME_COUNT = 3

const TagSchema = z.object({ tags: z.array(z.string()), description: z.string() })

const PROMPT =
  'These are frames from one animated GIF. Suggest up to 8 short tags in English, lowercase, ' +
  'describing the emotion, the action and the main object or character shown. ' +
  'Also write a one-sentence description (max 200 characters) of what happens in the GIF.'

export interface AutoTaggerDeps {
  /** Only needed for suggest(); apply() makes no API call. */
  client?: Pick<Anthropic['messages'], 'parse'>
  organizer: Pick<GifOrganizer, 'updateLocalGif' | 'updateBookmark'>
  loadImage?: (gif: GifItem) => Promise<Buffer>
  extractFrames?: (buf: Buffer, count: number) => Promise<Buffer[]>
}

/** Lowercases/trims model tags, drops empty or overlong ones, and appends up to 8 new ones to `existing`. */
export function normalizeTags(raw: unknown, existing: string[]): string[] {
  const result = [...existing]
  if (!Array.isArray(raw)) return result
  const seen = new Set(existing.map((t) => t.toLowerCase()))
  let added = 0
  for (const item of raw) {
    if (added >= MAX_NEW_TAGS) break
    if (typeof item !== 'string') continue
    const tag = item.trim().toLowerCase()
    if (!tag || tag.length > MAX_TAG_LENGTH || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
    added++
  }
  return result
}

/** Maps Anthropic SDK errors to user-facing Polish messages; other errors pass through. */
export function friendlyApiError(error: unknown): Error {
  if (error instanceof Anthropic.AuthenticationError) return new Error('Nieprawidłowy klucz API')
  if (error instanceof Anthropic.RateLimitError) {
    return new Error('Przekroczono limit zapytań, spróbuj później')
  }
  if (error instanceof Anthropic.APIError) return new Error(`Błąd API (status ${error.status})`)
  return error instanceof Error ? error : new Error(String(error))
}

export class AutoTagger {
  constructor(private deps: AutoTaggerDeps) {}

  async suggest(gif: GifItem, options: { signal?: AbortSignal } = {}): Promise<TagSuggestion> {
    const load = this.deps.loadImage ?? ((g: GifItem) => loadGifImage(g))
    const extract = this.deps.extractFrames ?? extractFrames
    const frames = await extract(await load(gif), FRAME_COUNT)

    const client = this.deps.client
    if (!client) throw new Error('Brak klucza API Anthropic — dodaj go w Ustawieniach → AI.')
    const response = await client
      .parse(
        {
          model: AUTO_TAG_MODEL,
          max_tokens: 4096,
          output_config: { format: zodOutputFormat(TagSchema), effort: 'low' },
          messages: [
            {
              role: 'user',
              content: [
                ...frames.map((f) => ({
                  type: 'image' as const,
                  source: {
                    type: 'base64' as const,
                    media_type: 'image/png' as const,
                    data: f.toString('base64')
                  }
                })),
                { type: 'text' as const, text: PROMPT }
              ]
            }
          ]
        },
        { signal: options.signal }
      )
      .catch((error: unknown) => {
        log.error('Anthropic auto-tag request failed:', error)
        throw friendlyApiError(error)
      })

    if (response.stop_reason === 'refusal') {
      throw new Error('Model odmówił opisania tego GIF-a.')
    }
    const out = response.parsed_output
    if (!out) throw new Error('Nie udało się odczytać odpowiedzi modelu (brak tagów).')
    return {
      tags: normalizeTags(out.tags, []),
      description: out.description.trim().slice(0, MAX_DESCRIPTION_LENGTH)
    }
  }

  async apply(gif: GifItem, s: TagSuggestion): Promise<void> {
    const updates = {
      tags: normalizeTags(s.tags, gif.tags),
      aiDescription: s.description.trim().slice(0, MAX_DESCRIPTION_LENGTH) || null
    }
    if (gif.type === 'local') await this.deps.organizer.updateLocalGif(gif.id, updates)
    else await this.deps.organizer.updateBookmark(gif.id, updates)
  }
}
