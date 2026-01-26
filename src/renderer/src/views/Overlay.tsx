import { ActionIcon, Box, Flex, Group, Paper, Text, TextInput } from '@mantine/core'
import { IconInfoCircle, IconSearch, IconX } from '@tabler/icons-react'
import React, { useEffect, useState } from 'react'
import { GifItem } from '../../../shared/types'
import { GifGrid } from '../components/GifGrid'

export default function Overlay(): React.JSX.Element {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedGifs, setSelectedGifs] = useState<string[]>([])

  useEffect(() => {
    // ESC key handler for overlay mode
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseOverlay()
      }
    }
    window.addEventListener('keydown', handleEscape)
    return () => window.removeEventListener('keydown', handleEscape)
  }, [])

  const handleGifClick = (gif: GifItem) => {
    setSelectedGifs([gif.id])
  }

  const handleGifDoubleClick = async (gif: GifItem) => {
    await window.electron.invoke('send-gif', gif.id)
    // Close overlay after sending GIF
    window.electron.send('close-overlay')
  }

  const handleCloseOverlay = () => {
    window.electron.send('close-overlay')
  }

  return (
    <Box style={{ width: '100vw', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* Overlay Header */}
      <Paper withBorder p="md">
        <Flex gap="md" align="center">
          <TextInput
            size="lg"
            style={{ flex: 1 }}
            placeholder="Search GIFs... (Ctrl+Shift+Space to close)"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.currentTarget.value)}
            autoFocus
            leftSection={<IconSearch size={20} />}
            rightSection={
              searchQuery && (
                <ActionIcon size="sm" onClick={() => setSearchQuery('')} variant="subtle">
                  <IconX size={16} />
                </ActionIcon>
              )
            }
          />
          <ActionIcon color="red" onClick={handleCloseOverlay} size="lg">
            <IconX size={24} />
          </ActionIcon>
        </Flex>
      </Paper>

      {/* Overlay GIF Grid */}
      <Box style={{ flex: 1, overflow: 'auto' }}>
        <GifGrid
          folderId="all"
          searchQuery={searchQuery}
          sortBy="recent"
          viewMode="grid"
          onGifClick={handleGifClick}
          onGifDoubleClick={handleGifDoubleClick}
          selectedGifs={selectedGifs}
          onSelectionChange={setSelectedGifs}
        />
      </Box>

      {/* Overlay hint */}
      <Paper withBorder p="xs">
        <Group gap="xs" justify="center">
          <IconInfoCircle size={14} />
          <Text size="sm">
            Double-click a GIF to send to Discord • ESC or Ctrl+Shift+Space to close
          </Text>
        </Group>
      </Paper>
    </Box>
  )
}
