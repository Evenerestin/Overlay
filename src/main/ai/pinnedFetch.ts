import { promises as dns } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { isBlockedAddress, type LookupFn } from './netGuard'

export type PinnedFetch = (url: URL, init: { signal: AbortSignal }) => Promise<Response>

/**
 * Builds a socket-level `lookup` that resolves the host and rejects any
 * non-global address. Because it runs at connect time, the address fetched
 * from is exactly the one validated — no DNS-rebinding window. Host header
 * and TLS SNI still use the original hostname.
 */
export function guardedLookup(
  resolve: LookupFn = (h) => dns.lookup(h, { all: true, verbatim: true }),
  isBlocked: (ip: string) => boolean = isBlockedAddress
): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname)
      .then((addrs) => {
        if (addrs.length === 0) throw new Error(`Could not resolve ${hostname}`)
        for (const { address } of addrs) {
          if (isBlocked(address)) throw new Error(`Blocked non-public address for ${hostname}`)
        }
        const withFamily = addrs.map(({ address }) => ({
          address,
          family: address.includes(':') ? 6 : 4
        }))
        if ((options as { all?: boolean }).all) {
          ;(callback as unknown as (e: null, a: typeof withFamily) => void)(null, withFamily)
        } else {
          callback(null, withFamily[0].address, withFamily[0].family)
        }
      })
      .catch((err: Error) => callback(err as NodeJS.ErrnoException, '', 4))
  }
}

/**
 * Single-hop GET over node:http(s) with a validated, pinned lookup. Never
 * follows redirects (the caller re-validates each hop). Returns a WHATWG
 * Response whose body streams from the socket.
 */
export function createPinnedFetch(lookup: LookupFunction = guardedLookup()): PinnedFetch {
  return (url, { signal }) =>
    new Promise<Response>((resolve, reject) => {
      const mod = url.protocol === 'https:' ? https : http
      // agent: false — a fresh socket per request, so every connect goes
      // through the guarded lookup (no reused keep-alive sockets).
      const req = mod.request(url, { method: 'GET', lookup, signal, agent: false }, (res) => {
        // Anything thrown here would escape into the http emitter (uncaught,
        // promise never settles), so every failure is funneled into reject.
        try {
          resolve(toResponse(res))
        } catch (err) {
          res.destroy()
          reject(err)
        }
      })
      req.on('error', reject)
      req.end()
    })
}

const NULL_BODY_STATUSES = new Set([204, 205, 304])

function toResponse(res: http.IncomingMessage): Response {
  const raw = res.statusCode ?? 0
  if (!Number.isInteger(raw) || raw < 100 || raw > 599) {
    throw new Error(`Invalid HTTP status: ${raw}`)
  }
  // Response forbids status < 200; informational codes don't occur for GET here.
  const status = raw < 200 ? 502 : raw
  const headers = new Headers()
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined) continue
    for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one)
  }
  if (NULL_BODY_STATUSES.has(status)) {
    res.resume()
    return new Response(null, { status, headers })
  }
  return new Response(Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>, {
    status,
    headers
  })
}
