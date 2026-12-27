import {
  ActionIcon,
  AspectRatio,
  Badge,
  Box,
  Button,
  Group,
  Image,
  Skeleton,
  Stack,
  Text,
  Textarea,
  useComputedColorScheme,
  useMantineTheme
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import {
  IconChartBar,
  IconCopy,
  IconFolder,
  IconFolderOpen,
  IconInfoCircle,
  IconPlus,
  IconSend,
  IconSparkles,
  IconStack2,
  IconStar,
  IconTag,
  IconTrash,
  IconX
} from '@tabler/icons-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Folder,
  FolderTreeNode,
  GifItem,
  GifKey,
  GifType,
  MAX_STORED_DESCRIPTION_LENGTH,
  TagSuggestion
} from '../../../shared/types'
import { getDashboardGlassPanelStyle } from '../theme/glass'
import { formatDate, formatFileSize } from '../utils/format'
import { FolderPickerMenu } from './FolderPickerMenu'
import { TagEditorModal } from './TagEditorModal'

interface DetailsPanelProps {
  selectedGifs: string[]
  onClose: () => void
  onMutated?: () => void
}

async function resolveGifTypes(ids: string[]): Promise<{ id: string; type: GifType }[]> {
  const details = await Promise.all(ids.map((id) => window.api.gifs.getDetails(id)))
  return details
    .map((detail, i) => (detail ? { id: ids[i], type: detail.gif.type } : null))
    .filter((entry): entry is { id: string; type: GifType } => entry !== null)
}

/** Uses the local model when it is enabled and ready, Claude (opt-in, checked by main) otherwise. */
async function suggestTagsFor(key: GifKey): Promise<TagSuggestion> {
  const settings = await window.api.system.getSettings()
  if (settings.localAiEnabled) {
    const status = await window.api.ai.getOllamaStatus()
    if (status.running && status.visionModel) return window.api.ai.suggestTagsLocal(key)
  }
  return window.api.ai.suggestTags(key)
}

