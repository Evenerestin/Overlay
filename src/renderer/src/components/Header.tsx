import {
  ActionIcon,
  Flex,
  Group,
  Paper,
  Text,
  TextInput,
  useMantineColorScheme
} from '@mantine/core'
import {
  IconGif,
  IconMoon,
  IconSearch,
  IconSettings,
  IconStack2,
  IconSun,
  IconX
} from '@tabler/icons-react'

interface HeaderProps {
  searchQuery: string
  onSearchChange: (value: string) => void
}

export default function Header({ searchQuery, onSearchChange }: HeaderProps): React.JSX.Element {
  const { colorScheme, toggleColorScheme } = useMantineColorScheme()

  return (
    <Paper withBorder component="header" p="sm" px="md">
      <Flex justify="space-between" align="center">
        <Group gap="md" align="center">
          <IconGif size={32} />
          <Text fw={400} lts={2}>
            Manager
          </Text>
        </Group>

        <Group gap="xs">
          <TextInput
            placeholder="Search all GIFs..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.currentTarget.value)}
            leftSection={<IconSearch size={18} />}
            rightSection={
              searchQuery && (
                <ActionIcon size="sm" onClick={() => onSearchChange('')} variant="subtle">
                  <IconX size={16} />
                </ActionIcon>
              )
            }
            style={{ flex: 1, minWidth: 450 }}
          />
          <ActionIcon
            onClick={() => window.electron.send('toggle-overlay')}
            title="Toggle Overlay (Ctrl+Shift+Space)"
            variant="subtle"
          >
            <IconStack2 size={20} />
          </ActionIcon>
        </Group>

        <Group gap="xs">
          {/* <ActionIcon
            onClick={() => window.electron.send('toggle-overlay')}
            title="Toggle Overlay (Ctrl+Shift+Space)"
            variant="subtle"
          >
            <IconStack2 size={20} />
          </ActionIcon> */}
          <ActionIcon
            onClick={() => toggleColorScheme()}
            title="Toggle Dark/Light Mode"
            variant="subtle"
          >
            {colorScheme === 'dark' ? <IconSun size={20} /> : <IconMoon size={20} />}
          </ActionIcon>
          <ActionIcon onClick={() => window.electron.invoke('open-settings')} variant="subtle">
            <IconSettings size={20} />
          </ActionIcon>
        </Group>
      </Flex>
    </Paper>
  )
}
