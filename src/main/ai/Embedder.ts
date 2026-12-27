import { join } from 'node:path'
import { app, type UtilityProcess, utilityProcess } from 'electron'
import log from '../logger'
import { EMBEDDING_DIM, MODEL_ID } from './constants'
import type { WorkerRequest, WorkerResponse } from './embedderWorker'

export interface Embedder {
  readonly modelId: string
  readonly dim: number
  /** L2-normalized image embedding. */
  embedImage(png: Buffer): Promise<Float32Array>
  /** L2-normalized text embedding. */
  embedText(text: string): Promise<Float32Array>
  dispose(): void
}

/** Per-request timeout, applied only once the models are loaded. */
const REQUEST_TIMEOUT_MS = 60_000
/** Cold start: loading (and on first run, downloading ~150 MB of) models. */
const LOAD_TIMEOUT_MS = 15 * 60_000

type Pending = {
  resolve: (v: Float32Array) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export class WorkerEmbedder implements Embedder {
  readonly modelId = MODEL_ID
  readonly dim = EMBEDDING_DIM

  private worker: UtilityProcess | null = null
  /** Resolves once the current worker has loaded its models. */
  private ready: Promise<UtilityProcess> | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private disposed = false

  constructor(private readonly modelsDir: string) {}

  embedImage(png: Buffer): Promise<Float32Array> {
    return this.request('image', new Uint8Array(png))
  }

  embedText(text: string): Promise<Float32Array> {
    return this.request('text', text)
  }

  dispose(): void {
    this.disposed = true
    this.killWorker()
    this.rejectAll(new Error('Embedder disposed'))
  }

  private killWorker(): void {
    const w = this.worker
    this.worker = null
    this.ready = null
    w?.kill()
  }

  private ensureReady(): Promise<UtilityProcess> {
    if (this.ready) return this.ready
    const worker = utilityProcess.fork(join(__dirname, 'embedderWorker.js'), [], {
      serviceName: 'overlay-embedder',
      env: { ...process.env, OVERLAY_MODELS_DIR: this.modelsDir }
    })
    worker.on('message', (msg: WorkerResponse) => this.onMessage(msg))
    worker.on('exit', (code) => {
      if (this.worker !== worker) return
      this.worker = null
      this.ready = null
      if (!this.disposed)
        log.warn(`Embedder worker exited (code ${code}); will restart on next request`)
      this.rejectAll(new Error(`Embedder worker exited (code ${code})`))
    })
    this.worker = worker
    const ready = this.send(worker, 'load', '', LOAD_TIMEOUT_MS).then(() => worker)
    ready.catch(() => {
      if (this.ready === ready) this.killWorker()
    })
    this.ready = ready
    return ready
  }

  private async request(
    kind: 'image' | 'text',
    payload: WorkerRequest['payload']
  ): Promise<Float32Array> {
    if (this.disposed) throw new Error('Embedder disposed')
    const worker = await this.ensureReady()
    return this.send(worker, kind, payload, REQUEST_TIMEOUT_MS)
  }

  private send(
    worker: UtilityProcess,
    kind: WorkerRequest['kind'],
    payload: WorkerRequest['payload'],
    timeoutMs: number
  ): Promise<Float32Array> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Embedder ${kind} request ${id} timed out after ${timeoutMs} ms`))
        // A hung worker won't recover on its own: kill it so the next request restarts it.
        if (this.worker === worker) {
          log.warn(`Embedder ${kind} request timed out; restarting worker`)
          this.killWorker()
          this.rejectAll(new Error('Embedder worker restarted after a timeout'))
        }
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      worker.postMessage({ id, kind, payload } satisfies WorkerRequest)
    })
  }

  private onMessage(msg: WorkerResponse): void {
    const p = this.pending.get(msg.id)
    if (!p) return
    this.pending.delete(msg.id)
    clearTimeout(p.timer)
    if (msg.ok) p.resolve(Float32Array.from(msg.vector))
    else p.reject(new Error(msg.error))
  }

  private rejectAll(err: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(err)
    }
    this.pending.clear()
  }
}

let instance: Embedder | null = null

/** Lazy singleton; models are cached under userData/models. */
export function getEmbedder(): Embedder {
  if (!instance) instance = new WorkerEmbedder(join(app.getPath('userData'), 'models'))
  return instance
}

/** Disposes the singleton if it was ever created; never spawns a worker. */
export function disposeEmbedder(): void {
  instance?.dispose()
  instance = null
}
