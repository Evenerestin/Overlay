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
      const req = mod.request(url, { method: 'GET', lookup, signal }, (res) => {
        const headers = new Headers()
        for (const [k, v] of Object.entries(res.headers)) {
          if (v === undefined) continue
          for (const one of Array.isArray(v) ? v : [v]) headers.append(k, one)
        }
        const status = res.statusCode ?? 0
        const nullBody = status === 204 || status === 304
        if (nullBody) res.resume()
        resolve(
          new Response(
            nullBody ? null : (Readable.toWeb(res) as unknown as ReadableStream<Uint8Array>),
            // Response forbids status < 200; such codes don't occur for GET here.
            { status: status < 200 ? 502 : status, headers }
          )
        )
      })
      req.on('error', reject)
      req.end()
    })
}
