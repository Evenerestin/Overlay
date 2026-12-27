import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Loader,
  Menu,
  Paper,
  Stack,
  Text
} from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import {
  IconCopy,
  IconFolderPlus,
  IconPhoto,
  IconSend,
  IconStar,
  IconStarFilled,
  IconTag,
  IconTrash
} from '@tabler/icons-react'
import React, { createContext, useCallback, useEffect, useRef, useState } from 'react'
import { GifItem } from '../../../shared/types'
import { formatDate, formatFileSize } from '../utils/format'
import { FolderPickerMenu } from './FolderPickerMenu'
import './GifGrid.css'
import { TagEditorModal } from './TagEditorModal'

// Shared between horizontal (column) and vertical (within-column) gaps so the
// grid reads as an even spacing in both directions, per Mantine's 4px scale.
const GRID_GAP = '24px'

export const GifGridContext = createContext<{
  folderId: string | null
  loadGifs: () => Promise<void>
  handleFavoriteToggle: (gifId: string, newIsFavorite: boolean) => void
  onTagClick?: (tag: string) => void
}>({ folderId: null, loadGifs: async () => undefined, handleFavoriteToggle: () => undefined })

interface GifGridProps {
  folderId: string | null
  searchQuery: string
  sortBy: 'relevance' | 'recent' | 'usage' | 'name' | 'size'
  viewMode: 'grid' | 'list'
  onGifClick: (gif: GifItem) => void
  onGifDoubleClick: (gif: GifItem) => void
  selectedGifs: string[]
  onSelectionChange: (gifIds: string[]) => void
  refreshToken?: number
  /** Gifs must have at least one of these tags (case-insensitive) to match. */
  includeTags?: string[]
  /** Called when the user clicks a tag badge on a GIF card, to filter by it. */
  onTagClick?: (tag: string) => void
}

