import { describe, expect, it, vi } from 'vitest'
import { GiphyProvider } from './GiphyProvider'
import { API_KEY, fakeFetch, jsonResponse, requestedUrl } from './testUtils'

vi.mock('../logger', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

const rendition = (name: string, width: string, height: string) => ({
  url: `https://media.giphy.com/media/${name}.gif`,
  width,
  height
})
const item = (id: string) => ({
  id,
  title: `dog ${id}`,
  images: {
    original: rendition(`${id}-orig`, '480', '270'),
    fixed_width: rendition(`${id}-fw`, '200', '113')
  }
})
const page = (
  data: unknown[] = [item('a')],
  pagination: unknown = { offset: '0', count: '24', total_count: '100' }
) => ({ data, pagination })

function setup(body: unknown = page(), status = 200) {
  const fetchFn = fakeFetch(() => jsonResponse(body, status))
  return { fetchFn, provider: new GiphyProvider({ apiKey: API_KEY, fetch: fetchFn }) }
}

describe('GiphyProvider requests', () => {
  it('searches with the documented parameters', async () => {
    const { provider, fetchFn } = setup()
    await provider.search(' dog ', null)
    const url = requestedUrl(fetchFn)
    expect(url.origin + url.pathname).toBe('https://api.giphy.com/v1/gifs/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api_key: API_KEY,
      q: 'dog',
      limit: '24',
      offset: '0',
      rating: 'pg-13'
    })
  })

  it('passes the cursor as offset to trending', async () => {
    const { provider, fetchFn } = setup()
    await provider.trending('48')
    const url = requestedUrl(fetchFn)
    expect(url.pathname).toBe('/v1/gifs/trending')
    expect(url.searchParams.get('offset')).toBe('48')
    expect(url.searchParams.get('limit')).toBe('24')
  })

  it('treats a blank query as trending and caps long ones at 50', async () => {
    const blank = setup()
    await blank.provider.search('  ', null)
    expect(requestedUrl(blank.fetchFn).pathname).toBe('/v1/gifs/trending')
    const long = setup()
    await long.provider.search('y'.repeat(51), null)
    expect(requestedUrl(long.fetchFn).searchParams.get('q')).toBe('y'.repeat(50))
  })
})

describe('GiphyProvider mapping', () => {
  it('maps results with string dims converted to numbers', async () => {
    const { provider } = setup()
    await expect(provider.trending(null)).resolves.toEqual({
      items: [
        {
          provider: 'giphy',
          id: 'a',
          title: 'dog a',
          previewUrl: 'https://media.giphy.com/media/a-fw.gif',
          previewWidth: 200,
          previewHeight: 113,
          url: 'https://media.giphy.com/media/a-orig.gif'
        }
      ],
      next: '24'
    })
  })

  it('falls back to fixed_width.url without a usable original', async () => {
    const bare = { id: 'b', images: { fixed_width: rendition('b', '200', '100') } }
    const { provider } = setup(page([bare]))
    const { items } = await provider.trending(null)
    expect(items[0]).toMatchObject({ title: '', url: 'https://media.giphy.com/media/b.gif' })
  })

  it.each([
    '',
    'not a url',
    'https://evil.com/b.gif'
  ])('falls back to fixed_width.url when original.url is %j', async (originalUrl) => {
    const bare = {
      id: 'b',
      images: { original: { url: originalUrl }, fixed_width: rendition('b', '200', '100') }
    }
    const { provider } = setup(page([bare]))
    const { items } = await provider.trending(null)
    expect(items.map((i) => i.url)).toEqual(['https://media.giphy.com/media/b.gif'])
  })

  it('skips malformed and foreign-host items', async () => {
    const noPreview = { id: 'x', images: { original: rendition('x', '1', '1') } }
    const foreign = {
      id: 'y',
      images: {
        original: { url: 'https://evil.com/y.gif' },
        fixed_width: { url: 'https://evil.com/y-fw.gif', width: '1', height: '1' }
      }
    }
    const badDims = { id: 'z', images: { fixed_width: rendition('z', '', 'abc') } }
    const { provider } = setup(page([noPreview, item('a'), foreign, 5, badDims, item('b')]))
    const { items } = await provider.trending(null)
    expect(items.map((i) => i.id)).toEqual(['a', 'b'])
  })

  it.each([
    [{ offset: 24, count: 24, total_count: 100 }, '48'],
    [{ offset: '24', count: '24' }, '48'],
    [{ offset: '76', count: '24', total_count: '100' }, null],
    [{ offset: '0', count: '0', total_count: '0' }, null],
    [{ offset: '48', count: '0' }, null],
    [{}, null]
  ])('computes the next cursor from %j', async (pagination, next) => {
    const { provider } = setup(page([], pagination))
    await expect(provider.trending(null)).resolves.toMatchObject({ next })
  })
})

describe('GiphyProvider failures', () => {
  it('reports errors under the GIPHY name without the key', async () => {
    const { provider } = setup({}, 401)
    await expect(provider.trending(null)).rejects.toThrow('Nieprawidłowy klucz API GIPHY.')
  })

  it('does not send a request without a key', async () => {
    const fetchFn = fakeFetch(() => jsonResponse(page()))
    const provider = new GiphyProvider({ apiKey: '', fetch: fetchFn })
    await expect(provider.search('a', null)).rejects.toThrow('Brak klucza API GIPHY')
    expect(fetchFn).not.toHaveBeenCalled()
  })
})

describe('GiphyProvider items fit the IPC schema', () => {
  it('truncates a long title to 500 characters', async () => {
    const { provider } = setup(page([{ ...item('a'), title: 'y'.repeat(600) }]))
    const { items } = await provider.trending(null)
    expect(items[0].title).toBe('y'.repeat(500))
  })

  it('skips items with an over-long id or media URL', async () => {
    const longName = 'n'.repeat(2048)
    const withImages = (id: string, original: string, preview: string) => ({
      ...item(id),
      images: {
        original: rendition(original, '10', '10'),
        fixed_width: rendition(preview, '10', '10')
      }
    })
    const data = [
      item('i'.repeat(201)),
      withImages('u', longName, 'u'),
      withImages('p', 'p', longName),
      item('i'.repeat(200))
    ]
    const { provider } = setup(page(data))
    const { items } = await provider.trending(null)
    expect(items.map((gif) => gif.id)).toEqual(['i'.repeat(200)])
  })
})
