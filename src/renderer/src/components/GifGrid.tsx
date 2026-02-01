import {
  ActionIcon,
  AspectRatio,
  BackgroundImage,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Menu,
  Paper,
  Stack,
  Text
} from '@mantine/core'
import { Dropzone } from '@mantine/dropzone'
import {
  IconCopy,
  IconFolderPlus,
  IconPhoto,
  IconPointer,
  IconSend,
  IconStar,
  IconStarFilled,
  IconTag,
  IconTrash
} from '@tabler/icons-react'
import path from 'path'
import React, { createContext, useEffect, useMemo, useRef, useState } from 'react'
import { GifItem } from '../../../shared/types'
import './GifGrid.css'

export const GifGridContext = createContext<{
  folderId: string | null
  loadGifs: () => Promise<void>
  handleFavoriteToggle: (gifId: string, newIsFavorite: boolean) => void
}>({ folderId: null, loadGifs: async () => {}, handleFavoriteToggle: () => {} })

interface GifGridProps {
  folderId: string | null
  searchQuery: string
  sortBy: 'relevance' | 'recent' | 'usage' | 'name' | 'size'
  viewMode: 'grid' | 'list'
  onGifClick: (gif: GifItem) => void
  onGifDoubleClick: (gif: GifItem) => void
  selectedGifs: string[]
  onSelectionChange: (gifIds: string[]) => void
}

export function GifGrid({
  folderId,
  searchQuery,
  sortBy,
  viewMode,
  onGifClick,
  onGifDoubleClick,
  selectedGifs,
  onSelectionChange
}: GifGridProps) {
  const [gifs, setGifs] = useState<GifItem[]>([])
  const [loading, setLoading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const handleFavoriteToggle = (gifId: string, newIsFavorite: boolean) => {
    setGifs((prevGifs) => {
      if (folderId === 'favorites' && !newIsFavorite) {
        return prevGifs.filter((g) => g.id !== gifId)
      } else {
        return prevGifs.map((g) => (g.id === gifId ? { ...g, isFavorite: newIsFavorite } : g))
      }
    })
  }

  useEffect(() => {
    loadGifs()
  }, [folderId, searchQuery, sortBy])

  const loadGifs = async () => {
    setLoading(true)
    try {
      let result
      if (folderId === 'all' || !folderId) {
        result = await window.electron.invoke('search-gifs', {
          query: searchQuery,
          sortBy
        })
      } else if (folderId === 'favorites') {
        result = await window.electron.invoke('search-gifs', {
          query: searchQuery,
          sortBy,
          isFavorite: true
        })
      } else {
        result = await window.electron.invoke('get-gifs-in-folder', folderId, true)

        result = { items: result }
      }
      setGifs(result.items)
    } catch (error) {
      console.error('Failed to load GIFs:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleDrop = async (files: File[]) => {
    for (const file of files) {
      try {
        const arrayBuffer = await file.arrayBuffer()
        const buffer = Array.from(new Uint8Array(arrayBuffer))
        await window.electron.invoke('add-local-gif', {
          fileName: file.name,
          fileData: buffer,
          folderId
        })
      } catch (error) {
        console.error('Failed to add GIF:', error)
      }
    }
    await loadGifs()
  }

  const handleSelectFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || [])
    if (files.length > 0) {
      await handleDrop(files)
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleGifClick = (gif: GifItem, e: React.MouseEvent) => {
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
    <GifGridContext.Provider value={{ folderId, loadGifs, handleFavoriteToggle }}>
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
              <Text size="sm" c="dimmed">
                Try adjusting your search or add some GIFs to your library
              </Text>
              <Button
                style={{ pointerEvents: 'auto', position: 'relative', zIndex: 20 }}
                onClick={() => fileInputRef.current?.click()}
              >
                Select files
              </Button>
              <input
                type="file"
                accept="image/gif"
                multiple
                style={{ display: 'none' }}
                onChange={handleSelectFiles}
                ref={fileInputRef}
              />
            </Stack>
          ) : (
            <Box
              p="md"
              style={{ flex: 1, width: '100%', height: '100%', position: 'relative', zIndex: 10 }}
            >
              <Box style={{ display: 'flex', gap: '16px', width: '100%', height: '100%' }}>
                {[0, 1, 2, 3].map((colIdx) => (
                  <Stack key={colIdx} gap="xs" style={{ flex: 1 }}>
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
  const { folderId, loadGifs, handleFavoriteToggle } = React.useContext(GifGridContext)
  const handleToggleFavorite = async (e: React.MouseEvent) => {
    e.stopPropagation()
    const newFav = !isFavorite

    await window.electron.invoke('toggle-favorite', gif.id, gif.type)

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
        let normalizedPath = gif.thumbnailPath.replace(/\\/g, '/')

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

  let thumbnailUrl = getThumbnailUrl()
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
    let timeout: any
    if (hovered) {
      timeout = setTimeout(() => setShowGif(true), 150)
    } else {
      setShowGif(false)
    }
    return () => clearTimeout(timeout)
  }, [hovered])

  return (
    <>
      <Paper
        component="div"
        withBorder
        radius="md"
        className="gif-card"
        style={{
          pointerEvents: 'auto',
          position: 'relative',
          padding: 0,
          overflow: 'hidden',
          cursor: 'pointer',
          background: isSelected ? '#ffe5b4' : undefined
        }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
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
          onClick={handleToggleFavorite}
          title={isFavorite ? 'Remove from Favorites' : 'Add to Favorites'}
          style={{ pointerEvents: 'auto', position: 'absolute', top: 4, right: 4, zIndex: 3 }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {isFavorite ? <IconStarFilled color="orange" /> : <IconStar color="orange" />}
        </ActionIcon>
      </Paper>
      <GifContextMenu gif={gif} opened={opened} onClose={() => setOpened(false)} />
    </>
  )
}

interface GifContextMenuProps {
  gif: GifItem
  opened: boolean
  onClose: () => void
}

function GifContextMenu({ gif, opened, onClose }: GifContextMenuProps) {
  const handleSend = async () => {
    await window.electron.invoke('send-gif', gif.id)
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
    await window.electron.invoke('toggle-favorite', gif.id, gif.type)
    onClose()
  }

  const handleDelete = async () => {
    if (confirm('Are you sure you want to delete this GIF?')) {
      await window.electron.invoke('delete-gif', gif.id, gif.type)
      onClose()
    }
  }

  return (
    <Menu opened={opened} onClose={onClose} withinPortal>
      <Menu.Target>
        <div />
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item leftSection={<IconSend size={16} />} onClick={handleSend}>
          Send to Discord
        </Menu.Item>
        <Menu.Item leftSection={<IconFolderPlus size={16} />}>Add to Folder...</Menu.Item>
        <Menu.Item leftSection={<IconTag size={16} />}>Add Tags...</Menu.Item>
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
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
