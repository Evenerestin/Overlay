import { Button, Group, Image, Loader, Modal, Stack, Text, TextInput } from '@mantine/core'
import { modals } from '@mantine/modals'
import { notifications } from '@mantine/notifications'
import { useCallback, useEffect, useState } from 'react'
import { GifItem, GifKey } from '../../../shared/types'

interface InsightsPanelProps {
  opened: boolean
  onClose: () => void
  /** 'clusters' groups unsorted gifs; 'duplicates' lists near-identical gifs. */
  mode: 'clusters' | 'duplicates'
  onMutated?: () => void
}

type ResolvedGroup = GifItem[]

function thumbSrc(gif: GifItem): string {
  return gif.type === 'local' ? `local-file:///${gif.filePath.replace(/\\/g, '/')}` : gif.url
}

export function InsightsPanel({
  opened,
  onClose,
  mode,
  onMutated
}: InsightsPanelProps): React.JSX.Element {
  const [groups, setGroups] = useState<ResolvedGroup[]>([])
  const [loading, setLoading] = useState(false)
  const [names, setNames] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const keys: GifKey[][] =
        mode === 'clusters'
          ? await window.api.ai.clusterUnsorted()
          : await window.api.ai.findDuplicates()
      const resolved = await Promise.all(
        keys.map(async (group) => {
          const details = await Promise.all(group.map((k) => window.api.gifs.getDetails(k.id)))
          return details.flatMap((d) => (d ? [d.gif] : []))
        })
      )
      setGroups(resolved.filter((g) => g.length > 0))
      setNames({})
    } catch (error) {
      notifications.show({ color: 'red', title: 'Błąd analizy', message: String(error) })
    } finally {
      setLoading(false)
    }
  }, [mode])

  useEffect(() => {
    if (opened) load()
  }, [opened, load])

  const handleCreateFolder = async (index: number): Promise<void> => {
    const name = (names[index] ?? '').trim()
    if (!name) return
    setBusy(index)
    try {
      const folder = await window.api.folders.create({ name })
      await Promise.all(
        groups[index].map((g) => window.api.gifs.assignToFolder(g.id, folder.id, g.type))
      )
      onMutated?.()
      await load()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Nie udało się utworzyć folderu',
        message: String(error)
      })
    } finally {
      setBusy(null)
    }
  }

  const confirmDelete = (gif: GifItem): void => {
    modals.openConfirmModal({
      title: 'Usuń GIF',
      children: <Text size="sm">Usunąć ten GIF? Tej operacji nie można cofnąć.</Text>,
      labels: { confirm: 'Usuń', cancel: 'Anuluj' },
      confirmProps: { color: 'red' },
      onConfirm: () => handleDelete(gif)
    })
  }

  const handleDelete = async (gif: GifItem): Promise<void> => {
    try {
      await window.api.gifs.delete(gif.id, gif.type)
      onMutated?.()
      await load()
    } catch (error) {
      notifications.show({
        color: 'red',
        title: 'Nie udało się usunąć GIF-a',
        message: String(error)
      })
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={mode === 'clusters' ? 'Grupy podobnych GIF-ów' : 'Duplikaty'}
      size="lg"
      radius="lg"
      centered
    >
      {loading ? (
        <Group justify="center" p="md">
          <Loader size="sm" />
        </Group>
      ) : groups.length === 0 ? (
        <Text size="sm" c="dimmed">
          {mode === 'clusters' ? 'Nie znaleziono grup.' : 'Nie znaleziono duplikatów.'}
        </Text>
      ) : (
        <Stack gap="md">
          {groups.map((group, index) => (
            <Stack key={group.map((g) => g.id).join('|')} gap="xs">
              <Group gap="xs">
                {group.map((gif) => (
                  <Stack key={gif.id} gap={2} align="center">
                    <Image src={thumbSrc(gif)} w={72} h={72} radius="sm" fit="cover" />
                    {mode === 'duplicates' && (
                      <Button
                        size="compact-xs"
                        color="red"
                        variant="subtle"
                        onClick={() => confirmDelete(gif)}
                      >
                        Usuń
                      </Button>
                    )}
                  </Stack>
                ))}
              </Group>
              {mode === 'clusters' && (
                <Group gap="xs">
                  <TextInput
                    size="xs"
                    placeholder="Nazwa folderu"
                    value={names[index] ?? ''}
                    onChange={(e) => {
                      const value = e.currentTarget.value
                      setNames((prev) => ({ ...prev, [index]: value }))
                    }}
                  />
                  <Button
                    size="xs"
                    variant="light"
                    loading={busy === index}
                    disabled={!(names[index] ?? '').trim()}
                    onClick={() => handleCreateFolder(index)}
                  >
                    Utwórz folder z grupy
                  </Button>
                </Group>
              )}
            </Stack>
          ))}
        </Stack>
      )}
    </Modal>
  )
}
