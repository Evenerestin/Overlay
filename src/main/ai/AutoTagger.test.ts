import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it, vi } from 'vitest'
import type { GifItem } from '../../shared/types'
import {
  AUTO_TAG_MODEL,
  AutoTagger,
  type AutoTaggerDeps,
  friendlyApiError,
  normalizeTags
} from './AutoTagger'

const gif = {
  type: 'local',
  id: 'g1',
  filePath: '/x.gif',
  tags: ['cat'],
  aiDescription: null
} as unknown as GifItem

function makeTagger(response: unknown) {
  const parse = vi.fn().mockResolvedValue(response)
  const organizer = { updateLocalGif: vi.fn(), updateBookmark: vi.fn() }
  const deps: AutoTaggerDeps = {
    client: { parse } as unknown as AutoTaggerDeps['client'],
    organizer,
    loadImage: async () => Buffer.from('gif'),
    extractFrames: async () => [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')]
  }
  return { tagger: new AutoTagger(deps), parse, organizer }
}

describe('normalizeTags', () => {
  it('normalizes and merges model tags with existing ones', () => {
    expect(normalizeTags(['Happy', 'happy ', '', 'x'.repeat(40), 'cat'], ['cat'])).toEqual([
      'cat',
      'happy'
    ])
  })

  it('adds at most 8 new tags and ignores non-strings', () => {
    const raw = [1, null, ...Array.from({ length: 12 }, (_, i) => `t${i}`)]
    expect(normalizeTags(raw, ['old'])).toHaveLength(9)
    expect(normalizeTags('nope', ['old'])).toEqual(['old'])
  })
})

describe('AutoTagger.suggest', () => {
  it('sends three image blocks and requests structured output (output_config.format)', async () => {
    const { tagger, parse } = makeTagger({
      stop_reason: 'end_turn',
      parsed_output: { tags: ['Dance', 'cat'], description: 'A cat dancing' }
    })
    const s = await tagger.suggest(gif)
    expect(s).toEqual({ tags: ['dance', 'cat'], description: 'A cat dancing' })
    const req = parse.mock.calls[0][0]
    expect(req.model).toBe(AUTO_TAG_MODEL)
    expect(req.output_config.format).toBeDefined()
    expect(req.output_config.effort).toBe('low')
    expect(req.tool_choice).toBeUndefined()
    expect(req.thinking).toBeUndefined()
    const content = req.messages[0].content
    const images = content.filter((b: { type: string }) => b.type === 'image')
    expect(images).toHaveLength(3)
    expect(images[0].source).toEqual({
      type: 'base64',
      media_type: 'image/png',
      data: Buffer.from('a').toString('base64')
    })
    expect(content[content.length - 1].type).toBe('text')
  })

  it('truncates description to 200 chars', async () => {
    const { tagger } = makeTagger({
      stop_reason: 'end_turn',
      parsed_output: { tags: [], description: 'y'.repeat(300) }
    })
    expect((await tagger.suggest(gif)).description).toHaveLength(200)
  })

  it('throws readable error when parsed_output is null', async () => {
    const { tagger } = makeTagger({ stop_reason: 'end_turn', parsed_output: null })
    await expect(tagger.suggest(gif)).rejects.toThrow(/odpowied/i)
  })

  it('throws readable error on refusal', async () => {
    const { tagger } = makeTagger({ stop_reason: 'refusal', parsed_output: null })
    await expect(tagger.suggest(gif)).rejects.toThrow(/odmówi/i)
  })
})

describe('AutoTagger.apply', () => {
  it('apply keeps existing tags and stores description', async () => {
    const { tagger, organizer } = makeTagger({})
    await tagger.apply(gif, { tags: ['Funny', 'cat'], description: 'desc' })
    expect(organizer.updateLocalGif).toHaveBeenCalledWith('g1', {
      tags: ['cat', 'funny'],
      aiDescription: 'desc'
    })
    expect(organizer.updateBookmark).not.toHaveBeenCalled()
  })
})

describe('friendlyApiError', () => {
  const headers = new Headers()
  it('maps SDK error types to Polish messages', () => {
    expect(friendlyApiError(new Anthropic.AuthenticationError(401, {}, 'x', headers)).message).toBe(
      'Nieprawidłowy klucz API'
    )
    expect(friendlyApiError(new Anthropic.RateLimitError(429, {}, 'x', headers)).message).toBe(
      'Przekroczono limit zapytań, spróbuj później'
    )
    expect(friendlyApiError(new Anthropic.InternalServerError(500, {}, 'x', headers)).message).toBe(
      'Błąd API (status 500)'
    )
    const plain = new Error('other')
    expect(friendlyApiError(plain)).toBe(plain)
  })

  it('suggest rethrows API errors as friendly ones and forwards signal', async () => {
    const { tagger, parse } = makeTagger(null)
    parse.mockRejectedValue(new Anthropic.AuthenticationError(401, {}, 'x', headers))
    const ctrl = new AbortController()
    await expect(tagger.suggest(gif, { signal: ctrl.signal })).rejects.toThrow(
      'Nieprawidłowy klucz API'
    )
    expect(parse.mock.calls[0][1]).toEqual({ signal: ctrl.signal })
  })
})
