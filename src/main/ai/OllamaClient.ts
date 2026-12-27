import log from '../logger'
import { OLLAMA_BASE_URL, OLLAMA_EMBED_MODEL, OLLAMA_VISION_MODEL } from './constants'

export type OllamaStatus = { running: boolean; visionModel: boolean; embedModel: boolean }

const STATUS_TIMEOUT_MS = 1500
/** Vision generation on CPU is slow, and the first call also loads the model. */
const GENERATE_TIMEOUT_MS = 120_000
/** Default for document embeds; search passes its own, much shorter one. */
const EMBED_TIMEOUT_MS = 30_000

/** Small HTTP client for a locally running Ollama server. */
export class OllamaClient {
  private readonly fetch: typeof fetch

  constructor(deps: { fetch?: typeof fetch } = {}) {
    this.fetch = deps.fetch ?? ((input, init) => fetch(input, init))
  }

  /** Never throws: any failure means "not running". */
  async status(): Promise<OllamaStatus> {
    try {
      const body = (await this.request('/api/tags', STATUS_TIMEOUT_MS)) as {
        models: { name: string }[]
      }
      const installed = new Set(body.models.map((m) => withTag(m.name)))
      return {
        running: true,
        visionModel: installed.has(withTag(OLLAMA_VISION_MODEL)),
        embedModel: installed.has(withTag(OLLAMA_EMBED_MODEL))
      }
    } catch (err) {
      log.debug('Ollama is not available:', err)
      return { running: false, visionModel: false, embedModel: false }
    }
  }

  /** Runs a vision prompt and returns the parsed JSON constrained by `schema`. */
  async generateJson(args: {
    model: string
    prompt: string
    images: Buffer[]
    schema: object
    signal?: AbortSignal
  }): Promise<unknown> {
    const body = (await this.request('/api/generate', GENERATE_TIMEOUT_MS, {
      signal: args.signal,
      body: {
        model: args.model,
        prompt: args.prompt,
        images: args.images.map((i) => i.toString('base64')),
        format: args.schema,
        stream: false
      }
    })) as { response?: unknown } | null
    try {
      return JSON.parse(body?.response as string)
    } catch (err) {
      throw new Error(`Ollama returned invalid JSON: ${String(err)}`)
    }
  }

  /** One vector per input, in order. */
  async embed(
    model: string,
    inputs: string[],
    opts: { timeoutMs?: number; signal?: AbortSignal } = {}
  ): Promise<Float32Array[]> {
    const body = (await this.request('/api/embed', opts.timeoutMs ?? EMBED_TIMEOUT_MS, {
      signal: opts.signal,
      body: { model, input: inputs }
    })) as { embeddings?: unknown } | null
    const embeddings = Array.isArray(body?.embeddings) ? body.embeddings : []
    if (embeddings.length !== inputs.length) {
      throw new Error(`Ollama returned ${embeddings.length} embeddings for ${inputs.length} inputs`)
    }
    return embeddings.map((v) => {
      if (!Array.isArray(v) || v.length === 0 || !v.every(Number.isFinite)) {
        throw new Error('Ollama returned an invalid embedding')
      }
      return Float32Array.from(v)
    })
  }

  /** GET, or POST when a body is given. The timeout also covers reading the response. */
  private async request(
    path: string,
    timeoutMs: number,
    opts: { body?: object; signal?: AbortSignal } = {}
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const res = await this.fetch(`${OLLAMA_BASE_URL}${path}`, {
      method: opts.body ? 'POST' : 'GET',
      headers: opts.body ? { 'content-type': 'application/json' } : undefined,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal ? AbortSignal.any([timeout, opts.signal]) : timeout,
      // A redirect could point at another host.
      redirect: 'error'
    })
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 200)
      throw new Error(`Ollama ${path} failed with HTTP ${res.status}: ${detail}`)
    }
    return res.json()
  }
}

/** Ollama lists untagged pulls as `name:latest`. */
function withTag(name: string): string {
  return name.includes(':') ? name : `${name}:latest`
}
