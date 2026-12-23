import { Button, Group, PasswordInput, Progress, Stack, Switch, Text } from '@mantine/core'
import { useEffect, useState } from 'react'
import { AppSettings, IndexProgress } from '../../../shared/types'
import { InsightsPanel } from './InsightsPanel'
import { SectionLabel } from './SectionLabel'

interface AiSettingsSectionProps {
  settings: AppSettings
  applyUpdate: (updates: Partial<AppSettings>) => Promise<void>
  /** Called after the library changes (e.g. a duplicate is deleted) so the dashboard can refresh. */
  onMutated?: () => void
}

export function AiSettingsSection({
  settings,
  applyUpdate,
  onMutated
}: AiSettingsSectionProps): React.JSX.Element {
  const [progress, setProgress] = useState<IndexProgress | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [duplicatesOpen, setDuplicatesOpen] = useState(false)
  const [hasKey, setHasKey] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [keyStatus, setKeyStatus] = useState<string | null>(null)
  const [keyError, setKeyError] = useState<string | null>(null)

  useEffect(() => {
    window.api.ai
      .hasApiKey()
      .then(setHasKey)
      .catch(() => undefined)
  }, [])

  const saveKey = async (value: string | null): Promise<void> => {
    setKeyError(null)
    setKeyStatus(null)
    try {
      await window.api.ai.setApiKey(value)
      const stored = await window.api.ai.hasApiKey()
      setHasKey(stored)
      setKeyInput('')
      setKeyStatus(stored ? 'Klucz zapisany' : 'Klucz usunięty')
      if (!stored && settings.aiTaggingEnabled) await applyUpdate({ aiTaggingEnabled: false })
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : String(err))
    }
  }

  useEffect(() => {
    window.api.ai
      .getIndexStatus()
      .then(setProgress)
      .catch(() => undefined)
    return window.api.ai.onIndexProgress(setProgress)
  }, [])

  const handleReindex = async (): Promise<void> => {
    setError(null)
    try {
      await window.api.ai.reindex()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const running = progress?.running ?? false
  const percent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <Stack gap="xs">
      <SectionLabel>AI</SectionLabel>
      <Switch
        label="Wyszukiwanie semantyczne"
        description="Wyszukuje GIF-y po znaczeniu, a nie tylko po tytule i tagach. Przy pierwszym włączeniu pobierany jest model (ok. 150 MB) i indeksowana cała biblioteka."
        checked={settings.semanticSearchEnabled}
        onChange={(e) => applyUpdate({ semanticSearchEnabled: e.currentTarget.checked })}
      />
      {settings.semanticSearchEnabled && (
        <>
          {running && progress && (
            <Stack gap={4}>
              <Progress value={percent} animated />
              <Text size="xs" c="dimmed">
                Indeksowanie: {progress.done} / {progress.total}
              </Text>
            </Stack>
          )}
          <Button variant="light" onClick={handleReindex} disabled={running}>
            Przebuduj indeks
          </Button>
          <Button variant="light" onClick={() => setDuplicatesOpen(true)} disabled={running}>
            Znajdź duplikaty
          </Button>
          <InsightsPanel
            opened={duplicatesOpen}
            onClose={() => setDuplicatesOpen(false)}
            mode="duplicates"
            onMutated={onMutated}
          />
          {error && (
            <Text size="xs" c="red">
              {error}
            </Text>
          )}
        </>
      )}
      <PasswordInput
        label="Klucz API Anthropic"
        description="Potrzebny do proponowania tagów. Klucz jest szyfrowany przez system i nigdy nie jest wyświetlany."
        placeholder={hasKey ? 'Klucz zapisany — wpisz nowy, aby zmienić' : 'sk-ant-...'}
        value={keyInput}
        onChange={(e) => setKeyInput(e.currentTarget.value)}
      />
      <Group gap="xs">
        <Button variant="light" onClick={() => saveKey(keyInput)} disabled={!keyInput.trim()}>
          Zapisz klucz
        </Button>
        {hasKey && (
          <Button variant="subtle" color="red" onClick={() => saveKey(null)}>
            Usuń klucz
          </Button>
        )}
      </Group>
      {keyStatus && (
        <Text size="xs" c="green">
          {keyStatus}
        </Text>
      )}
      {keyError && (
        <Text size="xs" c="red">
          {keyError}
        </Text>
      )}
      <Switch
        label="Automatycznie taguj nowe GIF-y"
        description="Klatki dodawanych GIF-ów są wysyłane do Anthropic (Claude) w celu zaproponowania tagów i opisu."
        checked={settings.aiTaggingEnabled}
        disabled={!hasKey}
        onChange={(e) => applyUpdate({ aiTaggingEnabled: e.currentTarget.checked })}
      />
      <Text size="xs" c="dimmed">
        „Zaproponuj tagi” i automatyczne tagowanie wysyłają obrazy GIF-ów do Anthropic.
      </Text>
    </Stack>
  )
}
