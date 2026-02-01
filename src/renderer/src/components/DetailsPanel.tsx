import {
  ActionIcon,
  AspectRatio,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Image,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput
} from '@mantine/core'
import {
  IconChartBar,
  IconCopy,
  IconEdit,
  IconFolder,
  IconFolderOpen,
  IconInfoCircle,
  IconPlus,
  IconSend,
  IconStack2,
  IconStar,
  IconTag,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { Folder, GifItem } from '../../../shared/types'

interface DetailsPanelProps {
  selectedGifs: string[]
  onClose: () => void
}

export function DetailsPanel({ selectedGifs, onClose }: DetailsPanelProps) {
  const [gif, setGif] = useState<GifItem | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [isEditingTitle, setIsEditingTitle] = useState(false)

  useEffect(() => {
    if (selectedGifs.length === 1) {
      loadGifDetails(selectedGifs[0])
    } else {
      setGif(null)
    }
  }, [selectedGifs])

  const loadGifDetails = async (gifId: string) => {
    const details = await window.electron.invoke('get-gif-details', gifId)
    setGif(details.gif)
    setFolders(details.folders)
  }

  if (selectedGifs.length === 0) {
    return (
      <Paper withBorder style={{ width: 400, padding: '32px' }}>
        <Stack align="center" justify="center" gap="md">
          <IconInfoCircle size={48} stroke={1} />
          <Text size="sm">Select a GIF to view details</Text>
        </Stack>
      </Paper>
    )
  }

  if (selectedGifs.length > 1) {
    return (
      <Paper withBorder style={{ width: 400 }}>
        <Group p="md" justify="space-between">
          <Text size="lg" fw={500}>
            Multiple Selection
          </Text>
          <ActionIcon size="sm" onClick={onClose} variant="subtle">
            <IconX size={20} />
          </ActionIcon>
        </Group>
        <Divider />
        <Stack p="md" gap="md" align="center">
          <IconStack2 size={48} />
          <Text size="sm">{selectedGifs.length} GIFs selected</Text>
          <Button fullWidth variant="outline" leftSection={<IconFolder size={16} />}>
            Add to Folder
          </Button>
          <Button fullWidth variant="outline" leftSection={<IconTag size={16} />}>
            Add Tags
          </Button>
          <Button fullWidth variant="outline" color="red" leftSection={<IconTrash size={16} />}>
            Delete All
          </Button>
        </Stack>
      </Paper>
    )
  }

  if (!gif) {
    return (
      <Paper
        withBorder
        style={{
          width: 400,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '32px'
        }}
      >
        <Loader />
      </Paper>
    )
  }

  const thumbnailUrl =
    gif.type === 'local' ? `file://${gif.thumbnailPath}` : gif.thumbnailUrl || gif.url

  return (
    <Paper
      withBorder
      style={{ width: 400, display: 'flex', flexDirection: 'column', overflow: 'auto' }}
    >
      <Group p="md" justify="space-between">
        <Text size="lg" fw={500}>
          Details
        </Text>
        <ActionIcon size="sm" onClick={onClose} variant="subtle">
          <IconX size={20} />
        </ActionIcon>
      </Group>
      <Divider />

      <Stack p="md" gap="md">
        {/* Preview */}
        <AspectRatio ratio={1}>
          <Image src={thumbnailUrl} alt={gif.title || 'GIF'} />
        </AspectRatio>

        {/* Title */}
        {isEditingTitle ? (
          <TextInput value={gif.title || ''} autoFocus onBlur={() => setIsEditingTitle(false)} />
        ) : (
          <Group gap="xs">
            <Text size="lg" fw={500} style={{ flex: 1 }}>
              {gif.title || 'Untitled'}
            </Text>
            <ActionIcon size="sm" variant="subtle" onClick={() => setIsEditingTitle(true)}>
              <IconEdit size={14} />
            </ActionIcon>
          </Group>
        )}

        {/* Folders */}
        <Box>
          <Group gap="xs" mb="xs">
            <IconFolder size={16} />
            <Text size="sm" fw={500}>
              In Folders
            </Text>
          </Group>
          {folders.length > 0 ? (
            <Group gap={4}>
              {folders.map((folder) => (
                <Badge key={folder.id} size="sm" variant="light" rightSection={<IconX size={10} />}>
                  {folder.name}
                </Badge>
              ))}
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              Not in any folder
            </Text>
          )}
          <Button size="sm" variant="subtle" leftSection={<IconPlus size={14} />} mt="xs">
            Add to Folder
          </Button>
        </Box>

        {/* Tags */}
        <Box>
          <Group gap="xs" mb="xs">
            <IconTag size={16} />
            <Text size="sm" fw={500}>
              Tags
            </Text>
          </Group>
          {gif.tags.length > 0 ? (
            <Group gap={4}>
              {gif.tags.map((tag) => (
                <Badge key={tag} size="sm" variant="light" rightSection={<IconX size={10} />}>
                  {tag}
                </Badge>
              ))}
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              No tags
            </Text>
          )}
          <Button size="sm" variant="subtle" leftSection={<IconPlus size={14} />} mt="xs">
            Add Tags
          </Button>
        </Box>

        {/* Stats */}
        <Box>
          <Group gap="xs" mb="xs">
            <IconChartBar size={16} />
            <Text size="sm" fw={500}>
              Statistics
            </Text>
          </Group>
          <Stack gap="xs">
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Type
              </Text>
              <Text size="sm">{gif.type === 'local' ? 'Local' : 'Bookmark'}</Text>
            </Group>
            {gif.type === 'local' && (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Size
                  </Text>
                  <Text size="sm">{formatFileSize(gif.fileSize)}</Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Dimensions
                  </Text>
                  <Text size="sm">
                    {gif.width} × {gif.height}
                  </Text>
                </Group>
              </>
            )}
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Used
              </Text>
              <Text size="sm">{gif.timesUsed}×</Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Added
              </Text>
              <Text size="sm">{formatDate(gif.dateAdded)}</Text>
            </Group>
            {gif.lastUsed && (
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Last Used
                </Text>
                <Text size="sm">{formatDate(gif.lastUsed)}</Text>
              </Group>
            )}
          </Stack>
        </Box>

        <Divider />

        {/* Actions */}
        <Stack gap="xs">
          <Button
            fullWidth
            variant="filled"
            leftSection={<IconSend size={16} />}
            onClick={() => window.electron.invoke('send-gif', gif.id)}
          >
            Send to Discord
          </Button>
          <Button
            fullWidth
            variant="outline"
            leftSection={<IconStar size={16} />}
            onClick={() => window.electron.invoke('toggle-favorite', gif.id, gif.type)}
          >
            {gif.isFavorite ? 'Remove Favorite' : 'Add Favorite'}
          </Button>
          <Button
            fullWidth
            variant="outline"
            leftSection={<IconCopy size={16} />}
            onClick={() => {
              const url = gif.type === 'local' ? `file://${gif.filePath}` : gif.url
              navigator.clipboard.writeText(url)
            }}
          >
            Copy URL
          </Button>
          {gif.type === 'local' && (
            <Button
              fullWidth
              variant="outline"
              leftSection={<IconFolderOpen size={16} />}
              onClick={() => window.electron.invoke('open-in-explorer', gif.filePath)}
            >
              Show in Folder
            </Button>
          )}
          <Button
            fullWidth
            variant="outline"
            color="red"
            leftSection={<IconTrash size={16} />}
            onClick={() => {
              if (confirm('Delete this GIF?')) {
                window.electron.invoke('delete-gif', gif.id, gif.type)
              }
            }}
          >
            Delete
          </Button>
        </Stack>
      </Stack>
    </Paper>
  )
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(date: Date): string {
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))

  if (diffDays === 0) return 'Today'
  if (diffDays === 1) return 'Yesterday'
  if (diffDays < 7) return `${diffDays} days ago`
  if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`
  if (diffDays < 365) return `${Math.floor(diffDays / 30)} months ago`
  return date.toLocaleDateString()
}
