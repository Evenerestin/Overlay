import {
  ActionIcon,
  Box,
  Chip,
  Flex,
  Group,
  MantineProvider,
  Paper,
  ScrollArea,
  Tabs,
  Text,
  TextInput
} from '@mantine/core'
import { ModalsProvider } from '@mantine/modals'
import { Notifications, notifications } from '@mantine/notifications'
import { IconInfoCircle, IconSearch, IconX } from '@tabler/icons-react'
import React, { useEffect, useRef, useState } from 'react'
import { FolderTreeNode, GifItem, GifProviderId, SYSTEM_FOLDERS } from '../../../shared/types'
import { GifGrid } from '../components/GifGrid'
import { RemoteGifBrowser } from '../components/RemoteGifBrowser'
import {
  overlayGlassInputStyles,
  overlayGlassPanelStyle,
  overlayWindowBackground
} from '../theme/glass'

const SYSTEM_FOLDER_CHIPS = Object.values(SYSTEM_FOLDERS)
const SYSTEM_FOLDER_IDS = new Set<string>(SYSTEM_FOLDER_CHIPS.map((folder) => folder.id))

// Not a real folder — selecting it re-sorts the "All GIFs" folder by usage
// instead of filtering to any particular folder.
const MOST_USED_ID = 'most-used'

/**
 * Shorter queries are not sent: image search needs whole words, so "c" or "ca" would
 * empty the grid while the user is still typing. The full library stays shown instead.
 */
const MIN_QUERY_LENGTH = 3

/** After this long hidden, the overlay opens with an empty search again. */
const SEARCH_RESET_AFTER_MS = 5 * 60 * 1000

const OVERLAY_FOLDER_CHIPS = [
  ...SYSTEM_FOLDER_CHIPS.filter((folder) => folder.id !== SYSTEM_FOLDERS.UNORGANIZED.id),
  { id: MOST_USED_ID, name: 'Most Used' }
]

