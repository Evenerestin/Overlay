import { vi } from 'vitest'

export const API_KEY = 'secret-key-123'

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

export function fakeFetch(respond: () => Response | Promise<Response>) {
  return vi.fn<typeof fetch>(async () => respond())
}

export function requestedUrl(fetchFn: ReturnType<typeof fakeFetch>): URL {
  return new URL(String(fetchFn.mock.calls[0][0]))
}
