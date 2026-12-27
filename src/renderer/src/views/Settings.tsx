import {
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Switch,
  Text,
  TextInput,
  useMantineColorScheme
} from '@mantine/core'
import { modals } from '@mantine/modals'
import { useEffect, useState } from 'react'
import { AppSettings } from '../../../shared/types'
import { AiSettingsSection } from '../components/AiSettingsSection'
import { RemoteProviderSection } from '../components/RemoteProviderSection'
import { SectionLabel } from '../components/SectionLabel'

interface SettingsProps {
  opened: boolean
  onClose: () => void
  onDataCleared?: () => void
}

export function Settings({ opened, onClose, onDataCleared }: SettingsProps): React.JSX.Element {
  const { setColorScheme } = useMantineColorScheme()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [hotkeyInput, setHotkeyInput] = useState('')
  const [hotkeyError, setHotkeyError] = useState<string | null>(null)
  const [savingHotkey, setSavingHotkey] = useState(false)
  const [clearing, setClearing] = useState(false)

  useEffect(() => {
    if (!opened) return
    window.api.system.getSettings().then((loaded) => {
      setSettings(loaded)
      setHotkeyInput(loaded.hotkey)
    })
  }, [opened])

  const applyUpdate = async (updates: Partial<AppSettings>): Promise<void> => {
    const updated = await window.api.system.updateSettings(updates)
    setSettings(updated)
  }

  const handleThemeChange = async (value: string | null): Promise<void> => {
    if (!value) return
    const theme = value as AppSettings['theme']
    setColorScheme(theme)
    await applyUpdate({ theme })
  }

  const handleHotkeySave = async (): Promise<void> => {
    setHotkeyError(null)
    setSavingHotkey(true)
    try {
      await applyUpdate({ hotkey: hotkeyInput })
    } catch (error) {
      setHotkeyError(error instanceof Error ? error.message : String(error))
    } finally {
      setSavingHotkey(false)
    }
  }

  const handleChooseDownloadDir = async (): Promise<void> => {
    const dir = await window.api.system.chooseDirectory()
    if (dir) {
      await applyUpdate({ downloadDir: dir })
    }
  }

  const handleClearData = (): void => {
    modals.openConfirmModal({
      title: 'Clear All Data',
      children: <Text size="sm">Delete all GIFs and bookmarks? This cannot be undone.</Text>,
      labels: { confirm: 'Delete Everything', cancel: 'Cancel' },
      confirmProps: { color: 'red' },
      onConfirm: async () => {
        setClearing(true)
        try {
          await window.api.gifs.deleteAll()
          onDataCleared?.()
        } finally {
          setClearing(false)
        }
      }
    })
  }

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title="Settings"
      radius="lg"
      centered
      size="md"
      overlayProps={{ blur: 4 }}
    >
      {settings && (
        <Stack gap="lg">
          <Stack gap="xs">
            <SectionLabel>Theme</SectionLabel>
            <Select
              value={settings.theme}
              onChange={handleThemeChange}
              data={[
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
                { value: 'auto', label: 'Match system' }
              ]}
              allowDeselect={false}
            />
          </Stack>

          <Stack gap="xs">
            <SectionLabel>Global Hotkey</SectionLabel>
            <Group gap="xs" align="flex-start">
              <TextInput
                style={{ flex: 1 }}
                value={hotkeyInput}
                onChange={(e) => setHotkeyInput(e.currentTarget.value)}
                placeholder="CommandOrControl+Shift+Space"
                error={hotkeyError}
              />
              <Button
                onClick={handleHotkeySave}
                loading={savingHotkey}
                disabled={!hotkeyInput.trim()}
              >
                Save
              </Button>
            </Group>
            <Text size="xs" c="dimmed">
              Uses Electron accelerator syntax, e.g. CommandOrControl+Shift+Space
            </Text>
          </Stack>

          <Stack gap="xs">
            <SectionLabel>Download Directory</SectionLabel>
            <Group gap="xs">
              <TextInput style={{ flex: 1 }} value={settings.downloadDir ?? 'Default'} readOnly />
              <Button variant="light" onClick={handleChooseDownloadDir}>
                Browse...
              </Button>
            </Group>
          </Stack>

          <Switch
            label="Auto-paste GIFs from the overlay"
            description="Simulates Ctrl+V into whatever window was focused before you opened the overlay. Windows only, and won't work if that app is running as administrator."
            checked={settings.autoPasteEnabled}
            onChange={(e) => applyUpdate({ autoPasteEnabled: e.currentTarget.checked })}
          />

          <RemoteProviderSection settings={settings} applyUpdate={applyUpdate} />

          <AiSettingsSection
            settings={settings}
            applyUpdate={applyUpdate}
            onMutated={onDataCleared}
          />

          <Stack gap="xs">
            <SectionLabel c="red">Danger Zone</SectionLabel>
            <Button color="red" variant="light" onClick={handleClearData} loading={clearing}>
              Clear All Data
            </Button>
          </Stack>
        </Stack>
      )}
    </Modal>
  )
}