export default function Overlay(): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedGifs, setSelectedGifs] = useState<string[]>([])
  const [folderId, setFolderId] = useState<string>(SYSTEM_FOLDERS.ALL.id)
  const [folders, setFolders] = useState<FolderTreeNode[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [availableTags, setAvailableTags] = useState<string[]>([])
  // Drives the fade/scale entrance. The overlay BrowserWindow is shown/hidden
  // repeatedly without ever remounting this component, so we can't rely on a
  // mount animation. Electron flips the page's visibility state on the
  // window's show()/hide() regardless of what triggered it, so we replay the
  // entrance whenever the page becomes visible and reset it when hidden — the
  // content starting at opacity 0 also hides the brief blank compositor frame
  // that a freshly-shown transparent window would otherwise flash.
  const [entered, setEntered] = useState(false)
  const [tab, setTab] = useState<'local' | 'remote'>('local')
  // Once opened, the provider tab stays mounted (hidden) until the overlay hides,
  // so switching back to it does not spend another request on the same results.
  const [remoteOpened, setRemoteOpened] = useState(false)
  // null until read, so the provider tab never shows a stale provider's name.
  const [provider, setProvider] = useState<GifProviderId | null>(null)

  useEffect(() => {
    let visible = true
    let hiddenAt: number | null = null
    const readProvider = (): void => {
      window.api.system
        .getSettings()
        .then((settings) => {
          if (visible) setProvider(settings.gifProvider)
        })
        .catch((error) => console.error('Failed to load settings:', error))
    }
    readProvider()
    const unsubscribe = window.api.overlay.onVisibilityChange((shown) => {
      visible = shown
      if (shown) {
        if (hiddenAt !== null && Date.now() - hiddenAt >= SEARCH_RESET_AFTER_MS) {
          setSearchQuery('')
        }
        hiddenAt = null
        readProvider()
      } else {
        // Reset on hide rather than on show, so the old tab never flashes.
        hiddenAt = Date.now()
        setTab('local')
        setRemoteOpened(false)
        setProvider(null)
      }
    })
    return () => {
      visible = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    let raf = 0
    const enter = (): void => {
      cancelAnimationFrame(raf)
      // Double rAF: paint the pre-enter (hidden) state for one frame first so
      // the transition actually runs instead of being collapsed into the show.
      raf = requestAnimationFrame(() => {
        raf = requestAnimationFrame(() => setEntered(true))
      })
    }
    const onVisibility = (): void => {
      if (document.visibilityState === 'visible') enter()
      else setEntered(false)
    }
    document.addEventListener('visibilitychange', onVisibility)
    if (document.visibilityState === 'visible') enter()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      cancelAnimationFrame(raf)
    }
  }, [])

  const handleCloseOverlay = (): void => {
    window.api.overlay.close()
  }

  useEffect(() => {
    // Mantine's base stylesheet sets an opaque body background; this window
    // is created with transparent: true, so the renderer must match or the
    // desktop behind it never shows through.
    document.documentElement.style.background = 'transparent'
    document.body.style.background = 'transparent'
  }, [])

  useEffect(() => {
    window.api.folders
      .getTree()
      .then(setFolders)
      .catch((error) => console.error('Failed to load folders:', error))
    window.api.search
      .getSuggestedTags('')
      .then(setAvailableTags)
      .catch((error) => console.error('Failed to load tags:', error))
  }, [])

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        window.api.overlay.close()
      }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [])

  // A double-click naturally dispatches two 'click' events plus a
  // 'dblclick' event, and both onGifClick and onGifDoubleClick land here —
  // without this guard, one user interaction could fire send-gif 2-3 times,
  // racing multiple auto-paste attempts against each other.
  const sendingRef = useRef(false)

  const handleGifClick = async (gif: GifItem): Promise<void> => {
    if (sendingRef.current) return
    sendingRef.current = true
    setSelectedGifs([gif.id])
    try {
      const result = await window.api.gifs.send(gif.id)
      if (!result.success) {
        throw new Error(result.error || 'Unknown error')
      }
      window.api.overlay.close()
    } catch (error) {
      console.error('Failed to send GIF:', error)
      notifications.show({
        color: 'red',
        title: 'Failed to send GIF',
        message: String(error),
        autoClose: 5000
      })
    } finally {
      sendingRef.current = false
    }
  }

  // Matches the GifGrid cap below, so the search bar's content lines up with
  // the grid's width instead of stretching across the full overlay window.
  const CONTENT_MAX_WIDTH = 1400
  const gridQuery = searchQuery.trim().length < MIN_QUERY_LENGTH ? '' : searchQuery

  const glassPanelStyle = overlayGlassPanelStyle
  const glassInputStyles = overlayGlassInputStyles

  return (
    // Forced dark scheme regardless of the OS/app theme: the glass panels
    // above are always a dark tint, and Mantine's default text/icon colors
    // in light mode would be near-black and unreadable against them.
    <MantineProvider forceColorScheme="dark">
      <ModalsProvider>
        <Notifications position="top-center" limit={2} />
        <Box
          style={{
            width: '100vw',
            height: '100vh',
            display: 'flex',
            flexDirection: 'column',
            background: overlayWindowBackground,
            opacity: entered ? 1 : 0,
            transform: entered ? 'translateY(0) scale(1)' : 'translateY(-6px) scale(0.995)',
            transition: 'opacity 170ms ease-out, transform 170ms ease-out',
            transformOrigin: 'top center',
            willChange: 'opacity, transform'
          }}
        >
          <Paper p="xs" style={glassPanelStyle}>
            <Flex gap="md" align="center" style={{ maxWidth: CONTENT_MAX_WIDTH, margin: '0 auto' }}>
              <Tabs
                style={{ flex: 1 }}
                value={tab}
                onChange={(value) => {
                  const next = value === 'remote' ? 'remote' : 'local'
                  if (next === 'remote') setRemoteOpened(true)
                  setTab(next)
                }}
              >
                <Tabs.List>
                  <Tabs.Tab value="local">Moje GIF-y</Tabs.Tab>
                  {provider && <Tabs.Tab value="remote">{provider.toUpperCase()}</Tabs.Tab>}
                </Tabs.List>
              </Tabs>
              <ActionIcon color="red" variant="filled" onClick={handleCloseOverlay} size="lg">
                <IconX size={24} />
              </ActionIcon>
            </Flex>
          </Paper>

          {provider && remoteOpened && (
            <Box
              style={{
                display: tab === 'remote' ? 'flex' : 'none',
                flexDirection: 'column',
                flex: 1,
                minHeight: 0
              }}
            >
              <RemoteGifBrowser key={provider} provider={provider} maxWidth={CONTENT_MAX_WIDTH} />
            </Box>
          )}
          {tab === 'remote' && provider ? null : (
            <>
              <Paper
                p="md"
                style={{ ...glassPanelStyle, borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}
              >
                <Flex
                  gap="md"
                  align="center"
                  style={{ maxWidth: CONTENT_MAX_WIDTH, margin: '0 auto' }}
                >
                  <TextInput
                    size="lg"
                    style={{ flex: 1 }}
                    styles={glassInputStyles}
                    placeholder="Search GIFs... (Ctrl+Shift+Space to close)"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.currentTarget.value)}
                    autoFocus
                    leftSection={<IconSearch size={20} />}
                    rightSection={
                      searchQuery && (
                        <ActionIcon
                          size="sm"
                          onClick={() => setSearchQuery('')}
                          variant="transparent"
                        >
                          <IconX size={16} />
                        </ActionIcon>
                      )
                    }
                  />
                </Flex>
              </Paper>

              {/* Folder / tag filters */}
              <Paper
                p="xs"
                style={{ ...glassPanelStyle, borderBottom: '1px solid rgba(255, 255, 255, 0.08)' }}
              >
                <Box style={{ maxWidth: CONTENT_MAX_WIDTH, margin: '0 auto' }}>
                  <ScrollArea type="auto" scrollbarSize={6} offsetScrollbars>
                    <Chip.Group multiple={false} value={folderId} onChange={setFolderId}>
                      <Group gap="xs" wrap="nowrap">
                        {OVERLAY_FOLDER_CHIPS.map((folder) => (
                          <Chip key={folder.id} value={folder.id} size="xs" variant="light">
                            {folder.name}
                          </Chip>
                        ))}
                        {folders
                          // The four system folders (all/favorites/recent/unorganized)
                          // are real rows in the folders table (seeded by schema.ts),
                          // so getTree() already includes them — skip re-rendering
                          // the ones already covered by SYSTEM_FOLDER_CHIPS above.
                          .filter((node) => !SYSTEM_FOLDER_IDS.has(node.folder.id))
                          .map((node) => (
                            <Chip
                              key={node.folder.id}
                              value={node.folder.id}
                              size="xs"
                              variant="light"
                            >
                              {node.folder.name}
                            </Chip>
                          ))}
                      </Group>
                    </Chip.Group>
                  </ScrollArea>
                  {availableTags.length > 0 && (
                    <ScrollArea type="auto" scrollbarSize={6} offsetScrollbars mt="xs">
                      <Chip.Group multiple value={selectedTags} onChange={setSelectedTags}>
                        <Group gap="xs" wrap="nowrap">
                          {availableTags.map((tag) => (
                            <Chip key={tag} value={tag} size="xs" variant="filled" color="grape">
                              {tag}
                            </Chip>
                          ))}
                        </Group>
                      </Chip.Group>
                    </ScrollArea>
                  )}
                </Box>
              </Paper>

              {/* Overlay GIF Grid */}
              <Box style={{ flex: 1, overflow: 'auto', ...glassPanelStyle }}>
                {/* GifGrid's columns stretch to fill their container's full width,
                which looks absurdly spread out on ultrawide monitors — cap and
                center the content instead of letting it span the whole window. */}
                <Box style={{ maxWidth: CONTENT_MAX_WIDTH, height: '100%', margin: '0 auto' }}>
                  <GifGrid
                    folderId={folderId === MOST_USED_ID ? SYSTEM_FOLDERS.ALL.id : folderId}
                    searchQuery={gridQuery}
                    // While searching, keep the search's best-match-first order.
                    sortBy={
                      gridQuery.trim()
                        ? 'relevance'
                        : folderId === MOST_USED_ID
                          ? 'usage'
                          : 'recent'
                    }
                    viewMode="grid"
                    onGifClick={handleGifClick}
                    onGifDoubleClick={handleGifClick}
                    selectedGifs={selectedGifs}
                    onSelectionChange={setSelectedGifs}
                    includeTags={selectedTags}
                  />
                </Box>
              </Box>
            </>
          )}

          {/* Overlay hint */}
          <Paper p="xs" style={glassPanelStyle}>
            <Group gap="xs" justify="center">
              <IconInfoCircle size={14} />
              <Text size="sm">
                Click a GIF to send to Discord • ESC or Ctrl+Shift+Space to close
              </Text>
            </Group>
          </Paper>
        </Box>
      </ModalsProvider>
    </MantineProvider>
  )
}
