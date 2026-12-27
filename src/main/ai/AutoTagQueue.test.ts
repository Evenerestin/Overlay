import { describe, expect, it, vi } from 'vitest'
import { AutoTagQueue } from './AutoTagQueue'

const key = { id: 'g1', type: 'local' as const }
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('AutoTagQueue', () => {
  it('runs queued jobs sequentially while allowed', async () => {
    const run = vi.fn().mockResolvedValue(undefined)
    const q = new AutoTagQueue({ isAllowed: () => true, run })
    q.enqueue(key)
    q.enqueue({ id: 'g2', type: 'bookmark' })
    await q.idle()
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('disable while queued → nothing sent', async () => {
    let allowed = true
    const run = vi.fn().mockResolvedValue(undefined)
    const q = new AutoTagQueue({ isAllowed: () => allowed, run })
    q.enqueue(key)
    allowed = false
    await q.idle()
    expect(run).not.toHaveBeenCalled()
  })

  it('cancelAll drops stale queued jobs even if allowed again', async () => {
    const run = vi.fn().mockResolvedValue(undefined)
    const q = new AutoTagQueue({ isAllowed: () => true, run })
    q.enqueue(key)
    q.cancelAll()
    await q.idle()
    expect(run).not.toHaveBeenCalled()
  })

  it('disable while in flight → abort called', async () => {
    let signal: AbortSignal | undefined
    const run = vi.fn((_k, s: AbortSignal) => {
      signal = s
      return new Promise<void>((_res, rej) =>
        s.addEventListener('abort', () => rej(new Error('aborted')))
      )
    })
    const onError = vi.fn()
    const q = new AutoTagQueue({ isAllowed: () => true, run, onError })
    q.enqueue(key)
    await flush()
    expect(signal?.aborted).toBe(false)
    q.cancelAll()
    await q.idle()
    expect(signal?.aborted).toBe(true)
    expect(onError).not.toHaveBeenCalled()
  })

  it('reports errors without breaking the chain', async () => {
    const run = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined)
    const onError = vi.fn()
    const q = new AutoTagQueue({ isAllowed: () => true, run, onError })
    q.enqueue(key)
    q.enqueue(key)
    await q.idle()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(run).toHaveBeenCalledTimes(2)
  })
})
