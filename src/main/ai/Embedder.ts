import { join } from 'node:path'
import { app, type UtilityProcess, utilityProcess } from 'electron'
import log from '../logger'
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

const REQUEST_TIMEOUT_MS = 60_000

type Pending = {
  resolve: (v: Float32Array) => void
  reject: (e: Error) => void
  timer: NodeJS.Timeout
}

export class WorkerEmbedder implements Embedder {
  readonly modelId = 'Xenova/clip-vit-base-patch32'
  readonly dim = 512

  private worker: UtilityProcess | null = null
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
    this.rejectAll(new Error('Embedder disposed'))
    this.worker?.kill()
    this.worker = null
  }

  private ensureWorker(): UtilityProcess {
    if (this.worker) return this.worker
    const worker = utilityProcess.fork(join(__dirname, 'embedderWorker.js'), [], {
      serviceName: 'overlay-embedder',
      env: { ...process.env, OVERLAY_MODELS_DIR: this.modelsDir }
    })
    worker.on('message', (msg: WorkerResponse) => this.onMessage(msg))
    worker.on('exit', (code) => {
      if (this.worker === worker) this.worker = null
      if (!this.disposed)
        log.warn(`Embedder worker exited (code ${code}); will restart on next request`)
      this.rejectAll(new Error(`Embedder worker exited (code ${code})`))
    })
    this.worker = worker
    return worker
  }

  private request(
    kind: WorkerRequest['kind'],
    payload: WorkerRequest['payload']
  ): Promise<Float32Array> {
    if (this.disposed) return Promise.reject(new Error('Embedder disposed'))
    const worker = this.ensureWorker()
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Embedder request ${id} timed out after ${REQUEST_TIMEOUT_MS} ms`))
      }, REQUEST_TIMEOUT_MS)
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
