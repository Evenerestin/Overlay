import { Button, Modal, Stack, TagsInput } from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useEffect, useState } from 'react'

interface TagEditorModalProps {
  opened: boolean
  initialTags: string[]
  onClose: () => void
  onSave: (tags: string[]) => Promise<void>
}

export function TagEditorModal({ opened, initialTags, onClose, onSave }: TagEditorModalProps) {
  const [tags, setTags] = useState<string[]>(initialTags)
  const [suggestions, setSuggestions] = useState<string[]>([])
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!opened) return
    setTags(initialTags)
    window.api.search
      .getSuggestedTags('')
      .then(setSuggestions)
      .catch((error) => {
        console.error('Failed to load tag suggestions:', error)
      })
  }, [opened, initialTags])

  const handleSave = async () => {
    setSaving(true)
    try {
      await onSave(tags)
      onClose()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Failed to update tags',
        message: String(error)
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Edit Tags" radius="lg" centered>
      <Stack>
        <TagsInput
          data={suggestions}
          value={tags}
          onChange={setTags}
          placeholder="Add a tag and press Enter"
          autoFocus
        />
        <Button fullWidth onClick={handleSave} loading={saving}>
          Save
        </Button>
      </Stack>
    </Modal>
  )
}