export function GifGrid({
  folderId,
  searchQuery,
  sortBy,
  viewMode,
  onGifClick,
  onGifDoubleClick,
  selectedGifs,
  onSelectionChange,
  refreshToken,
  includeTags,
  onTagClick
}: GifGridProps) {
  const [gifs, setGifs] = useState<GifItem[]>([])
  const [loading, setLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)
  // Guards against out-of-order responses: if the folder/search/sort changes
  // again before an in-flight request resolves, a slower earlier request
  // (e.g. the initial "all" folder load) could otherwise resolve later and
  // overwrite the newer, correctly-filtered results with stale ones.
  const requestIdRef = useRef(0)

  // Reset synchronously during render (not in an effect) when the active
  // filter changes, so the previous folder's GIFs are never painted even for
  // one frame against the new folderId — effects run after paint, which is
  // what caused the old list to flash before the skeleton took over.
  const filterKey = `${folderId ?? ''}|${searchQuery}|${sortBy}|${(includeTags ?? []).join(',')}`
  const [lastFilterKey, setLastFilterKey] = useState(filterKey)
  if (filterKey !== lastFilterKey) {
    setLastFilterKey(filterKey)
    setGifs([])
    setLoading(true)
  }

  const handleFavoriteToggle = (gifId: string, newIsFavorite: boolean) => {
    setGifs((prevGifs) => {
      if (folderId === 'favorites' && !newIsFavorite) {
        return prevGifs.filter((g) => g.id !== gifId)
      } else {
        return prevGifs.map((g) => (g.id === gifId ? { ...g, isFavorite: newIsFavorite } : g))
      }
    })
  }

  const loadGifs = useCallback(async () => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    try {
      let items: GifItem[]
      if (folderId === 'all' || !folderId) {
        items = (await window.api.search.search({ query: searchQuery, sortBy })).items
      } else if (folderId === 'favorites') {
        items = (await window.api.search.search({ query: searchQuery, sortBy, isFavorite: true }))
          .items
      } else if (folderId === 'recent') {
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
        items = (
          await window.api.search.search({ query: searchQuery, sortBy, addedAfter: sevenDaysAgo })
        ).items
      } else if (folderId === 'unorganized') {
        items = (await window.api.search.search({ query: searchQuery, sortBy, noFolder: true }))
          .items
      } else {
        items = await window.api.gifs.getInFolder(folderId, true)
      }
      if (includeTags && includeTags.length > 0) {
        items = items.filter((gif) =>
          includeTags.some((tag) =>
            gif.tags.some((gifTag) => gifTag.toLowerCase() === tag.toLowerCase())
          )
        )
      }
      if (requestId !== requestIdRef.current) return
      setGifs(items)
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      console.error('Failed to load GIFs:', error)
      notifications.show({
        color: 'red',
        title: 'Failed to load GIFs',
        message: String(error)
      })
    } finally {
      if (requestId === requestIdRef.current) setLoading(false)
    }
  }, [folderId, searchQuery, sortBy, refreshToken, includeTags])

  useEffect(() => {
    loadGifs()
  }, [loadGifs])

  const handleDrop = async (files: File[]) => {
    const failures: string[] = []
    for (const file of files) {
      try {
        const arrayBuffer = await file.arrayBuffer()
        const buffer = Array.from(new Uint8Array(arrayBuffer))
        await window.api.gifs.addLocal({
          fileName: file.name,
          fileData: buffer,
          folderId
        })
      } catch (error) {
        console.error('Failed to add GIF:', error)
        failures.push(file.name)
      }
    }
    if (failures.length > 0) {
      notifications.show({
        color: 'red',
        title: `Failed to add ${failures.length} file(s)`,
        message: failures.join(', ')
      })
    }
    await loadGifs()
  }

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    window.api.overlay.suppressAutoHide(false)
    const files = Array.from(e.target.files || [])
    if (files.length > 0) {
      await handleDrop(files)
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleOpenFilePicker = (): void => {
    // The overlay window hides itself on blur; opening the native file
    // dialog steals focus, so suppress that until the dialog closes.
    window.api.overlay.suppressAutoHide(true)
    fileInputRef.current?.click()
  }

  const handleGifClick = (gif: GifItem, event: React.MouseEvent) => {
    if (event.ctrlKey || event.metaKey) {
      const next = selectedGifs.includes(gif.id)
        ? selectedGifs.filter((id) => id !== gif.id)
        : [...selectedGifs, gif.id]
      onSelectionChange(next)
      return
    }
    if (event.shiftKey && selectedGifs.length > 0) {
      const lastId = selectedGifs[selectedGifs.length - 1]
      const lastIndex = gifs.findIndex((g) => g.id === lastId)
      const clickedIndex = gifs.findIndex((g) => g.id === gif.id)
      if (lastIndex !== -1 && clickedIndex !== -1) {
        const [start, end] =
          lastIndex < clickedIndex ? [lastIndex, clickedIndex] : [clickedIndex, lastIndex]
        onSelectionChange(gifs.slice(start, end + 1).map((g) => g.id))
        return
      }
    }
    onGifClick(gif)
  }

  const handleGifDoubleClick = (gif: GifItem) => {
    onGifDoubleClick(gif)
  }

  if (loading) {
    return (
      <Stack align="center" justify="center" style={{ flex: 1, padding: '32px', height: '100%' }}>
        <Loader size="xl" />
      </Stack>
    )
  }

  return (
    <GifGridContext.Provider value={{ folderId, loadGifs, handleFavoriteToggle, onTagClick }}>
      <Box
        style={{
          position: 'relative',
          flex: 1,
          minHeight: 300,
          height: '100%',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <Dropzone
          onDrop={handleDrop}
          multiple
          accept={{ 'image/gif': ['.gif'] }}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 1,
            borderRadius: 0,
            // Dropzone ships its own opaque default background (white/dark
            // depending on color scheme) and a dashed border — override both
            // so the panel behind it isn't hidden and it doesn't look like a
            // permanent "drop files here" placeholder.
            backgroundColor: 'transparent',
            border: 'none',
            height: '100%',
            width: '100%',
            pointerEvents: 'auto',
            display: 'flex',
            flexDirection: 'column'
          }}
          activateOnClick={false}
        >
          {gifs.length === 0 ? (
            <Stack
              align="center"
              justify="center"
              style={{
                flex: 1,
                height: '100%',
                width: '100%',
                padding: '32px',
                justifyContent: 'center',
                alignItems: 'center',
                position: 'relative',
                zIndex: 10
              }}
            >
              <IconPhoto size={64} stroke={1} />
              <Text size="xl" fw={500}>
                No GIFs found
              </Text>
              {searchQuery.trim() ? (
                // Image search understands whole words; only text (tags, descriptions)
                // matches word fragments.
                <Text size="sm" c="dimmed" ta="center">
                  Try a whole English word, e.g. <b>cat</b> or <b>heart</b>.
                  <br />
                  Add tags or descriptions to find GIFs by parts of words.
                </Text>
              ) : (
                <>
                  <Text size="sm" c="dimmed">
                    Try adjusting your search or add some GIFs to your library
                  </Text>
                  <Button
                    style={{ pointerEvents: 'auto', position: 'relative', zIndex: 20 }}
                    onClick={handleOpenFilePicker}
                  >
                    Select files
                  </Button>
                </>
              )}
              <input
                type="file"
                accept="image/gif"
                multiple
                style={{ display: 'none' }}
                onChange={handleSelectFiles}
                ref={fileInputRef}
              />
            </Stack>
          ) : viewMode === 'list' ? (
            <Box
              p="md"
              style={{ flex: 1, width: '100%', height: '100%', position: 'relative', zIndex: 10 }}
            >
              <Stack gap="xs">
                {gifs.map((gif) => (
                  <GifCard
                    key={gif.id}
                    gif={gif}
                    isSelected={selectedGifs.includes(gif.id)}
                    viewMode={viewMode}
                    onClick={(e) => handleGifClick(gif, e)}
                    onDoubleClick={() => handleGifDoubleClick(gif)}
                  />
                ))}
              </Stack>
            </Box>
          ) : (
            <Box
              p="md"
              style={{ flex: 1, width: '100%', height: '100%', position: 'relative', zIndex: 10 }}
            >
              <Box style={{ display: 'flex', gap: GRID_GAP, width: '100%', height: '100%' }}>
                {[0, 1, 2, 3].map((colIdx) => (
                  <Stack key={colIdx} gap={GRID_GAP} style={{ flex: 1 }}>
                    {gifs
                      .filter((_, i) => i % 4 === colIdx)
                      .map((gif) => (
                        <GifCard
                          key={gif.id}
                          gif={gif}
                          isSelected={selectedGifs.includes(gif.id)}
                          viewMode={viewMode}
                          onClick={(e) => handleGifClick(gif, e)}
                          onDoubleClick={() => handleGifDoubleClick(gif)}
                        />
                      ))}
                  </Stack>
                ))}
              </Box>
            </Box>
          )}
        </Dropzone>
      </Box>
    </GifGridContext.Provider>
  )
}

