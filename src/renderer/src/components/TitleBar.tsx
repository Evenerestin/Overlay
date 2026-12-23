import { ActionIcon, Box, Group, Text, useComputedColorScheme } from '@mantine/core'
import { IconGif, IconMinus, IconSquare, IconSquares, IconX } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { getDashboardGlassPanelStyle } from '../theme/glass'

const TITLE_BAR_HEIGHT = 32

export function TitleBar(): React.JSX.Element {
  const computedColorScheme = useComputedColorScheme('light')
  const [isMaximized, setIsMaximized] = useState(false)

  useEffect(() => {
    window.api.windowControls.isMaximized().then(setIsMaximized)
    return window.api.windowControls.onMaximizedChange(setIsMaximized)
  }, [])

  return (
    <Box
      component="header"
      style={{
        ...getDashboardGlassPanelStyle(computedColorScheme),
        height: TITLE_BAR_HEIGHT,
        borderWidth: 0,
        borderBottomWidth: 1,
        borderStyle: 'solid',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        // Makes the whole bar draggable by default; interactive children
        // (buttons below) opt back out with WebkitAppRegion: 'no-drag'.
        WebkitAppRegion: 'drag'
      }}
    >
      <Group gap={6} pl="sm" style={{ WebkitAppRegion: 'drag' }}>
        <IconGif size={14} color="var(--mantine-color-accent-5)" />
        <Text size="xs" fw={500} c="dimmed">
          Overlay
        </Text>
      </Group>

      <Group gap={0} style={{ WebkitAppRegion: 'no-drag', height: '100%' }}>
        <TitleBarButton onClick={() => window.api.windowControls.minimize()} label="Minimize">
          <IconMinus size={14} />
        </TitleBarButton>
        <TitleBarButton
          onClick={() => window.api.windowControls.toggleMaximize()}
          label={isMaximized ? 'Restore' : 'Maximize'}
        >
          {isMaximized ? <IconSquares size={13} /> : <IconSquare size={12} />}
        </TitleBarButton>
        <TitleBarButton onClick={() => window.api.windowControls.close()} label="Close" danger>
          <IconX size={15} />
        </TitleBarButton>
      </Group>
    </Box>
  )
}

interface TitleBarButtonProps {
  onClick: () => void
  label: string
  danger?: boolean
  children: React.ReactNode
}

function TitleBarButton({ onClick, label, danger, children }: TitleBarButtonProps) {
  return (
    <ActionIcon
      variant="subtle"
      color={danger ? 'red' : 'gray'}
      radius={0}
      onClick={onClick}
      title={label}
      style={{ width: 46, height: '100%' }}
    >
      {children}
    </ActionIcon>
  )
}
