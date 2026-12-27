import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createPinnedFetch, guardedLookup } from './pinnedFetch'

describe('pinned fetch (connect-time lookup)', () => {
  let server: http.Server
  let port: number
  let lastHost: string | undefined

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      lastHost = req.headers.host
      res.end('pong')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => new Promise<void>((r) => server.close(() => r())))

  it('rejects at connect time when the lookup returns a blocked address (rebinding)', async () => {
    // Simulates the second (fetch-time) resolution returning a private IP.
    const resolve = vi.fn(async () => [{ address: '127.0.0.1' }])
    const fetchFn = createPinnedFetch(guardedLookup(resolve))
    await expect(
      fetchFn(new URL(`http://rebind.test:${port}/`), { signal: AbortSignal.timeout(2000) })
    ).rejects.toThrow(/Blocked/)
    expect(resolve).toHaveBeenCalledWith('rebind.test')
    expect(lastHost).toBeUndefined()
  })

  it('connects to the validated address and keeps the original Host header', async () => {
    const isBlocked = vi.fn(() => false) // pretend 127.0.0.1 is public for this test
    const fetchFn = createPinnedFetch(
      guardedLookup(async () => [{ address: '127.0.0.1' }], isBlocked)
    )
    const res = await fetchFn(new URL(`http://gifs.test:${port}/a.gif`), {
      signal: AbortSignal.timeout(2000)
    })
    expect(await res.text()).toBe('pong')
    expect(isBlocked).toHaveBeenCalledWith('127.0.0.1')
    expect(lastHost).toBe(`gifs.test:${port}`)
  })

  describe('malformed responses settle cleanly', () => {
    let raw: net.Server
    let rawPort: number
    const replies: Record<string, string> = {
      '/205': 'HTTP/1.1 205 Reset Content\r\nContent-Length: 4\r\nConnection: close\r\n\r\nbody',
      '/999': 'HTTP/1.1 999 Weird\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok',
      '/badheader':
        'HTTP/1.1 200 OK\r\nX-Bad: a\u00ffb\r\nX{Name: v\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'
    }

    beforeAll(async () => {
      raw = net.createServer((sock) => {
        sock.once('data', (buf) => {
          const path = buf.toString('latin1').split(' ')[1]
          sock.end(Buffer.from(replies[path] ?? replies['/999'], 'latin1'))
        })
      })
      await new Promise<void>((r) => raw.listen(0, '127.0.0.1', r))
      rawPort = (raw.address() as AddressInfo).port
    })
    afterAll(() => new Promise<void>((r) => raw.close(() => r())))

    const allowAll = () =>
      createPinnedFetch(
        guardedLookup(
          async () => [{ address: '127.0.0.1' }],
          () => false
        )
      )
    const get = (path: string) =>
      allowAll()(new URL(`http://raw.test:${rawPort}${path}`), {
        signal: AbortSignal.timeout(2000)
      })

    it('treats 205 as a null-body status', async () => {
      const res = await get('/205')
      expect(res.status).toBe(205)
      expect(res.body).toBeNull()
    })

    it('rejects an out-of-range status', async () => {
      await expect(get('/999')).rejects.toThrow(/Invalid HTTP status|Parse Error|HPE/)
    })

    it('settles (resolve or reject) on an invalid header value', async () => {
      const outcome = await get('/badheader').then(
        () => 'resolved',
        () => 'rejected'
      )
      expect(['resolved', 'rejected']).toContain(outcome)
    })
  })
})
