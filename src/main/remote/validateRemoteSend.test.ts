import { describe, expect, it } from 'vitest'
import type { GifProviderId, RemoteGif } from '../../shared/types'
import { validateRemoteSend } from './validateRemoteSend'

function gif(provider: GifProviderId, url: string): RemoteGif {
  return {
    provider,
    id: '1',
    title: 'cat',
    previewUrl: url,
    previewWidth: 100,
    previewHeight: 100,
    url
  }
}

const WRONG_PROVIDER = 'Ten GIF pochodzi z innego źródła niż wybrane w Ustawieniach.'
const BAD_URL = 'Nieprawidłowy adres GIF-a — nie skopiowano.'

describe('validateRemoteSend', () => {
  it('accepts a media URL of the active provider', () => {
    expect(validateRemoteSend(gif('klipy', 'https://static.klipy.com/a.gif'), 'klipy')).toBeNull()
    expect(validateRemoteSend(gif('giphy', 'https://media.giphy.com/a.gif'), 'giphy')).toBeNull()
  })

  it('rejects a GIF from the inactive provider', () => {
    expect(validateRemoteSend(gif('giphy', 'https://media.giphy.com/a.gif'), 'klipy')).toBe(
      WRONG_PROVIDER
    )
  })

  it.each([
    'file:///C:/Windows/win.ini',
    'http://169.254.169.254/latest/meta-data',
    'http://static.klipy.com/a.gif',
    'https://evil.com/klipy.com',
    'https://klipy.com.evil.com/a.gif',
    'https://media.giphy.com/a.gif',
    'https://static.klipy.com/a.gif\nfile:///etc/passwd',
    ''
  ])('rejects the forged or foreign URL %j', (url) => {
    expect(validateRemoteSend(gif('klipy', url), 'klipy')).toBe(BAD_URL)
  })
})