export function DetailsPanel({ selectedGifs, onClose, onMutated }: DetailsPanelProps) {
  const theme = useMantineTheme()
  const computedColorScheme = useComputedColorScheme('light')
  const panelStyle = {
    width: 400,
    ...getDashboardGlassPanelStyle(computedColorScheme),
    borderWidth: 0,
    borderLeftWidth: 1,
    borderStyle: 'solid' as const
  }
  const [gif, setGif] = useState<GifItem | null>(null)
  const [folders, setFolders] = useState<Folder[]>([])
  const [tagModalOpen, setTagModalOpen] = useState(false)
  const [bulkTagModalOpen, setBulkTagModalOpen] = useState(false)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [suggestions, setSuggestions] = useState<{ folderId: string; name: string }[]>([])
  const [tagSuggestion, setTagSuggestion] = useState<TagSuggestion | null>(null)
  // The gif a tag suggestion is running for, so another gif's button is not shown as busy.
  const [tagSuggestBusyFor, setTagSuggestBusyFor] = useState<string | null>(null)
  const [descriptionDraft, setDescriptionDraft] = useState('')
  const [descriptionBusy, setDescriptionBusy] = useState(false)
  // A local suggestion can take minutes; this tells whether its gif is still shown.
  const shownGifId = useRef<string | undefined>(undefined)

  const loadGifDetails = useCallback(async (gifId: string) => {
    const details = await window.api.gifs.getDetails(gifId)
    if (!details) return
    setGif(details.gif)
    setFolders(details.folders)
  }, [])

  useEffect(() => {
    if (selectedGifs.length === 1) {
      loadGifDetails(selectedGifs[0])
    } else {
      setGif(null)
    }
  }, [selectedGifs, loadGifDetails])

  const gifId = gif?.id
  const gifKind = gif?.type
  // Drop the previous gif's chips immediately when the selection changes.
  useEffect(() => {
    void gifKind
    shownGifId.current = gifId
    setSuggestions([])
    setTagSuggestion(null)
  }, [gifId, gifKind])
  const savedDescription = gif?.aiDescription ?? ''
  // Reset the draft on another gif or a newly stored description, not on unrelated reloads.
  useEffect(() => {
    void gifId
    setDescriptionDraft(savedDescription)
  }, [gifId, savedDescription])
  useEffect(() => {
    // `folders` is a dependency so suggestions refresh after the gif is assigned somewhere.
    void folders
    if (!gifId || !gifKind) {
      setSuggestions([])
      return
    }
    let cancelled = false
    const load = async () => {
      try {
        const settings = await window.api.system.getSettings()
        if (!settings.semanticSearchEnabled) {
          if (!cancelled) setSuggestions([])
          return
        }
        const [found, tree] = await Promise.all([
          window.api.ai.suggestFolders({ id: gifId, type: gifKind }),
          window.api.folders.getTree()
        ])
        const names = new Map<string, string>()
        const walk = (nodes: FolderTreeNode[]) => {
          for (const n of nodes) {
            names.set(n.folder.id, n.folder.name)
            walk(n.children)
          }
        }
        walk(tree)
        if (!cancelled) {
          setSuggestions(
            found.flatMap((s) => {
              const name = names.get(s.folderId)
              return name ? [{ folderId: s.folderId, name }] : []
            })
          )
        }
      } catch {
        if (!cancelled) setSuggestions([])
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [gifId, gifKind, folders])

  if (selectedGifs.length === 0) {
    return (
      <Box style={{ ...panelStyle, padding: '32px' }}>
        <Stack align="center" justify="center" gap="md">
          <IconInfoCircle size={48} stroke={1} />
          <Text size="sm">Select a GIF to view details</Text>
        </Stack>
      </Box>
    )
  }

  if (selectedGifs.length > 1) {
    const handleBulkAssignToFolder = async (folderId: string) => {
      setBulkBusy(true)
      try {
        const entries = await resolveGifTypes(selectedGifs)
        await Promise.all(
          entries.map(({ id, type }) => window.api.gifs.assignToFolder(id, folderId, type))
        )
        onMutated?.()
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Failed to add GIFs to folder',
          message: String(error)
        })
      } finally {
        setBulkBusy(false)
      }
    }

    const handleBulkSaveTags = async (tagsToAdd: string[]) => {
      const entries = await Promise.all(selectedGifs.map((id) => window.api.gifs.getDetails(id)))
      await Promise.all(
        entries.map((detail) => {
          if (!detail) return Promise.resolve()
          const mergedTags = Array.from(new Set([...detail.gif.tags, ...tagsToAdd]))
          return detail.gif.type === 'local'
            ? window.api.gifs.updateLocal(detail.gif.id, { tags: mergedTags })
            : window.api.gifs.updateBookmark(detail.gif.id, { tags: mergedTags })
        })
      )
      onMutated?.()
    }

    const handleBulkDelete = () => {
      modals.openConfirmModal({
        title: 'Delete GIFs',
        children: <Text size="sm">Delete {selectedGifs.length} GIFs? This cannot be undone.</Text>,
        labels: { confirm: 'Delete', cancel: 'Cancel' },
        confirmProps: { color: 'red' },
        onConfirm: async () => {
          setBulkBusy(true)
          try {
            const entries = await resolveGifTypes(selectedGifs)
            await Promise.all(entries.map(({ id, type }) => window.api.gifs.delete(id, type)))
            onMutated?.()
            onClose()
          } catch (error) {
            notifications.show({
              color: 'red',
              title: 'Failed to delete GIFs',
              message: String(error)
            })
          } finally {
            setBulkBusy(false)
          }
        }
      })
    }

    return (
      <Box style={panelStyle}>
        <Group p="md" justify="space-between">
          <Text size="lg" fw={500}>
            Multiple Selection
          </Text>
          <ActionIcon size="sm" onClick={onClose} variant="subtle">
            <IconX size={20} />
          </ActionIcon>
        </Group>
        <Stack p="md" gap="md" align="center">
          <IconStack2 size={48} />
          <Text size="sm">{selectedGifs.length} GIFs selected</Text>
          <FolderPickerMenu onSelect={handleBulkAssignToFolder}>
            <Button
              fullWidth
              variant="light"
              leftSection={<IconFolder size={16} />}
              loading={bulkBusy}
            >
              Add to Folder
            </Button>
          </FolderPickerMenu>
          <Button
            fullWidth
            variant="light"
            leftSection={<IconTag size={16} />}
            onClick={() => setBulkTagModalOpen(true)}
          >
            Add Tags
          </Button>
          <Button
            fullWidth
            variant="light"
            color="red"
            leftSection={<IconTrash size={16} />}
            loading={bulkBusy}
            onClick={handleBulkDelete}
          >
            Delete All
          </Button>
        </Stack>
        <TagEditorModal
          opened={bulkTagModalOpen}
          initialTags={[]}
          onClose={() => setBulkTagModalOpen(false)}
          onSave={handleBulkSaveTags}
        />
      </Box>
    )
  }

  if (!gif) {
    return (
      <Box style={{ ...panelStyle, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
        <Group p="md" justify="space-between">
          <Skeleton height={20} width={80} />
          <ActionIcon size="sm" onClick={onClose} variant="subtle">
            <IconX size={20} />
          </ActionIcon>
        </Group>
        <Stack p="md" gap="xl">
          <AspectRatio ratio={1}>
            <Skeleton radius="lg" />
          </AspectRatio>
          <Skeleton height={22} width="70%" />
          <Stack gap="xs">
            <Skeleton height={14} width="40%" />
            <Skeleton height={14} width="60%" />
          </Stack>
        </Stack>
      </Box>
    )
  }

  // The preview should play the actual animated GIF, not the static thumbnail
  // generated for grid rendering — use the source file/URL directly.
  const previewUrl =
    gif.type === 'local' ? `local-file:///${gif.filePath.replace(/\\/g, '/')}` : gif.url

  const handleAssignToFolder = async (folderId: string) => {
    try {
      await window.api.gifs.assignToFolder(gif.id, folderId, gif.type)
      await loadGifDetails(gif.id)
      onMutated?.()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Failed to add GIF to folder',
        message: String(error)
      })
    }
  }

  const handleRemoveFolder = async (folderId: string) => {
    try {
      await window.api.gifs.removeFromFolder(gif.id, folderId)
      await loadGifDetails(gif.id)
      onMutated?.()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Failed to remove GIF from folder',
        message: String(error)
      })
    }
  }

  const saveTags = async (tags: string[]) => {
    if (gif.type === 'local') {
      await window.api.gifs.updateLocal(gif.id, { tags })
    } else {
      await window.api.gifs.updateBookmark(gif.id, { tags })
    }
    await loadGifDetails(gif.id)
    onMutated?.()
  }

  const handleRemoveTag = async (tag: string) => {
    try {
      await saveTags(gif.tags.filter((t) => t !== tag))
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Failed to remove tag',
        message: String(error)
      })
    }
  }

  const handleSaveDescription = async () => {
    setDescriptionBusy(true)
    try {
      // Empty (not null) marks a cleared description, which is then not regenerated.
      const update = { aiDescription: descriptionDraft.trim() }
      if (gif.type === 'local') {
        await window.api.gifs.updateLocal(gif.id, update)
      } else {
        await window.api.gifs.updateBookmark(gif.id, update)
      }
      setDescriptionDraft(update.aiDescription)
      await loadGifDetails(gif.id)
      onMutated?.()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Nie udało się zapisać opisu',
        message: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setDescriptionBusy(false)
    }
  }

  const handleSuggestTags = async () => {
    if (tagSuggestBusyFor === gif.id) return
    setTagSuggestBusyFor(gif.id)
    try {
      const suggestion = await suggestTagsFor({ id: gif.id, type: gif.type })
      if (shownGifId.current === gif.id) setTagSuggestion(suggestion)
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Nie udało się zaproponować tagów',
        message: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setTagSuggestBusyFor((current) => (current === gif.id ? null : current))
    }
  }

  const handleApplyTagSuggestion = async () => {
    if (!tagSuggestion) return
    try {
      await window.api.ai.applyTags({ id: gif.id, type: gif.type }, tagSuggestion)
      setTagSuggestion(null)
      await loadGifDetails(gif.id)
      onMutated?.()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Nie udało się zastosować tagów',
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return (
    <Box style={{ ...panelStyle, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <Group p="md" justify="space-between">
        <Text size="lg" fw={500}>
          Details
        </Text>
        <ActionIcon size="sm" onClick={onClose} variant="subtle">
          <IconX size={20} />
        </ActionIcon>
      </Group>

      <Stack p="md" gap="xl">
        {/* Preview */}
        <AspectRatio ratio={1}>
          <Image
            src={previewUrl}
            alt={gif.title || 'GIF'}
            radius="lg"
            style={{ boxShadow: theme.shadows.glass }}
          />
        </AspectRatio>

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
                <Badge
                  key={folder.id}
                  size="sm"
                  variant="light"
                  rightSection={
                    <IconX
                      size={10}
                      style={{ cursor: 'pointer' }}
                      onClick={() => handleRemoveFolder(folder.id)}
                    />
                  }
                >
                  {folder.name}
                </Badge>
              ))}
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              Not in any folder
            </Text>
          )}
          <FolderPickerMenu onSelect={handleAssignToFolder}>
            <Button size="sm" variant="subtle" leftSection={<IconPlus size={14} />} mt="xs">
              Add to Folder
            </Button>
          </FolderPickerMenu>
          {suggestions.length > 0 && (
            <Box mt="xs">
              <Text size="xs" c="dimmed" mb={4}>
                Sugerowane foldery
              </Text>
              <Group gap={4}>
                {suggestions.map((s) => (
                  <Badge
                    key={s.folderId}
                    size="sm"
                    variant="outline"
                    style={{ cursor: 'pointer' }}
                    onClick={() => handleAssignToFolder(s.folderId)}
                  >
                    {s.name}
                  </Badge>
                ))}
              </Group>
            </Box>
          )}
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
                <Badge
                  key={tag}
                  size="sm"
                  variant="light"
                  rightSection={
                    <IconX
                      size={10}
                      style={{ cursor: 'pointer' }}
                      onClick={() => handleRemoveTag(tag)}
                    />
                  }
                >
                  {tag}
                </Badge>
              ))}
            </Group>
          ) : (
            <Text size="xs" c="dimmed">
              No tags
            </Text>
          )}
          <Button
            size="sm"
            variant="subtle"
            leftSection={<IconPlus size={14} />}
            mt="xs"
            onClick={() => setTagModalOpen(true)}
          >
            Add Tags
          </Button>
          <Button
            size="sm"
            variant="subtle"
            leftSection={<IconSparkles size={14} />}
            mt="xs"
            loading={tagSuggestBusyFor === gif.id}
            onClick={handleSuggestTags}
          >
            Zaproponuj tagi
          </Button>
          {tagSuggestion && (
            <Box mt="xs">
              <Group gap={4} mb={4}>
                {tagSuggestion.tags.map((tag) => (
                  <Badge key={tag} size="sm" variant="outline">
                    {tag}
                  </Badge>
                ))}
              </Group>
              {tagSuggestion.description && (
                <Text size="xs" c="dimmed" mb={4}>
                  {tagSuggestion.description}
                </Text>
              )}
              <Group gap="xs">
                <Button size="xs" onClick={handleApplyTagSuggestion}>
                  Zastosuj
                </Button>
                <Button size="xs" variant="subtle" onClick={() => setTagSuggestion(null)}>
                  Anuluj
                </Button>
              </Group>
            </Box>
          )}
        </Box>

        {/* Description */}
        <Box>
          <Textarea
            label="Opis"
            placeholder="Brak opisu"
            autosize
            minRows={2}
            maxLength={MAX_STORED_DESCRIPTION_LENGTH}
            value={descriptionDraft}
            onChange={(e) => setDescriptionDraft(e.currentTarget.value)}
          />
          <Button
            size="sm"
            variant="subtle"
            mt="xs"
            loading={descriptionBusy}
            disabled={descriptionDraft.trim() === savedDescription.trim()}
            onClick={handleSaveDescription}
          >
            Zapisz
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
              <Text size="sm" fw={500}>
                {gif.type === 'local' ? 'Local' : 'Bookmark'}
              </Text>
            </Group>
            {gif.type === 'local' && (
              <>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Size
                  </Text>
                  <Text size="sm" fw={500}>
                    {formatFileSize(gif.fileSize)}
                  </Text>
                </Group>
                <Group justify="space-between">
                  <Text size="xs" c="dimmed">
                    Dimensions
                  </Text>
                  <Text size="sm" fw={500}>
                    {gif.width} × {gif.height}
                  </Text>
                </Group>
              </>
            )}
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Used
              </Text>
              <Text size="sm" fw={500}>
                {gif.timesUsed}×
              </Text>
            </Group>
            <Group justify="space-between">
              <Text size="xs" c="dimmed">
                Added
              </Text>
              <Text size="sm" fw={500}>
                {formatDate(gif.dateAdded)}
              </Text>
            </Group>
            {gif.lastUsed && (
              <Group justify="space-between">
                <Text size="xs" c="dimmed">
                  Last Used
                </Text>
                <Text size="sm" fw={500}>
                  {formatDate(gif.lastUsed)}
                </Text>
              </Group>
            )}
          </Stack>
        </Box>

        {/* Actions */}
        <Stack gap="xs">
          <Button
            fullWidth
            variant="filled"
            leftSection={<IconSend size={16} />}
            onClick={() => window.api.gifs.send(gif.id)}
          >
            Send to Discord
          </Button>
          <Button
            fullWidth
            variant="light"
            leftSection={<IconStar size={16} />}
            onClick={() => window.api.gifs.toggleFavorite(gif.id, gif.type)}
          >
            {gif.isFavorite ? 'Remove Favorite' : 'Add Favorite'}
          </Button>
          <Button
            fullWidth
            variant="light"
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
              variant="light"
              leftSection={<IconFolderOpen size={16} />}
              onClick={() => window.api.system.openInExplorer(gif.filePath)}
            >
              Show in Folder
            </Button>
          )}
          <Button
            fullWidth
            variant="light"
            color="red"
            leftSection={<IconTrash size={16} />}
            onClick={() => {
              modals.openConfirmModal({
                title: 'Delete GIF',
                children: <Text size="sm">Delete this GIF? This cannot be undone.</Text>,
                labels: { confirm: 'Delete', cancel: 'Cancel' },
                confirmProps: { color: 'red' },
                onConfirm: () => {
                  window.api.gifs.delete(gif.id, gif.type).then(() => {
                    onMutated?.()
                    onClose()
                  })
                }
              })
            }}
          >
            Delete
          </Button>
        </Stack>
      </Stack>
      <TagEditorModal
        opened={tagModalOpen}
        initialTags={gif.tags}
        onClose={() => setTagModalOpen(false)}
        onSave={saveTags}
      />
    </Box>
  )
}
