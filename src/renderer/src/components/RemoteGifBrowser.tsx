import {
  ActionIcon,
  Box,
  Button,
  Center,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  UnstyledButton
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { IconSearch, IconX } from '@tabler/icons-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { GifProviderId, RemoteGif } from '../../../shared/types'
import { overlayGlassInputStyles, overlayGlassPanelStyle } from '../theme/glass'

const SEARCH_DEBOUNCE_MS = 400
// Matches GifGrid's column count and gap.
const COLUMNS = [0, 1, 2, 3]
const GRID_GAP = '24px'

interface RemoteGifBrowserProps {
  /** Mount with `key={provider}` so results of two providers can never mix. */
  provider: GifProviderId
  maxWidth: number
}

export function RemoteGifBrowser({ provider, maxWidth }: RemoteGifBrowserProps): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<RemoteGif[]>([])
  const [next, setNext] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [missingKey, setMissingKey] = useState(false)
  // Only the response to the latest request (or query change) is applied.
  const requestRef = useRef(0)
  const sendingRef = useRef(false)
  const search = query.trim()

  const load = useCallback(
    async (q: string, cursor: string | null): Promise<void> => {
      const request = ++requestRef.current
      setLoading(true)
      setError(null)
      setMissingKey(false)
      try {
        const page = q
          ? await window.api.remote.search(q, cursor)
          : await window.api.remote.trending(cursor)
        if (request !== requestRef.current) return
        setItems((current) => (cursor === null ? page.items : [...current, ...page.items]))
        setNext(page.next)
      } catch (err) {
        if (request !== requestRef.current) return
        // A failed "load more" keeps what is already shown and can be retried.
        if (cursor === null) setItems([])
        setError(err instanceof Error ? err.message : String(err))
        // Ask main rather than matching the error text, which may change.
        window.api.remote
          .hasKey(provider)
          .then((has) => {
            if (request === requestRef.current) setMissingKey(!has)
          })
          .catch((e) => console.error('Failed to check API key:', e))
      } finally {
        if (request === requestRef.current) setLoading(false)
      }
    },
    [provider]
  )

  useEffect(() => {
    requestRef.current++
    setNext(null)
    setError(null)
    setLoading(true)
    // Trending (empty query) loads at once; typing is debounced for the rate limit.
    const timer = setTimeout(() => load(search, null), search ? SEARCH_DEBOUNCE_MS : 0)
    return () => clearTimeout(timer)
  }, [search, load])

  const handleSend = async (gif: RemoteGif): Promise<void> => {
    if (sendingRef.current) return
    sendingRef.current = true
    try {
      const result = await window.api.remote.send(gif)
      if (!result.success) {
        throw new Error(result.error || 'Nieznany błąd')
      }
      window.api.overlay.close()
    } catch (err) {
      console.error('Failed to send remote GIF:', err)
      notifications.show({
        color: 'red',
        title: 'Nie udało się wysłać GIF-a',
        message: err instanceof Error ? err.message : String(err),
        autoClose: 5000
      })
    } finally {
      sendingRef.current = false
    }
  }

  return (
    <>
      <Paper
        p="md"
        style={{ ...overlayGlassPanelStyle, borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}
      >
        <Box style={{ maxWidth, margin: '0 auto' }}>
          <TextInput
            size="lg"
            styles={overlayGlassInputStyles}
            placeholder={provider === 'klipy' ? 'Search KLIPY' : 'Search GIPHY'}
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
            maxLength={50}
            autoFocus
            leftSection={<IconSearch size={20} />}
            rightSection={
              query && (
                <ActionIcon size="sm" onClick={() => setQuery('')} variant="transparent">
                  <IconX size={16} />
                </ActionIcon>
              )
            }
          />
        </Box>
      </Paper>

      <Box style={{ flex: 1, overflow: 'auto', ...overlayGlassPanelStyle }}>
        <Stack gap="md" p="md" style={{ maxWidth, margin: '0 auto' }}>
          {/* Same layout as the local GifGrid: 4 columns, filled left to right in result order. */}
          <Box style={{ display: 'flex', gap: GRID_GAP, alignItems: 'flex-start' }}>
            {COLUMNS.map((column) => (
              <Stack key={column} gap={GRID_GAP} style={{ flex: 1, minWidth: 0 }}>
                {items.map((gif, index) =>
                  index % COLUMNS.length !== column ? null : (
                    <UnstyledButton
                      // Providers may repeat an id across pages; the list is append-only.
                      key={`${index}-${gif.id}`}
                      onClick={() => handleSend(gif)}
                      aria-label={gif.title || 'GIF'}
                      title={gif.title}
                    >
                      <img
                        src={gif.previewUrl}
                        alt={gif.title}
                        loading="lazy"
                        width={gif.previewWidth || undefined}
                        height={gif.previewHeight || undefined}
                        style={{
                          display: 'block',
                          width: '100%',
                          height: 'auto',
                          aspectRatio:
                            gif.previewWidth && gif.previewHeight
                              ? `${gif.previewWidth} / ${gif.previewHeight}`
                              : undefined,
                          borderRadius: 'var(--mantine-radius-md)'
                        }}
                      />
                    </UnstyledButton>
                  )
                )}
              </Stack>
            ))}
          </Box>

          {error && (
            <Stack gap={4} align="center">
              <Text c="red">{error}</Text>
              {missingKey && (
                <Text size="sm" c="dimmed">
                  Przejdź do Ustawień w głównym oknie aplikacji.
                </Text>
              )}
            </Stack>
          )}
          {loading && (
            <Center>
              <Loader />
            </Center>
          )}
          {!loading && !error && items.length === 0 && (
            <Text c="dimmed" ta="center">
              Brak wyników.
            </Text>
          )}
          {next !== null && (
            <Center>
              <Button variant="light" onClick={() => load(search, next)} disabled={loading}>
                Pokaż więcej
              </Button>
            </Center>
          )}
        </Stack>
      </Box>

      {provider === 'giphy' && (
        <Paper p="xs" style={overlayGlassPanelStyle}>
          <Text fw={700} ta="center">
            Powered By GIPHY
          </Text>
        </Paper>
      )}
    </>
  )
}