interface GifCardProps {
  gif: GifItem
  isSelected: boolean
  viewMode: 'grid' | 'list'
  onClick: (event: React.MouseEvent) => void
  onDoubleClick: () => void
}

function GifCard({ gif, isSelected, viewMode, onClick, onDoubleClick }: GifCardProps) {
  const [isFavorite, setIsFavorite] = useState(gif.isFavorite)
  useEffect(() => {
    setIsFavorite(gif.isFavorite)
  }, [gif.isFavorite])
  const { loadGifs, handleFavoriteToggle, onTagClick } = React.useContext(GifGridContext)
  const handleToggleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const newFav = !isFavorite

    await window.api.gifs.toggleFavorite(gif.id, gif.type)

    setIsFavorite(newFav)
    handleFavoriteToggle(gif.id, newFav)

    if (typeof loadGifs === 'function') {
      await loadGifs()
    }
  }
  const [opened, setOpened] = useState(false)
  const [anchorEl, setAnchorEl] = useState<{ x: number; y: number } | null>(null)

  const handleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault()
    setAnchorEl({ x: e.clientX, y: e.clientY })
    setOpened(true)
  }

  const getThumbnailUrl = (): string => {
    switch (gif.type) {
      case 'local': {
        const normalizedPath = gif.thumbnailPath.replace(/\\/g, '/')

        if (!/^[a-zA-Z]:\//.test(normalizedPath)) {
          console.error('Invalid path format:', normalizedPath)
          console.error('Original path:', gif.thumbnailPath)
        }
        const url = `local-file:///${normalizedPath}`

        return url
      }
      case 'bookmark': {
        return gif.thumbnailUrl || gif.url
      }
    }
  }

  const thumbnailUrl = getThumbnailUrl()
  let gifUrl = ''
  if (gif.type === 'local') {
    const thumbPath = gif.thumbnailPath.replace(/\\/g, '/')
    const gifPath = thumbPath.replace(/\/thumbnails\//, '/gifs/').replace(/\.[^.]+$/, '.gif')
    gifUrl = `local-file:///${gifPath}`
  } else {
    gifUrl = gif.url
  }

  const [hovered, setHovered] = useState(false)
  const [showGif, setShowGif] = useState(false)

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined
    if (hovered) {
      timeout = setTimeout(() => setShowGif(true), 150)
    } else {
      setShowGif(false)
    }
    return () => clearTimeout(timeout)
  }, [hovered])

  if (viewMode === 'list') {
    const metaParts: string[] = []
    if (gif.type === 'local') {
      metaParts.push(formatFileSize(gif.fileSize), `${gif.width} × ${gif.height}`)
    } else {
      metaParts.push(gif.source)
    }
    metaParts.push(`${gif.timesUsed}× used`, formatDate(gif.dateAdded))

    return (
      <>
        <Paper
          component="div"
          withBorder
          radius="md"
          className={isSelected ? 'gif-row selected' : 'gif-row'}
          style={{ pointerEvents: 'auto', cursor: 'pointer' }}
          onClick={onClick}
          onDoubleClick={onDoubleClick}
          onContextMenu={handleContextMenu}
          onMouseEnter={() => setHovered(true)}
          onMouseLeave={() => setHovered(false)}
        >
          <Group gap="sm" wrap="nowrap" p="xs">
            <img
              src={showGif ? gifUrl : thumbnailUrl}
              alt={gif.title || 'GIF'}
              style={{
                width: 56,
                height: 56,
                objectFit: 'cover',
                borderRadius: 'var(--mantine-radius-sm)',
                flexShrink: 0
              }}
              draggable={false}
            />
            <Box style={{ flex: 1, minWidth: 0 }}>
              <Text size="sm" fw={500} truncate>
                {gif.title || 'Untitled'}
              </Text>
              {gif.tags.length > 0 && (
                <Group gap={4} mt={2}>
                  {gif.tags.slice(0, 4).map((tag) => (
                    <Badge
                      key={tag}
                      size="xs"
                      variant="light"
                      color="gray"
                      style={onTagClick ? { cursor: 'pointer' } : undefined}
                      onClick={
                        onTagClick
                          ? (e) => {
                              e.stopPropagation()
                              onTagClick(tag)
                            }
                          : undefined
                      }
                    >
                      {tag}
                    </Badge>
                  ))}
                </Group>
              )}
            </Box>
            <Text size="xs" c="dimmed" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>
              {metaParts.join(' · ')}
            </Text>
            <ActionIcon
              variant="filled"
              color="dark"
              radius="sm"
              onClick={handleToggleFavorite}
              title={isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
              onMouseDown={(e) => e.stopPropagation()}
              style={{ flexShrink: 0 }}
            >
              {isFavorite ? <IconStarFilled color="orange" /> : <IconStar color="orange" />}
            </ActionIcon>
          </Group>
        </Paper>
        <GifContextMenu
          gif={gif}
          opened={opened}
          anchorEl={anchorEl}
          onClose={() => setOpened(false)}
        />
      </>
    )
  }

  return (
    <>
      <Paper
        component="div"
        withBorder
        radius="md"
        className={isSelected ? 'gif-card selected' : 'gif-card'}
        style={{
          pointerEvents: 'auto',
          position: 'relative',
          padding: 0,
          overflow: 'hidden',
          cursor: 'pointer'
        }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={handleContextMenu}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <img
          src={showGif ? gifUrl : thumbnailUrl}
          alt={gif.title || 'GIF'}
          style={{
            width: '100%',
            height: 'auto',
            display: 'block',
            transition: 'opacity 0.4s',
            opacity: 1,
            zIndex: 1
          }}
          draggable={false}
        />
        <ActionIcon
          variant="filled"
          color="dark"
          radius="sm"
          className="gif-card-fav"
          onClick={handleToggleFavorite}
          title={isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
          style={{
            pointerEvents: 'auto',
            position: 'absolute',
            top: 4,
            right: 4,
            zIndex: 3
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {isFavorite ? <IconStarFilled color="orange" /> : <IconStar color="orange" />}
        </ActionIcon>
      </Paper>
      <GifContextMenu
        gif={gif}
        opened={opened}
        anchorEl={anchorEl}
        onClose={() => setOpened(false)}
      />
    </>
  )
}

interface GifContextMenuProps {
  gif: GifItem
  opened: boolean
  anchorEl: { x: number; y: number } | null
  onClose: () => void
}

function GifContextMenu({ gif, opened, anchorEl, onClose }: GifContextMenuProps) {
  const { loadGifs } = React.useContext(GifGridContext)
  const [tagModalOpen, setTagModalOpen] = useState(false)

  const handleSend = async () => {
    await window.api.gifs.send(gif.id)
    onClose()
  }

  const handleCopyUrl = async () => {
    let url = ''
    if (gif.type === 'local') {
      url = `file://${gif.filePath}`
    } else if (gif.type === 'bookmark') {
      url = gif.url
    }
    await navigator.clipboard.writeText(url)
    onClose()
  }

  const handleToggleFavorite = async () => {
    await window.api.gifs.toggleFavorite(gif.id, gif.type)
    onClose()
  }

  const handleAssignToFolder = async (folderId: string) => {
    try {
      await window.api.gifs.assignToFolder(gif.id, folderId, gif.type)
      await loadGifs()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Failed to add GIF to folder',
        message: String(error)
      })
    }
    onClose()
  }

  const handleSaveTags = async (tags: string[]) => {
    if (gif.type === 'local') {
      await window.api.gifs.updateLocal(gif.id, { tags })
    } else {
      await window.api.gifs.updateBookmark(gif.id, { tags })
    }
    await loadGifs()
  }

  const handleDelete = () => {
    modals.openConfirmModal({
      title: 'Delete GIF',
      children: <Text size="sm">Are you sure you want to delete this GIF?</Text>,
      labels: { confirm: 'Delete', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        await window.api.gifs.delete(gif.id, gif.type)
        onClose()
      }
    })
  }

  return (
    <>
      <Menu opened={opened} onClose={onClose} withinPortal>
        <Menu.Target>
          <div
            style={{
              position: 'fixed',
              top: anchorEl?.y ?? 0,
              left: anchorEl?.x ?? 0,
              width: 0,
              height: 0
            }}
          />
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconSend size={16} />} onClick={handleSend}>
            Send to Discord
          </Menu.Item>
          <FolderPickerMenu onSelect={handleAssignToFolder}>
            <Menu.Item leftSection={<IconFolderPlus size={16} />}>Add to Folder...</Menu.Item>
          </FolderPickerMenu>
          <Menu.Item
            leftSection={<IconTag size={16} />}
            onClick={() => {
              setTagModalOpen(true)
              onClose()
            }}
          >
            Add Tags...
          </Menu.Item>
          <Menu.Item leftSection={<IconStar size={16} />} onClick={handleToggleFavorite}>
            {gif.isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
          </Menu.Item>
          <Menu.Item leftSection={<IconCopy size={16} />} onClick={handleCopyUrl}>
            Copy URL
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item color="red" leftSection={<IconTrash size={16} />} onClick={handleDelete}>
            Delete
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <TagEditorModal
        opened={tagModalOpen}
        initialTags={gif.tags}
        onClose={() => setTagModalOpen(false)}
        onSave={handleSaveTags}
      />
    </>
  )
}
