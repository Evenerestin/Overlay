import type { GifKey } from '../../shared/types'

export interface AutoTagQueueDeps {
  /** Re-checked right before each job runs (consent / key may have changed since enqueue). */
  isAllowed: () => boolean
  run: (key: GifKey, signal: AbortSignal) => Promise<void>
  onError?: (key: GifKey, error: unknown) => void
}

/**
 * Sequential auto-tag jobs. `cancelAll()` bumps a generation so already-queued
 * jobs return early, and aborts the in-flight request.
 */
export class AutoTagQueue {
  private chain: Promise<void> = Promise.resolve()
  private generation = 0
  private inFlight: AbortController | null = null

  constructor(private deps: AutoTagQueueDeps) {}

  enqueue(key: GifKey): void {
    if (!this.deps.isAllowed()) return
    const gen = this.generation
    this.chain = this.chain.then(async () => {
      if (gen !== this.generation || !this.deps.isAllowed()) return
      const controller = new AbortController()
      this.inFlight = controller
      try {
        await this.deps.run(key, controller.signal)
      } catch (error) {
        if (!controller.signal.aborted) this.deps.onError?.(key, error)
      } finally {
        if (this.inFlight === controller) this.inFlight = null
      }
    })
  }

  cancelAll(): void {
    this.generation++
    this.inFlight?.abort()
    this.inFlight = null
  }

  /** Resolves once everything currently queued has settled (for tests). */
  idle(): Promise<void> {
    return this.chain
  }
}
