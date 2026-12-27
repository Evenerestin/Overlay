import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Flex,
  Group,
  Select,
  Text,
  useComputedColorScheme
} from '@mantine/core'
import { useDebouncedValue } from '@mantine/hooks'
import { IconGridPattern, IconLayoutSidebarRight, IconList, IconX } from '@tabler/icons-react'
import React, { useEffect, useState } from 'react'
import { GifItem } from '../../../shared/types'
import { DetailsPanel } from '../components/DetailsPanel'
import { GifGrid } from '../components/GifGrid'
import Header from '../components/Header'
import { InsightsPanel } from '../components/InsightsPanel'
import { Sidebar } from '../components/Sidebar'
import { TagManager } from '../components/TagManager'
import { TitleBar } from '../components/TitleBar'
import { getAppWindowBackground, getDashboardGlassPanelStyle } from '../theme/glass'
import { Settings } from './Settings'

type SortOption = 'relevance' | 'recent' | 'usage' | 'name' | 'size'

const SORT_OPTIONS: SortOption[] = ['relevance', 'recent', 'usage', 'name', 'size']

function isSortOption(value: string | null): value is SortOption {
  return value !== null && (SORT_OPTIONS as string[]).includes(value)
}

export default function Dashboard(): React.JSX.Element {
  const computedColorScheme = useComputedColorScheme('light')
  const [currentFolderId, setCurrentFolderId] = useState<string | null>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearch] = useDebouncedValue(searchQuery, 300)
  const [selectedGifs, setSelectedGifs] = useState<string[]>([])
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid')
  const [sortBy, setSortBy] = useState<SortOption>('recent')
  const [showDetails, setShowDetails] = useState(true)
  const [showSettings, setShowSettings] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)
  const [tagFilter, setTagFilter] = useState<string | null>(null)
  const [showTagManager, setShowTagManager] = useState(false)

  const [semanticEnabled, setSemanticEnabled] = useState(false)
  const [showClusters, setShowClusters] = useState(false)

  useEffect(() => {
    // Re-read when Settings closes, since that's where the toggle lives.
    if (showSettings) return
    window.api.system
      .getSettings()
      .then((s) => setSemanticEnabled(s.semanticSearchEnabled))
      .catch(() => undefined)
  }, [showSettings])

  const handleGifClick = (gif: GifItem) => {
    setSelectedGifs([gif.id])
    setShowDetails(true)
  }

  const handleGifDoubleClick = async (gif: GifItem) => {
    await window.api.gifs.send(gif.id)
  }

  return (
    <Box
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: getAppWindowBackground(computedColorScheme)
      }}
    >
      <TitleBar />
      <Header
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onOpenSettings={() => setShowSettings(true)}
      />
      <Settings
        opened={showSettings}
        onClose={() => setShowSettings(false)}
        onDataCleared={() => setRefreshToken((t) => t + 1)}
      />

      <Flex style={{ flex: 1, overflow: 'hidden' }}>
        <Sidebar
          currentFolderId={currentFolderId}
          onFolderSelect={(folderId) => {
            setCurrentFolderId(folderId)
            setTagFilter(null)
          }}
          onOpenTagManager={() => setShowTagManager(true)}
        />

        <Box
          component="main"
          style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}
        >
          <Box
            p="xs"
            style={{
              ...getDashboardGlassPanelStyle(computedColorScheme),
              borderWidth: 0,
              borderBottomWidth: 1,
              borderStyle: 'solid'
            }}
          >
            <Flex justify="space-between" align="center">
              <Group gap={10}>
                <ActionIcon
                  variant={viewMode === 'grid' ? 'filled' : 'transparent'}
                  color={viewMode === 'grid' ? 'accent' : 'gray'}
                  onClick={() => setViewMode('grid')}
                >
                  <IconGridPattern size={18} />
                </ActionIcon>
                <ActionIcon
                  variant={viewMode === 'list' ? 'filled' : 'transparent'}
                  color={viewMode === 'list' ? 'accent' : 'gray'}
                  onClick={() => setViewMode('list')}
                >
                  <IconList size={18} />
                </ActionIcon>
              </Group>

              {tagFilter && (
                <Badge
                  size="lg"
                  variant="light"
                  rightSection={
                    <IconX
                      size={12}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setTagFilter(null)}
                    />
                  }
                >
                  {tagFilter}
                </Badge>
              )}

              {semanticEnabled && currentFolderId === 'unorganized' && (
                <Button size="xs" variant="light" onClick={() => setShowClusters(true)}>
                  Pogrupuj
                </Button>
              )}

              <Group gap="xs">
                <Text size="sm" c="dimmed">
                  Sort:
                </Text>
                <Select
                  value={sortBy}
                  onChange={(value) => {
                    if (isSortOption(value)) setSortBy(value)
                  }}
                  autoSelectOnBlur
                  allowDeselect={false}
                  data={[
                    { value: 'relevance', label: 'Relevance' },
                    { value: 'recent', label: 'Recent' },
                    { value: 'usage', label: 'Most Used' },
                    { value: 'name', label: 'Name' },
                    { value: 'size', label: 'File Size' }
                  ]}
                  style={{ minWidth: 150 }}
                />
              </Group>

              <ActionIcon
                variant={showDetails ? 'filled' : 'transparent'}
                color={showDetails ? 'accent' : 'gray'}
                onClick={() => setShowDetails(!showDetails)}
              >
                <IconLayoutSidebarRight size={18} />
              </ActionIcon>
            </Flex>
          </Box>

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
              refreshToken={refreshToken}
              includeTags={tagFilter ? [tagFilter] : undefined}
              onTagClick={setTagFilter}
            />
          </Box>
        </Box>

        {showDetails && (
          <DetailsPanel
            selectedGifs={selectedGifs}
            onClose={() => setShowDetails(false)}
            onMutated={() => setRefreshToken((t) => t + 1)}
          />
        )}
      </Flex>

      <InsightsPanel
        opened={showClusters}
        onClose={() => setShowClusters(false)}
        mode="clusters"
        onMutated={() => setRefreshToken((t) => t + 1)}
      />

      <TagManager
        opened={showTagManager}
        onClose={() => setShowTagManager(false)}
        onViewTag={(tag) => {
          setTagFilter(tag)
          setShowTagManager(false)
        }}
      />
    </Box>
  )
}
