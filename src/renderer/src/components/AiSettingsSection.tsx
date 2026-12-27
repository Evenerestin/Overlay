import {
  Anchor,
  Button,
  Code,
  Group,
  PasswordInput,
  Progress,
  Stack,
  Switch,
  Text
} from '@mantine/core'
import { useCallback, useEffect, useState } from 'react'
import { AppSettings, IndexProgress, OllamaStatus } from '../../../shared/types'
import { InsightsPanel } from './InsightsPanel'
import { SectionLabel } from './SectionLabel'

interface AiSettingsSectionProps {
  settings: AppSettings
  applyUpdate: (updates: Partial<AppSettings>) => Promise<void>
  /** Called after the library changes (e.g. a duplicate is deleted) so the dashboard can refresh. */
  onMutated?: () => void
}

const OLLAMA_UNREACHABLE: OllamaStatus = {
  running: false,
  visionModel: false,
  embedModel: false
}

function LocalAiSettings({
  settings,
  applyUpdate
}: Pick<AiSettingsSectionProps, 'settings' | 'applyUpdate'>): React.JSX.Element {
  const [status, setStatus] = useState<OllamaStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [progress, setProgress] = useState<IndexProgress | null>(null)

  const checkStatus = useCallback(async (): Promise<void> => {
    setChecking(true)
    try {
      setStatus(await window.api.ai.getOllamaStatus())
    } catch {
      setStatus(OLLAMA_UNREACHABLE)
    } finally {
      setChecking(false)
    }
  }, [])

  useEffect(() => {
    checkStatus()
  }, [checkStatus])

  useEffect(() => {
    window.api.ai
      .getDescribeStatus()
      .then(setProgress)
      .catch(() => undefined)
    return window.api.ai.onDescribeProgress(setProgress)
  }, [])

  const missingModels = status
    ? [!status.visionModel && 'gemma3:4b', !status.embedModel && 'embeddinggemma'].filter(Boolean)
    : []
  const percent =
    progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0

  return (
    <Stack gap="xs">
      <SectionLabel>Lokalne AI (Ollama)</SectionLabel>
      <Switch
        label="Lokalne AI (Ollama)"
        description="Opisuje GIF-y i wyszukuje po opisach na tym komputerze, bez wysyłania obrazów na zewnątrz."
        checked={settings.localAiEnabled}
        // Turning it off stays possible when Ollama is gone.
        disabled={!settings.localAiEnabled && !status?.running}
        onChange={(e) => applyUpdate({ localAiEnabled: e.currentTarget.checked })}
      />
      {status && !status.running && (
        <>
          <Text size="xs" c="red">
            Ollama niedostępna
          </Text>
          <Text size="xs" c="dimmed">
            Zainstaluj Ollamę z{' '}
            <Anchor inherit href="https://ollama.com/download" target="_blank" rel="noreferrer">
              https://ollama.com/download
            </Anchor>
            , potem uruchom: <Code>ollama pull gemma3:4b</Code> i{' '}
            <Code>ollama pull embeddinggemma</Code>
          </Text>
        </>
      )}
      {status?.running && missingModels.length > 0 && (
        <Text size="xs" c="orange">
          Brakuje modelu: {missingModels.join(', ')}
        </Text>
      )}
      {status?.running && missingModels.length === 0 && (
        <Text size="xs" c="green">
          Gotowe
        </Text>
      )}
      {progress?.running && (
        <Stack gap={4}>
          <Progress value={percent} animated />
          <Text size="xs" c="dimmed">
            Opisywanie: {progress.done} / {progress.total}
          </Text>
        </Stack>
      )}
      <Button variant="light" onClick={checkStatus} loading={checking}>
        Sprawdź ponownie
      </Button>
    </Stack>
  )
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
        Automatyczne tagowanie i „Zaproponuj tagi” wysyłają obrazy GIF-ów do Anthropic. Przy
        włączonym lokalnym AI „Zaproponuj tagi” korzysta z Anthropic tylko wtedy, gdy Ollama nie
        jest gotowa, a automatyczne tagowanie jest włączone.
      </Text>
      <LocalAiSettings settings={settings} applyUpdate={applyUpdate} />
    </Stack>
  )
}
