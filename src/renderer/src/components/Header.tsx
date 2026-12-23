import {
  ActionIcon,
  Box,
  Flex,
  Group,
  Text,
  TextInput,
  useComputedColorScheme,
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
import { getDashboardGlassPanelStyle } from '../theme/glass'

interface HeaderProps {
  searchQuery: string
  onSearchChange: (value: string) => void
  onOpenSettings: () => void
}

export default function Header({
  searchQuery,
  onSearchChange,
  onOpenSettings
}: HeaderProps): React.JSX.Element {
  const { colorScheme, toggleColorScheme } = useMantineColorScheme()
  const computedColorScheme = useComputedColorScheme('light')

  return (
    <Box
      component="header"
      p="sm"
      px="md"
      style={{
        ...getDashboardGlassPanelStyle(computedColorScheme),
        borderWidth: 0,
        borderBottomWidth: 1,
        borderStyle: 'solid'
      }}
    >
      <Flex justify="space-between" align="center">
        <Group gap="md" align="center">
          <IconGif size={32} color="var(--mantine-color-accent-5)" />
          <Text fw={600} lts={2}>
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
            onClick={() => window.api.overlay.toggle()}
            title="Toggle Overlay (Ctrl+Shift+Space)"
            variant="subtle"
          >
            <IconStack2 size={20} />
          </ActionIcon>
        </Group>

        <Group gap="xs">
          <ActionIcon
            onClick={() => toggleColorScheme()}
            title="Toggle Dark/Light Mode"
            variant="subtle"
          >
            {colorScheme === 'dark' ? <IconSun size={20} /> : <IconMoon size={20} />}
          </ActionIcon>
          <ActionIcon onClick={onOpenSettings} variant="subtle">
            <IconSettings size={20} />
          </ActionIcon>
        </Group>
      </Flex>
    </Box>
  )
}
