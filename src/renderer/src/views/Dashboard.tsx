import { ActionIcon, Box, Button, Flex, Group, Paper, Select } from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import {
  IconFolderPlus,
  IconGridPattern,
  IconLayoutSidebarRight,
  IconList,
  IconStar,
  IconTag,
  IconTrash
} from '@tabler/icons-react'
import React, { useState } from 'react'
import { GifItem } from '../../../shared/types'
import { DetailsPanel } from '../components/DetailsPanel'
import { GifGrid } from '../components/GifGrid'
import Header from '../components/Header'
import { Sidebar } from '../components/Sidebar'

export default function Dashboard(): React.JSX.Element {
  const [currentFolderId, setCurrentFolderId] = useState<string | null>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch] = useDebouncedValue(searchQuery, 300)
  const [selectedGifs, setSelectedGifs] = useState<string[]>([])
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [sortBy, setSortBy] = useState<'relevance' | 'recent' | 'usage' | 'name' | 'size'>('recent')
  const [showDetails, setShowDetails] = useState(true)

  const handleGifClick = (gif: GifItem) => {
    setSelectedGifs([gif.id])
    setShowDetails(true)
  }

  const handleGifDoubleClick = async (gif: GifItem) => {
    await window.electron.invoke('send-gif', gif.id)
  }

  const handleCreateFolder = async () => {
    const name = prompt('Enter folder name:')
    if (name) {
      await window.electron.invoke('create-folder', { name })
    }
  }

  return (
    <Box style={{ width: '100vw', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <Header searchQuery={searchQuery} onSearchChange={setSearchQuery} />

      <Flex style={{ flex: 1, overflow: 'hidden' }}>
        <Sidebar
          currentFolderId={currentFolderId}
          onFolderSelect={setCurrentFolderId}
          onCreateFolder={handleCreateFolder}
        />

        <Box
          component="main"
          style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}
        >
          <Paper withBorder p="xs">
            <Flex justify="space-between" align="center">
              <Group gap={10}>
                <ActionIcon
                  variant={viewMode === 'grid' ? 'filled' : 'transparent'}
                  color={viewMode === 'grid' ? 'blue' : 'gray'}
                  onClick={() => setViewMode('grid')}
                >
                  <IconGridPattern size={18} />
                </ActionIcon>
                <ActionIcon
                  variant={viewMode === 'list' ? 'filled' : 'transparent'}
                  color={viewMode === 'list' ? 'blue' : 'gray'}
                  onClick={() => setViewMode('list')}
                >
                  <IconList size={18} />
                </ActionIcon>
              </Group>

              <Group gap="xs">
                <span style={{ fontSize: '14px' }}>Sort:</span>
                <Select
                  value={sortBy}
                  onChange={(value) => setSortBy(value as any)}
                  autoSelectOnBlur
                  allowDeselect={false}
                  data={[
                    { value: 'recent', label: 'Recent' },
                    { value: 'usage', label: 'Most Used' },
                    { value: 'name', label: 'Name' }
                  ]}
                  style={{ minWidth: 150 }}
                />
              </Group>

              <ActionIcon
                variant={showDetails ? 'filled' : 'transparent'}
                color={showDetails ? 'blue' : 'gray'}
                onClick={() => setShowDetails(!showDetails)}
              >
                <IconLayoutSidebarRight size={18} />
              </ActionIcon>
            </Flex>
          </Paper>

          <Box style={{ flex: 1, overflow: 'auto' }}>
            <GifGrid
              folderId={currentFolderId}
              searchQuery={debouncedSearch}
              sortBy={sortBy}
              viewMode={viewMode}
              onGifClick={handleGifClick}
              onGifDoubleClick={handleGifDoubleClick}
              selectedGifs={selectedGifs}
              onSelectionChange={setSelectedGifs}
            />
          </Box>
        </Box>

        {showDetails && (
          <DetailsPanel selectedGifs={selectedGifs} onClose={() => setShowDetails(false)} />
        )}
      </Flex>

      {selectedGifs.length > 0 && (
        <Paper withBorder p="sm">
          <Group gap="md">
            <span style={{ fontSize: '14px', fontWeight: 'bold' }}>
              {selectedGifs.length} selected
            </span>
            <Button size="sm" variant="outline" leftSection={<IconFolderPlus size={16} />}>
              Add to Folder
            </Button>
            <Button size="sm" variant="outline" leftSection={<IconTag size={16} />}>
              Add Tags
            </Button>
            <Button size="sm" variant="outline" leftSection={<IconStar size={16} />}>
              Favorite
            </Button>
            <Button size="sm" variant="outline" color="red" leftSection={<IconTrash size={16} />}>
              Delete
            </Button>
            <Button size="sm" variant="subtle" onClick={() => setSelectedGifs([])}>
              Clear
            </Button>
          </Group>
        </Paper>
      )}
    </Box>
  )
}
