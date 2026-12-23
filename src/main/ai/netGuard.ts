import { promises as dns } from 'node:dns'
import { isIP } from 'node:net'

export type LookupFn = (host: string) => Promise<{ address: string }[]>

const defaultLookup: LookupFn = (host) => dns.lookup(host, { all: true, verbatim: true })

/** Allow-list style: anything that is not global unicast IPv4 is blocked. */
function ipv4Blocked(ip: string): boolean {
  const [a, b, c] = ip.split('.').map(Number)
  return (
    a === 0 || // 0.0.0.0/8
    a === 10 || // 10/8
    (a === 100 && b >= 64 && b <= 127) || // 100.64/10 CGNAT
    a === 127 || // loopback
    (a === 169 && b === 254) || // link-local
    (a === 172 && b >= 16 && b <= 31) || // 172.16/12
    (a === 192 && b === 0 && c === 0) || // 192.0.0/24 IETF assignments
    (a === 192 && b === 168) || // 192.168/16
    (a === 198 && (b === 18 || b === 19)) || // 198.18/15 benchmarking
    a >= 224 // 224/3: multicast, reserved, broadcast
  )
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`

/** Expands an IPv6 literal into 8 16-bit groups; null if unparseable. */
function ipv6Groups(ip: string): number[] | null {
  let s = ip
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .split('%')[0]
  // Trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) -> two hex groups.
  const m = s.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/)
  if (m) {
    const p = m[2].split('.').map(Number)
    s = `${m[1]}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`
  }
  const halves = s.split('::')
  if (halves.length > 2) return null
  const head = halves[0] ? halves[0].split(':') : []
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : []
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0
  if (fill < 0) return null
  const groups = [...head, ...Array(fill).fill('0'), ...tail].map((g) => Number.parseInt(g, 16))
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null
  return groups
}

/**
 * True unless `ip` is a global unicast address. IPv6 is allow-listed to 2000::/3.
 * Embedded-IPv4 forms (IPv4-mapped ::ffff:0:0/96, IPv4-compatible ::/96,
 * NAT64 64:ff9b::/96) are decoded and judged by the IPv4 rules. Inside
 * 2000::/3, 6to4 (2002::/16) and Teredo (2001::/32) are rejected outright:
 * they tunnel to arbitrary IPv4 and are not needed for fetching images.
 */
export function isBlockedAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '')
  const version = isIP(bare)
  if (version === 4) return ipv4Blocked(bare)
  if (version !== 6) return true // not an IP literal: fail closed
  const g = ipv6Groups(bare)
  if (!g) return true
  const zeros = (from: number, to: number) => g.slice(from, to).every((x) => x === 0)
  if (zeros(0, 5) && g[5] === 0xffff) return ipv4Blocked(v4From(g[6], g[7])) // ::ffff:a.b.c.d
  if (zeros(0, 6)) {
    if (g[6] === 0 && g[7] <= 1) return true // :: and ::1
    return ipv4Blocked(v4From(g[6], g[7])) // ::a.b.c.d (IPv4-compatible)
  }
  if (g[0] === 0x64 && g[1] === 0xff9b && zeros(2, 6)) return ipv4Blocked(v4From(g[6], g[7]))
  if ((g[0] & 0xe000) !== 0x2000) return true // outside 2000::/3
  if (g[0] === 0x2002) return true // 6to4
  if (g[0] === 0x2001 && g[1] === 0) return true // Teredo
  return false
}

/** Throws unless `raw` is http(s) and every resolved address of its host is public. */
export async function assertPublicUrl(raw: string, lookup: LookupFn = defaultLookup): Promise<URL> {
  const url = new URL(raw)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme: ${url.protocol}`)
  }
  const host = url.hostname.replace(/^\[|\]$/g, '')
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host)
  if (addrs.length === 0) throw new Error(`Could not resolve ${host}`)
  for (const { address } of addrs) {
    if (isBlockedAddress(address)) throw new Error(`Blocked non-public address for ${host}`)
  }
  return url
}
