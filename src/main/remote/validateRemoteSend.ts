import type { GifProviderId, RemoteGif } from '../../shared/types'
import { isAllowedMediaUrl } from './GifProvider'

/**
 * Checks a GIF the renderer asks to send, before its URL reaches the clipboard. Returns the
 * message to show the user, or null when it may be sent.
 */
export function validateRemoteSend(gif: RemoteGif, activeProvider: GifProviderId): string | null {
  if (gif.provider !== activeProvider) {
    return 'Ten GIF pochodzi z innego źródła niż wybrane w Ustawieniach.'
  }
  if (!isAllowedMediaUrl(gif.provider, gif.url)) {
    return 'Nieprawidłowy adres GIF-a — nie skopiowano.'
  }
  return null
}
