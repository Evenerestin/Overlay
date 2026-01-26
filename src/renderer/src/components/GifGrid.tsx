import {
  AspectRatio,
  Badge,
  Box,
  Button,
  Card,
  Group,
  Image,
  Loader,
  Menu,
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
  IconTag,
  IconTrash
} from '@tabler/icons-react'
import React, { useEffect, useState } from 'react'
import { GifItem } from '../../../shared/types'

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
  const fileInputRef = React.useRef<HTMLInputElement>(null)

  useEffect(() => {
    loadGifs()
  }, [folderId, searchQuery, sortBy])

  const loadGifs = async () => {
    setLoading(true)
    try {
      const result = await window.electron.invoke('search-gifs', {
        query: searchQuery,
        folders: folderId ? [folderId] : undefined,
        sortBy
      })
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

  // Button to delete all GIFs
  const handleDeleteAllGifs = async () => {
    if (window.confirm('Are you sure you want to delete ALL GIFs? This cannot be undone.')) {
      await window.electron.invoke('delete-all-gifs')
      await loadGifs()
    }
  }

  return (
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
      <Button
        color="red"
        variant="outline"
        onClick={handleDeleteAllGifs}
        style={{ margin: 8, alignSelf: 'flex-end', zIndex: 20 }}
        leftSection={<IconTrash size={16} />}
      >
        Delete All GIFs
      </Button>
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
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center'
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
          <Box p="md" style={{ flex: 1, position: 'relative', zIndex: 10 }}>
            <Text size="xs" mb="md" c="dimmed">
              Showing {gifs.length} GIF{gifs.length !== 1 ? 's' : ''}
            </Text>
            <Box
              style={{
                display: 'grid',
                gridTemplateColumns:
                  viewMode === 'grid' ? 'repeat(auto-fill, minmax(180px, 1fr))' : '1fr',
                gap: '16px'
              }}
            >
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
            </Box>
          </Box>
        )}
      </Dropzone>
    </Box>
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
  const [opened, setOpened] = useState(false)
  const [anchorEl, setAnchorEl] = useState<{ x: number; y: number } | null>(null)

  const handleContextMenu = (e: React.MouseEvent<HTMLElement>) => {
    e.preventDefault()
    setAnchorEl({ x: e.clientX, y: e.clientY })
    setOpened(true)
  }

  const thumbnailUrl =
    gif.type === 'local' ? `local-file://${gif.thumbnailPath}` : gif.thumbnailUrl || gif.url

  console.log('Loading thumbnail:', thumbnailUrl)

  return (
    <>
      <Card
        withBorder
        padding="sm"
        radius="md"
        style={{
          cursor: 'pointer',
          backgroundColor: isSelected ? 'var(--mantine-color-blue-light)' : undefined,
          borderColor: isSelected ? 'var(--mantine-color-blue-filled)' : undefined
        }}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={handleContextMenu}
      >
        <Card.Section>
          <AspectRatio ratio={16 / 9}>
            <Image
              src={thumbnailUrl}
              alt={gif.title || 'GIF'}
              onError={(e) => console.error('Image load error:', thumbnailUrl)}
            />
          </AspectRatio>
          {gif.isFavorite && (
            <Badge
              size="sm"
              variant="light"
              color="yellow"
              style={{ position: 'absolute', top: 4, right: 4 }}
              leftSection={<IconStar size={12} />}
            />
          )}
        </Card.Section>
        <Stack gap="xs" mt="sm">
          {gif.title && (
            <Text size="sm" fw={500}>
              {gif.title}
            </Text>
          )}
          <Group gap="xs">
            {gif.type === 'local' && (
              <Text size="xs" c="dimmed">
                {formatFileSize(gif.fileSize)}
              </Text>
            )}
            {gif.timesUsed > 0 && (
              <Group gap={4}>
                <IconPointer size={10} />
                <Text size="xs" c="dimmed">
                  {gif.timesUsed}
                </Text>
              </Group>
            )}
          </Group>
          {gif.tags.length > 0 && (
            <Group gap={4}>
              {gif.tags.slice(0, 3).map((tag) => (
                <Badge key={tag} size="sm" variant="light">
                  {tag}
                </Badge>
              ))}
              {gif.tags.length > 3 && (
                <Badge size="sm" variant="subtle">
                  +{gif.tags.length - 3}
                </Badge>
              )}
            </Group>
          )}
        </Stack>
      </Card>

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
    const url = gif.type === 'local' ? `file://${gif.filePath}` : gif.url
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
