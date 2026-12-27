import { z } from 'zod'
import type { GifItem, TagSuggestion } from '../../shared/types'
import log from '../logger'
import { MAX_DESCRIPTION_LENGTH, normalizeTags } from './AutoTagger'
import { OLLAMA_VISION_MODEL } from './constants'
import { extractFrames, loadGifImage } from './frames'
import type { OllamaClient } from './OllamaClient'

const FRAME_COUNT = 3

/** JSON Schema passed to Ollama's `format`; the answer is still validated with `Answer`. */
const ANSWER_JSON_SCHEMA = {
  type: 'object',
  properties: {
    description: { type: 'string' },
    tags: { type: 'array', items: { type: 'string' } }
  },
  required: ['description', 'tags']
}

const Answer = z.object({ description: z.string().trim().min(1), tags: z.array(z.string()) })

const PROMPT =
  'These are frames from one animated GIF. Answer in English. ' +
  'In "description", write one or two sentences (max 200 characters) covering the subject, ' +
  'the action and the emotion or reaction. ' +
  'In "tags", give 3 to 8 short tags, lowercase.'

export interface LocalDescriberDeps {
  ollama: OllamaClient
  loadImage?: (gif: GifItem) => Promise<Buffer>
  extractFrames?: (buf: Buffer, count: number) => Promise<Buffer[]>
}

/** Local counterpart of AutoTagger.suggest(), using an Ollama vision model. */
export class LocalDescriber {
  constructor(private deps: LocalDescriberDeps) {}

  async suggest(gif: GifItem, options: { signal?: AbortSignal } = {}): Promise<TagSuggestion> {
    const load = this.deps.loadImage ?? ((g: GifItem) => loadGifImage(g))
    const extract = this.deps.extractFrames ?? extractFrames
    const frames = await extract(await load(gif), FRAME_COUNT)

    const raw = await this.deps.ollama
      .generateJson({
        model: OLLAMA_VISION_MODEL,
        prompt: PROMPT,
        images: frames,
        schema: ANSWER_JSON_SCHEMA,
        signal: options.signal
      })
      .catch((error: unknown) => {
        if (options.signal?.aborted) throw error
        log.warn('Ollama description request failed:', error)
        // The cause lets DescriptionIndexer tell "Ollama is down" from a bad answer.
        const timedOut = error instanceof Error && error.name === 'TimeoutError'
        throw Object.assign(
          new Error(
            timedOut
              ? 'Ollama nie odpowiedziała na czas: model może się jeszcze ładować albo opisywać inne GIF-y. Spróbuj za chwilę.'
              : 'Nie udało się wygenerować opisu. Sprawdź, czy Ollama działa i ma pobrany model.'
          ),
          { cause: error }
        )
      })

    const answer = Answer.safeParse(raw)
    if (!answer.success) {
      log.warn('Ollama returned a malformed description:', answer.error.message)
      throw new Error('Model zwrócił nieprawidłową odpowiedź (brak opisu lub tagów).')
    }
    return {
      tags: normalizeTags(answer.data.tags, []),
      description: answer.data.description.slice(0, MAX_DESCRIPTION_LENGTH)
    }
  }
}
