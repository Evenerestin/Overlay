import { afterEach, describe, expect, it, vi } from 'vitest'
import { OLLAMA_BASE_URL, OLLAMA_EMBED_MODEL, OLLAMA_VISION_MODEL } from './constants'
import { OllamaClient } from './OllamaClient'

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status })

function fakeFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  return vi.fn((url: string | URL | Request, init?: RequestInit) => impl(String(url), init))
}

/** Never settles on its own; rejects only when the request's signal aborts. */
const hangingFetch = () =>
  fakeFetch(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      })
  )

const bodyOf = (f: ReturnType<typeof fakeFetch>) => JSON.parse(String(f.mock.calls[0][1]?.body))

const DOWN = { running: false, visionModel: false, embedModel: false }

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/**
 * AbortSignal.timeout runs on an internal timer that fake timers don't patch,
 * so route it through setTimeout for the duration of a test.
 */
function useFakeTimeouts(): void {
  vi.useFakeTimers()
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const c = new AbortController()
    setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms)
    return c.signal
  })
}

describe('OllamaClient.status', () => {
  it('reports not running when the connection is refused', async () => {
    const fetch = fakeFetch(() => Promise.reject(new Error('ECONNREFUSED')))
    expect(await new OllamaClient({ fetch }).status()).toEqual(DOWN)
  })

  it('reports not running after 1500 ms without a response', async () => {
    useFakeTimeouts()
    let result: unknown
    new OllamaClient({ fetch: hangingFetch() }).status().then((r) => {
      result = r
    })
    await vi.advanceTimersByTimeAsync(1499)
    expect(result).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(result).toEqual(DOWN)
  })

  it('reports not running on a non-2xx response or a malformed body', async () => {
    for (const res of [json({}, 500), new Response('nope'), json(null)]) {
      const fetch = fakeFetch(async () => res)
      expect(await new OllamaClient({ fetch }).status()).toEqual(DOWN)
    }
  })

  it('finds both models, tolerating a :latest tag', async () => {
    const fetch = fakeFetch(async () =>
      json({ models: [{ name: 'gemma3:4b' }, { name: 'embeddinggemma:latest' }] })
    )
    expect(await new OllamaClient({ fetch }).status()).toEqual({
      running: true,
      visionModel: true,
      embedModel: true
    })
    expect(fetch.mock.calls[0][0]).toBe(`${OLLAMA_BASE_URL}/api/tags`)
  })

  it('does not count a different tag of a model', async () => {
    const fetch = fakeFetch(async () => json({ models: [{ name: 'gemma3:12b' }] }))
    expect(await new OllamaClient({ fetch }).status()).toEqual({
      running: true,
      visionModel: false,
      embedModel: false
    })
  })
})

describe('OllamaClient.generateJson', () => {
  const args = {
    model: OLLAMA_VISION_MODEL,
    prompt: 'describe',
    images: [Buffer.from('frame')],
    schema: { type: 'object' }
  }

  it('posts the request and parses the response field', async () => {
    const fetch = fakeFetch(async () => json({ response: '{"description":"a cat"}' }))
    expect(await new OllamaClient({ fetch }).generateJson(args)).toEqual({
      description: 'a cat'
    })
    expect(fetch.mock.calls[0][0]).toBe(`${OLLAMA_BASE_URL}/api/generate`)
    expect(fetch.mock.calls[0][1]?.method).toBe('POST')
    expect(bodyOf(fetch)).toEqual({
      model: OLLAMA_VISION_MODEL,
      prompt: 'describe',
      images: [Buffer.from('frame').toString('base64')],
      format: { type: 'object' },
      stream: false
    })
  })

  it('throws a readable error on non-2xx', async () => {
    const fetch = fakeFetch(async () => json({ error: 'model not found' }, 404))
    await expect(new OllamaClient({ fetch }).generateJson(args)).rejects.toThrow(
      /\/api\/generate.*404.*model not found/
    )
  })

  it('throws a readable error on an unparsable response', async () => {
    const fetch = fakeFetch(async () => json({ response: 'not json' }))
    await expect(new OllamaClient({ fetch }).generateJson(args)).rejects.toThrow(
      /Ollama returned invalid JSON/
    )
  })

  it("aborts with the caller's signal", async () => {
    const c = new AbortController()
    const p = new OllamaClient({ fetch: hangingFetch() }).generateJson({
      ...args,
      signal: c.signal
    })
    c.abort(new Error('cancelled'))
    await expect(p).rejects.toThrow('cancelled')
  })

  it('times out after 120 s', async () => {
    useFakeTimeouts()
    const p = new OllamaClient({ fetch: hangingFetch() }).generateJson(args)
    const assertion = expect(p).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(120_000)
    await assertion
    expect(AbortSignal.timeout).toHaveBeenCalledWith(120_000)
  })
})

describe('OllamaClient.embed', () => {
  it('posts the inputs and returns Float32Arrays', async () => {
    const fetch = fakeFetch(async () =>
      json({
        embeddings: [
          [1, 0],
          [0, 1]
        ]
      })
    )
    const out = await new OllamaClient({ fetch }).embed(OLLAMA_EMBED_MODEL, ['a', 'b'])
    expect(out).toEqual([Float32Array.from([1, 0]), Float32Array.from([0, 1])])
    expect(fetch.mock.calls[0][0]).toBe(`${OLLAMA_BASE_URL}/api/embed`)
    expect(bodyOf(fetch)).toEqual({ model: OLLAMA_EMBED_MODEL, input: ['a', 'b'] })
  })

  it('throws if the embedding count does not match the input count', async () => {
    const fetch = fakeFetch(async () => json({ embeddings: [[1, 0]] }))
    await expect(new OllamaClient({ fetch }).embed('m', ['a', 'b'])).rejects.toThrow(
      /1 embeddings for 2 inputs/
    )
  })

  it('throws on an empty or non-numeric vector', async () => {
    for (const embeddings of [[[]], [['x']], [null]]) {
      const fetch = fakeFetch(async () => json({ embeddings }))
      await expect(new OllamaClient({ fetch }).embed('m', ['a'])).rejects.toThrow(
        /invalid embedding/
      )
    }
  })

  it('honours a custom timeout', async () => {
    useFakeTimeouts()
    const p = new OllamaClient({ fetch: hangingFetch() }).embed('m', ['a'], { timeoutMs: 1500 })
    const assertion = expect(p).rejects.toThrow('timed out')
    await vi.advanceTimersByTimeAsync(1500)
    await assertion
  })

  it('defaults to a 30 s timeout', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout')
    const fetch = fakeFetch(async () => json({ embeddings: [[1]] }))
    await new OllamaClient({ fetch }).embed('m', ['a'])
    expect(spy).toHaveBeenCalledWith(30_000)
  })
})
