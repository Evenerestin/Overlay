import { Button, Progress, Stack, Switch, Text } from '@mantine/core'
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
      {/* Task 6: the API-key field and the "auto-tag" (aiTaggingEnabled) switch go here. */}
    </Stack>
  )
}
