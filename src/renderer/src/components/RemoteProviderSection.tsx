import { Anchor, Button, Group, PasswordInput, SegmentedControl, Stack, Text } from '@mantine/core'
import { useEffect, useState } from 'react'
import { AppSettings, GifProviderId } from '../../../shared/types'
import { SectionLabel } from './SectionLabel'

const PROVIDERS: { id: GifProviderId; label: string; keyUrl: string }[] = [
  { id: 'klipy', label: 'KLIPY', keyUrl: 'https://partner.klipy.com/' },
  { id: 'giphy', label: 'GIPHY', keyUrl: 'https://developers.giphy.com/dashboard/' }
]

interface RemoteProviderSectionProps {
  settings: AppSettings
  applyUpdate: (updates: Partial<AppSettings>) => Promise<void>
}

export function RemoteProviderSection({
  settings,
  applyUpdate
}: RemoteProviderSectionProps): React.JSX.Element {
  return (
    <Stack gap="xs">
      <SectionLabel>Źródło GIF-ów</SectionLabel>
      <SegmentedControl
        value={settings.gifProvider}
        onChange={(value) => applyUpdate({ gifProvider: value as GifProviderId })}
        data={PROVIDERS.map(({ id, label }) => ({ value: id, label }))}
      />
      {PROVIDERS.map((provider) => (
        <ProviderKeyInput key={provider.id} {...provider} />
      ))}
      <Text size="xs" c="dimmed">
        Darmowy klucz testowy: ok. 100 zapytań na godzinę.
      </Text>
    </Stack>
  )
}

function ProviderKeyInput({ id, label, keyUrl }: (typeof PROVIDERS)[number]): React.JSX.Element {
  const [hasKey, setHasKey] = useState(false)
  const [keyInput, setKeyInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    window.api.remote
      .hasKey(id)
      .then(setHasKey)
      .catch(() => undefined)
  }, [id])

  const saveKey = async (value: string | null): Promise<void> => {
    setError(null)
    try {
      await window.api.remote.setKey(id, value)
      setHasKey(await window.api.remote.hasKey(id))
      setKeyInput('')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Stack gap={4}>
      <PasswordInput
        label={`Klucz API ${label}`}
        value={keyInput}
        onChange={(e) => setKeyInput(e.currentTarget.value)}
        error={error}
      />
      <Group gap="xs">
        <Button
          variant="light"
          size="xs"
          onClick={() => saveKey(keyInput.trim())}
          disabled={!keyInput.trim()}
        >
          Zapisz
        </Button>
        {hasKey && (
          <>
            <Button variant="subtle" color="red" size="xs" onClick={() => saveKey(null)}>
              Usuń
            </Button>
            <Text size="xs" c="green">
              Klucz zapisany
            </Text>
          </>
        )}
      </Group>
      <Anchor href={keyUrl} target="_blank" rel="noreferrer" size="xs">
        {keyUrl}
      </Anchor>
    </Stack>
  )
}
