import { describe, expect, it } from 'vitest'
import { assertPublicUrl, isBlockedAddress } from './netGuard'

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'fd12:3456::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    'not-an-ip'
  ])('blocks %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(true)
  })

  it.each([
    '8.8.8.8',
    '172.32.0.1',
    '151.101.1.1',
    '2606:4700::1111',
    '::ffff:8.8.8.8'
  ])('allows %s', (ip) => {
    expect(isBlockedAddress(ip)).toBe(false)
  })
})

describe('assertPublicUrl', () => {
  const lookup = (addrs: string[]) => async () => addrs.map((address) => ({ address }))

  it('rejects non-http schemes', async () => {
    await expect(assertPublicUrl('file:///etc/passwd', lookup(['8.8.8.8']))).rejects.toThrow()
  })

  it('rejects if any resolved address is private', async () => {
    await expect(
      assertPublicUrl('https://x.test/a.gif', lookup(['8.8.8.8', '10.0.0.1']))
    ).rejects.toThrow()
  })

  it('rejects private IP literals without lookup', async () => {
    await expect(assertPublicUrl('http://[::1]/a', lookup([]))).rejects.toThrow()
  })

  it('accepts a public host', async () => {
    const url = await assertPublicUrl('https://x.test/a.gif', lookup(['8.8.8.8']))
    expect(url.hostname).toBe('x.test')
  })
})
