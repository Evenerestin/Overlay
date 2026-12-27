import { describe, expect, it, vi } from 'vitest'
import type { GifItem } from '../../shared/types'
import { OLLAMA_VISION_MODEL } from './constants'
import { LocalDescriber } from './LocalDescriber'
import type { OllamaClient } from './OllamaClient'

const gif = {
  type: 'local',
  id: 'g1',
  filePath: '/x.gif',
  tags: ['cat'],
  aiDescription: null
} as unknown as GifItem

function makeDescriber(response: unknown) {
  const generateJson = vi.fn().mockResolvedValue(response)
  const loadImage = vi.fn(async () => Buffer.from('gif'))
  const extractFrames = vi.fn(async () => [Buffer.from('a'), Buffer.from('b'), Buffer.from('c')])
  const describer = new LocalDescriber({
    ollama: { generateJson } as unknown as OllamaClient,
    loadImage,
    extractFrames
  })
  return { describer, generateJson, loadImage, extractFrames }
}

describe('LocalDescriber.suggest', () => {
  it('sends 3 frames to the vision model with a JSON schema and an English prompt', async () => {
    const { describer, generateJson, loadImage, extractFrames } = makeDescriber({
      description: 'A cat dances happily.',
      tags: ['dance']
    })
    const ctrl = new AbortController()
    await describer.suggest(gif, { signal: ctrl.signal })

    expect(loadImage).toHaveBeenCalledWith(gif)
    expect(extractFrames).toHaveBeenCalledWith(Buffer.from('gif'), 3)
    const req = generateJson.mock.calls[0][0]
    expect(req.model).toBe(OLLAMA_VISION_MODEL)
    expect(req.images).toEqual([Buffer.from('a'), Buffer.from('b'), Buffer.from('c')])
    expect(req.signal).toBe(ctrl.signal)
    expect(req.schema).toEqual({
      type: 'object',
      properties: {
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } }
      },
      required: ['description', 'tags']
    })
    for (const part of [
      /English/,
      /one or two sentences/,
      /subject/,
      /action/,
      /emotion or reaction/,
      /3 to 8 short/,
      /lowercase/
    ]) {
      expect(req.prompt).toMatch(part)
    }
  })

  it('trims the description and normalizes only the model tags', async () => {
    const { describer } = makeDescriber({
      description: '  A cat dances.  ',
      tags: ['Dance ', 'HAPPY', 'dance', '']
    })
    expect(await describer.suggest(gif)).toEqual({
      description: 'A cat dances.',
      // The GIF's own 'cat' tag is not a proposal; apply() does the merging.
      tags: ['dance', 'happy']
    })
  })

  it('caps a huge description at 200 characters', async () => {
    const { describer } = makeDescriber({ description: 'y'.repeat(5000), tags: [] })
    expect((await describer.suggest(gif)).description).toHaveLength(200)
  })

  it.each([
    ['missing description', { tags: [] }],
    ['blank description', { description: '   ', tags: [] }],
    ['tags not an array', { description: 'x', tags: 'cat' }],
    ['non-string tag', { description: 'x', tags: [1] }],
    ['not an object', null]
  ])('throws a Polish error for malformed output: %s', async (_name, response) => {
    const { describer } = makeDescriber(response)
    await expect(describer.suggest(gif)).rejects.toThrow(/nieprawidłową odpowiedź/)
  })

  it('maps Ollama failures to a Polish message', async () => {
    const { describer, generateJson } = makeDescriber(null)
    const cause = new TypeError('fetch failed')
    generateJson.mockRejectedValue(cause)
    await expect(describer.suggest(gif)).rejects.toMatchObject({
      message: expect.stringMatching(/Nie udało się wygenerować opisu/),
      cause
    })
  })

  it('passes the original error through when the caller aborted', async () => {
    const { describer, generateJson } = makeDescriber(null)
    const ctrl = new AbortController()
    ctrl.abort()
    generateJson.mockRejectedValue(ctrl.signal.reason)
    await expect(describer.suggest(gif, { signal: ctrl.signal })).rejects.toBe(ctrl.signal.reason)
  })
})
