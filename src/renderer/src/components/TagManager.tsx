import { ActionIcon, Group, Modal, Stack, Text, TextInput } from '@mantine/core'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { IconPencil, IconTrash } from '@tabler/icons-react'
import { useCallback, useEffect, useState } from 'react'
import { TagInfo } from '../../../shared/ipc-contract'
import { SectionLabel } from './SectionLabel'

interface TagManagerProps {
  opened: boolean
  onClose: () => void
  onViewTag: (tag: string) => void
}

export function TagManager({ opened, onClose, onViewTag }: TagManagerProps): React.JSX.Element {
  const [tags, setTags] = useState<TagInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [editingTag, setEditingTag] = useState<string | null>(null)
  const [editValue, setEditValue] = useState('')
  const [savingTag, setSavingTag] = useState<string | null>(null)

  const loadTags = useCallback(async () => {
    setLoading(true)
    try {
      setTags(await window.api.tags.list())
    } catch (error) {
      notifications.show({ color: 'red', title: 'Failed to load tags', message: String(error) })
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (opened) loadTags()
  }, [opened, loadTags])

  const startRename = (tag: string): void => {
    setEditingTag(tag)
    setEditValue(tag)
  }

  const commitRename = async (oldTag: string): Promise<void> => {
    const newTag = editValue.trim()
    setEditingTag(null)
    if (!newTag || newTag === oldTag) return

    setSavingTag(oldTag)
    try {
      const { updatedCount } = await window.api.tags.rename(oldTag, newTag)
      notifications.show({
        color: 'green',
        title: 'Tag renamed',
        message: `Updated ${updatedCount} GIF${updatedCount === 1 ? '' : 's'}`
      })
      await loadTags()
    } catch (error) {
      notifications.show({ color: 'red', title: 'Failed to rename tag', message: String(error) })
    } finally {
      setSavingTag(null)
    }
  }

  const confirmDelete = (tag: string, count: number): void => {
    modals.openConfirmModal({
      title: 'Delete Tag',
      children: (
        <Text size="sm">
          Remove "{tag}" from {count} GIF{count === 1 ? '' : 's'}? This cannot be undone.
        </Text>
      ),
      labels: { confirm: 'Delete', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        setSavingTag(tag)
        try {
          await window.api.tags.delete(tag)
          await loadTags()
        } catch (error) {
          notifications.show({
            color: 'red',
            title: 'Failed to delete tag',
            message: String(error)
          })
        } finally {
          setSavingTag(null)
        }
      }
    })
  }

  const mergeTarget =
    editingTag !== null
      ? tags.find((t) => t.tag === editValue.trim() && t.tag !== editingTag)
      : undefined

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Manage Tags"
      radius="lg"
      centered
      size="md"
      overlayProps={{ blur: 4 }}
    >
      <Stack gap="xs">
        <SectionLabel>All Tags ({tags.length})</SectionLabel>
        {loading && (
          <Text size="sm" c="dimmed">
            Loading…
          </Text>
        )}
        {!loading && tags.length === 0 && (
          <Text size="sm" c="dimmed">
            No tags yet.
          </Text>
        )}
        <Stack gap={4}>
          {tags.map(({ tag, count }) => (
            <Stack key={tag} gap={2}>
              <Group justify="space-between" wrap="nowrap" gap="xs">
                {editingTag === tag ? (
                  <TextInput
                    size="xs"
                    autoFocus
                    value={editValue}
                    onChange={(e) => setEditValue(e.currentTarget.value)}
                    onBlur={() => commitRename(tag)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitRename(tag)
                      if (e.key === 'Escape') setEditingTag(null)
                    }}
                    style={{ flex: 1 }}
                  />
                ) : (
                  <Text
                    size="sm"
                    style={{ flex: 1, cursor: 'pointer' }}
                    onClick={() => onViewTag(tag)}
                  >
                    {tag}{' '}
                    <Text span c="dimmed" size="xs">
                      ({count})
                    </Text>
                  </Text>
                )}
                <Group gap={4} wrap="nowrap">
                  <ActionIcon
                    variant="subtle"
                    size="sm"
                    onClick={() => startRename(tag)}
                    loading={savingTag === tag}
                  >
                    <IconPencil size={14} />
                  </ActionIcon>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="sm"
                    onClick={() => confirmDelete(tag, count)}
                    loading={savingTag === tag}
                  >
                    <IconTrash size={14} />
                  </ActionIcon>
                </Group>
              </Group>
              {editingTag === tag && mergeTarget && (
                <Text size="xs" c="orange" pl={4}>
                  Will merge into existing tag "{mergeTarget.tag}" (used by {mergeTarget.count} GIF
                  {mergeTarget.count === 1 ? '' : 's'})
                </Text>
              )}
            </Stack>
          ))}
        </Stack>
      </Stack>
    </Modal>
  )
}
