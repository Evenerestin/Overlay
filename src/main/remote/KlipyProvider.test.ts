import { afterEach, describe, expect, it, vi } from 'vitest'
import log from '../logger'
import { KlipyProvider } from './KlipyProvider'
import { API_KEY, fakeFetch, jsonResponse, requestedUrl } from './testUtils'

vi.mock('../logger', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const media = (name: string, w: number, h: number) => ({
  url: `https://static.klipy.com/${name}.gif`,
  dims: [w, h]
})
const item = (id: string) => ({
  id,
  content_description: `cat ${id}`,
  media_formats: { gif: media(`${id}-full`, 498, 280), tinygif: media(`${id}-tiny`, 220, 124) }
})
const page = (results: unknown[] = [item('a')], next = 'CURSOR2') => ({ results, next })

function setup(respond: () => Response | Promise<Response> = () => jsonResponse(page())) {
  const fetchFn = fakeFetch(respond)
  return { fetchFn, provider: new KlipyProvider({ apiKey: API_KEY, fetch: fetchFn }) }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('KlipyProvider requests', () => {
  it('searches with the documented parameters', async () => {
    const { provider, fetchFn } = setup()
    await provider.search('  funny cat  ', null)
    const url = requestedUrl(fetchFn)
    expect(url.origin + url.pathname).toBe('https://api.klipy.com/v2/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      key: API_KEY,
      q: 'funny cat',
      limit: '24',
      contentfilter: 'medium',
      media_filter: 'gif,tinygif'
    })
  })

  it('passes the cursor as pos', async () => {
    const { provider, fetchFn } = setup()
    await provider.search('cat', 'CURSOR2')
    expect(requestedUrl(fetchFn).searchParams.get('pos')).toBe('CURSOR2')
  })

  it('uses featured for trending', async () => {
    const { provider, fetchFn } = setup()
    await provider.trending('P')
    const url = requestedUrl(fetchFn)
    expect(url.pathname).toBe('/v2/featured')
    expect(url.searchParams.get('pos')).toBe('P')
    expect(url.searchParams.get('limit')).toBe('24')
    expect(url.searchParams.has('q')).toBe(false)
  })

  it('treats a blank query as trending', async () => {
    const { provider, fetchFn } = setup()
    await provider.search('   ', null)
    expect(requestedUrl(fetchFn).pathname).toBe('/v2/featured')
  })

  it('caps the query at 50 characters', async () => {
    const { provider, fetchFn } = setup()
    await provider.search('x'.repeat(80), null)
    expect(requestedUrl(fetchFn).searchParams.get('q')).toBe('x'.repeat(50))
  })
})

describe('KlipyProvider mapping', () => {
  it('maps results and the next cursor', async () => {
    const { provider } = setup()
    await expect(provider.trending(null)).resolves.toEqual({
      items: [
        {
          provider: 'klipy',
          id: 'a',
          title: 'cat a',
          previewUrl: 'https://static.klipy.com/a-tiny.gif',
          previewWidth: 220,
          previewHeight: 124,
          url: 'https://static.klipy.com/a-full.gif'
        }
      ],
      next: 'CURSOR2'
    })
  })

  it('returns a null cursor when next is empty', async () => {
    const { provider } = setup(() => jsonResponse(page([item('a')], '')))
    await expect(provider.trending(null)).resolves.toMatchObject({ next: null })
  })

  it('falls back to gif for the preview and to an empty title', async () => {
    const bare = { id: 'b', media_formats: { gif: media('b', 100, 50) } }
    const { provider } = setup(() => jsonResponse(page([bare])))
    const { items } = await provider.trending(null)
    expect(items[0]).toMatchObject({
      title: '',
      previewUrl: 'https://static.klipy.com/b.gif',
      previewWidth: 100,
      previewHeight: 50
    })
  })

  it('skips malformed and foreign-host items, keeping the others in order', async () => {
    const noGif = { id: 'x', media_formats: { tinygif: media('x', 10, 10) } }
    const foreign = {
      id: 'y',
      media_formats: { gif: { url: 'https://evil.com/y.gif', dims: [10, 10] } }
    }
    const badDims = { id: 'z', media_formats: { gif: { url: media('z', 1, 1).url, dims: [] } } }
    const { provider } = setup(() =>
      jsonResponse(page([item('a'), noGif, foreign, null, badDims, item('b')]))
    )
    const { items } = await provider.trending(null)
    expect(items.map((i) => i.id)).toEqual(['a', 'b'])
  })
})

describe('KlipyProvider failures', () => {
  const CONNECT = 'Nie udało się połączyć z KLIPY.'

  async function failure(promise: Promise<unknown>): Promise<Error> {
    const error = await promise.then(
      () => {
        throw new Error('expected rejection')
      },
      (e: Error) => e
    )
    const logged = JSON.stringify([vi.mocked(log.warn).mock.calls, vi.mocked(log.error).mock.calls])
    expect(
      `${error.message} ${error.stack} ${String((error as { cause?: unknown }).cause)}`
    ).not.toContain(API_KEY)
    expect(logged).not.toContain(API_KEY)
    return error
  }

  it.each([
    [401, 'Nieprawidłowy klucz API KLIPY.'],
    [403, 'Nieprawidłowy klucz API KLIPY.'],
    [429, 'Przekroczono limit zapytań KLIPY — spróbuj za chwilę.'],
    [500, CONNECT]
  ])('maps HTTP %i', async (status, message) => {
    const { provider, fetchFn } = setup(() => jsonResponse({ error: API_KEY }, status))
    expect((await failure(provider.trending(null))).message).toBe(message)
    expect(fetchFn).toHaveBeenCalledTimes(1)
    expect(log.warn).toHaveBeenCalledWith(`[remote] klipy request failed: HTTP ${status}`)
  })

  it('maps a network failure without leaking the URL', async () => {
    const { provider } = setup(() => {
      throw new TypeError(`fetch failed https://api.klipy.com/v2/featured?key=${API_KEY}`)
    })
    expect((await failure(provider.trending(null))).message).toBe(CONNECT)
  })

  it('applies an 8 s timeout', async () => {
    const timer = new AbortController()
    const spy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
    const fetchFn = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
        })
    )
    const provider = new KlipyProvider({ apiKey: API_KEY, fetch: fetchFn })
    const pending = failure(provider.trending(null))
    timer.abort(new DOMException('timed out', 'TimeoutError'))
    expect((await pending).message).toBe(CONNECT)
    expect(spy).toHaveBeenCalledWith(8000)
  })

  it('rethrows the AbortError when the caller aborts', async () => {
    const fetchFn = vi.fn<typeof fetch>(async (_url, init) => {
      throw init?.signal?.reason
    })
    const provider = new KlipyProvider({ apiKey: API_KEY, fetch: fetchFn })
    const caller = new AbortController()
    caller.abort()
    const error = await failure(provider.search('cat', null, caller.signal))
    expect(error).toBe(caller.signal.reason)
    expect(error.name).toBe('AbortError')
  })

  it('rejects a body over 2 MiB regardless of Content-Length', async () => {
    const cancel = vi.fn()
    const body = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(256 * 1024)),
      cancel
    })
    const { provider } = setup(() => new Response(body, { headers: { 'content-length': '10' } }))
    expect((await failure(provider.trending(null))).message).toBe(CONNECT)
    expect(cancel).toHaveBeenCalled()
  })

  it.each(['<html>', '{"unexpected":true}', 'null', ''])('rejects the body %j', async (body) => {
    const { provider } = setup(() => new Response(body))
    expect((await failure(provider.trending(null))).message).toBe(CONNECT)
  })

  it('refuses redirects so the key is never forwarded', async () => {
    const { provider, fetchFn } = setup()
    await provider.trending(null)
    expect(fetchFn.mock.calls[0][1]?.redirect).toBe('error')
  })

  it('does not send a request without a key', async () => {
    const fetchFn = fakeFetch(() => jsonResponse(page()))
    const provider = new KlipyProvider({ apiKey: '', fetch: fetchFn })
    await expect(provider.trending(null)).rejects.toThrow(
      'Brak klucza API KLIPY — dodaj go w Ustawieniach.'
    )
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

describe('KlipyProvider items fit the IPC schema', () => {
  it('truncates a long title to 500 characters without splitting a surrogate pair', async () => {
    const long = { ...item('a'), content_description: 'x'.repeat(600) }
    const emoji = { ...item('b'), content_description: `${'x'.repeat(499)}😀` }
    const { provider } = setup(() => jsonResponse(page([long, emoji])))
    const { items } = await provider.trending(null)
    expect(items.map((gif) => gif.title)).toEqual(['x'.repeat(500), 'x'.repeat(499)])
  })

  it('skips items with an over-long id or media URL', async () => {
    const longName = 'n'.repeat(2048)
    const longUrl = { id: 'u', media_formats: { gif: media(longName, 10, 10) } }
    const longPreview = {
      id: 'p',
      media_formats: { gif: media('p', 10, 10), tinygif: media(longName, 10, 10) }
    }
    const results = [item('i'.repeat(201)), longUrl, longPreview, item('i'.repeat(200))]
    const { provider } = setup(() => jsonResponse(page(results)))
    const { items } = await provider.trending(null)
    expect(items.map((gif) => gif.id)).toEqual(['i'.repeat(200)])
  })
})
