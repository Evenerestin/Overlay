import { describe, expect, it } from 'vitest'
import { isAllowedMediaUrl } from './GifProvider'

describe('isAllowedMediaUrl', () => {
  it.each([
    ['giphy', 'https://media.giphy.com/media/abc/giphy.gif'],
    ['giphy', 'https://giphy.com/a.gif'],
    ['giphy', 'https://media0.giphy.com:443/a.gif?cid=1'],
    ['klipy', 'https://static.klipy.com/ii/abc.gif'],
    ['klipy', 'https://klipy.com/a.gif']
  ] as const)('accepts %s %s', (provider, url) => {
    expect(isAllowedMediaUrl(provider, url)).toBe(true)
  })

  it.each([
    'http://media.giphy.com/a.gif',
    'file:///C:/giphy.com/a.gif',
    'https://giphy.com.evil.com/a.gif',
    'https://evil.com/giphy.com',
    'https://evilgiphy.com/a.gif',
    'https://user@media.giphy.com/a.gif',
    'https://user:pass@media.giphy.com/a.gif',
    'https://media.giphy.com:8443/a.gif',
    'https://media.giphy.com\\@evil.com/a.gif',
    'https://media.giphy.com/a.gif\nhttps://evil.com',
    ' https://media.giphy.com/a.gif',
    'https:media.giphy.com/a.gif',
    'http://169.254.169.254/latest',
    'https://static.klipy.com/a.gif',
    'not a url',
    ''
  ])('rejects %j for giphy', (url) => {
    expect(isAllowedMediaUrl('giphy', url)).toBe(false)
  })
})
