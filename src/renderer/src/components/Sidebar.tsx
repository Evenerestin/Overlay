import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  TextInput,
  useMantineTheme
} from '@mantine/core'
import { useForm } from '@mantine/form'
import {
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconFolder,
  IconFolderPlus,
  IconFolderX,
  IconInfinity,
  IconLayoutGrid,
  IconStar,
  IconTrash
} from '@tabler/icons-react'
import { useEffect, useRef, useState } from 'react'
import { useDrag, useDrop } from 'react-dnd'
import { Folder, FolderTreeNode, SYSTEM_FOLDERS } from '../../../shared/types'

interface SidebarProps {
  currentFolderId: string | null
  onFolderSelect: (folderId: string | null) => void
  onCreateFolder?: () => void
}

export function Sidebar({ currentFolderId, onFolderSelect, onCreateFolder }: SidebarProps) {
  const [folderTree, setFolderTree] = useState<FolderTreeNode[]>([])
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set())
  const [creating, setCreating] = useState(false)
  const [modalOpen, setModalOpen] = useState(false)
  const { values, setFieldValue, reset, onSubmit } = useForm({
    initialValues: { folderName: '' },
    validate: {
      folderName: (value) => (value.trim().length === 0 ? 'Folder name is required' : null)
    }
  })

  useEffect(() => {
    loadFolderTree()
  }, [])

  const loadFolderTree = async () => {
    const tree = await window.electron.invoke('get-folder-tree')
    setFolderTree(tree)
  }

  const toggleFolder = (folderId: string) => {
    const newExpanded = new Set(expandedFolders)
    if (newExpanded.has(folderId)) {
      newExpanded.delete(folderId)
    } else {
      newExpanded.add(folderId)
    }
    setExpandedFolders(newExpanded)
  }

  return (
    <>
      <Paper
        withBorder
        style={{ width: 280, height: '100%', display: 'flex', flexDirection: 'column' }}
      >
        <Stack px="xs" py="md" flex={1}>
          <Divider
            label={
              <Text size="xs" fw={700} tt="uppercase">
                System Folders
              </Text>
            }
          />
          <Stack gap={5}>
            <FolderItem
              folder={{
                ...SYSTEM_FOLDERS.ALL,
                name: 'All GIFs',
                parentId: null,
                position: 0,
                createdAt: new Date(),
                updatedAt: new Date()
              }}
              count={0}
              isActive={currentFolderId === 'all'}
              onClick={() => onFolderSelect('all')}
              icon={IconInfinity}
            />
            <FolderItem
              folder={{
                ...SYSTEM_FOLDERS.FAVORITES,
                name: 'Favorites',
                parentId: null,
                position: 1,
                createdAt: new Date(),
                updatedAt: new Date()
              }}
              count={0}
              isActive={currentFolderId === 'favorites'}
              onClick={() => onFolderSelect('favorites')}
              icon={IconStar}
              color="yellow"
            />
            <FolderItem
              folder={{
                ...SYSTEM_FOLDERS.RECENT,
                name: 'Recent',
                parentId: null,
                position: 2,
                createdAt: new Date(),
                updatedAt: new Date()
              }}
              count={0}
              isActive={currentFolderId === 'recent'}
              onClick={() => onFolderSelect('recent')}
              icon={IconClock}
            />
            <FolderItem
              folder={{
                ...SYSTEM_FOLDERS.UNORGANIZED,
                name: 'Unsorted',
                parentId: null,
                position: 3,
                createdAt: new Date(),
                updatedAt: new Date()
              }}
              count={0}
              isActive={currentFolderId === 'unorganized'}
              onClick={() => onFolderSelect('unorganized')}
              icon={IconLayoutGrid}
            />
          </Stack>

          <Divider
            label={
              <Text size="xs" fw={700} tt="uppercase">
                My Folders
              </Text>
            }
          />

          <Stack gap={5}>
            {folderTree
              .filter(
                (node) =>
                  !Object.values(SYSTEM_FOLDERS).some(
                    (sysFolder) => sysFolder.id === node.folder.id
                  )
              )
              .map((node) => (
                <FolderTreeItem
                  key={node.folder.id}
                  node={node}
                  depth={0}
                  isExpanded={expandedFolders.has(node.folder.id)}
                  isActive={currentFolderId === node.folder.id}
                  onToggle={toggleFolder}
                  onSelect={onFolderSelect}
                  onMove={loadFolderTree}
                  currentFolderId={currentFolderId}
                  expandedFolders={expandedFolders}
                />
              ))}
          </Stack>
        </Stack>

        <Box p="xs">
          <Button
            fullWidth
            variant="filled"
            leftSection={<IconFolderPlus size={16} />}
            onClick={() => setModalOpen(true)}
          >
            New Folder
          </Button>
        </Box>
      </Paper>
      <Modal
        opened={modalOpen}
        onClose={() => {
          setModalOpen(false)
          reset()
        }}
        title="Create New Folder"
        radius="md"
        centered
      >
        <form
          onSubmit={onSubmit(async (values) => {
            setCreating(true)
            try {
              const result = await window.electron.invoke('create-folder', {
                name: values.folderName.trim()
              })
              setModalOpen(false)
              reset()
              await loadFolderTree()
            } catch (error) {
              alert('Failed to create folder: ' + error)
            } finally {
              setCreating(false)
            }
          })}
        >
          <Stack>
            <TextInput
              label="Folder Name"
              placeholder="Enter folder name"
              name="folderName"
              value={values.folderName}
              onChange={(e) => setFieldValue('folderName', e.currentTarget.value)}
              disabled={creating}
              autoFocus
              error={undefined}
            />
            <Button fullWidth loading={creating} disabled={!values.folderName.trim()} type="submit">
              Create
            </Button>
          </Stack>
        </form>
      </Modal>
    </>
  )
}

interface FolderItemProps {
  icon?: React.ComponentType<{ size?: number; style?: React.CSSProperties }>
  folder: Folder
  count: number
  isActive: boolean
  onClick: () => void
  color?: string
}

function FolderItem({
  folder,
  count,
  isActive,
  onClick,
  icon: Icon = IconFolder,
  color
}: FolderItemProps) {
  return (
    <Button
      fullWidth
      variant={isActive ? 'light' : 'subtle'}
      color={isActive ? color || 'blue' : color || 'gray'}
      onClick={onClick}
      leftSection={<Icon size={18} />}
      rightSection={
        count > 0 ? (
          <Badge size="sm" variant="light" color="gray">
            {count}
          </Badge>
        ) : null
      }
      styles={{
        inner: { justifyContent: 'flex-start' },
        root: { cursor: 'pointer' }
      }}
    >
      {folder.name}
    </Button>
  )
}

interface FolderTreeItemProps {
  node: FolderTreeNode
  depth: number
  isExpanded: boolean
  isActive: boolean
  onToggle: (folderId: string) => void
  onSelect: (folderId: string | null) => void
  onMove: () => void
  currentFolderId: string | null
  expandedFolders: Set<string>
}

interface DragItem {
  type: string
  folderId: string
  folderName: string
}

const FOLDER_DND_TYPE = 'FOLDER'

function FolderTreeItem({
  node,
  depth,
  isExpanded,
  isActive,
  onToggle,
  onSelect,
  onMove,
  currentFolderId,
  expandedFolders
}: FolderTreeItemProps) {
  const theme = useMantineTheme()
  const hasChildren = node.children.length > 0

  const [editing, setEditing] = useState(false)
  const [editName, setEditName] = useState(node.folder.name)
  const [hovered, setHovered] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      setEditName(node.folder.name)
      setTimeout(() => inputRef.current?.focus(), 0)
    }
  }, [editing, node.folder.name])

  const handleRename = async () => {
    const newName = editName.trim()
    if (newName && newName !== node.folder.name) {
      try {
        await window.electron.invoke('rename-folder', node.folder.id, newName)
      } catch (error) {
        alert('Failed to rename folder: ' + error)
      }
    }
    setEditing(false)
  }

  const [{ isDragging }, dragRef] = useDrag({
    type: FOLDER_DND_TYPE,
    item: { type: FOLDER_DND_TYPE, folderId: node.folder.id, folderName: node.folder.name },
    collect: (monitor) => ({
      isDragging: monitor.isDragging()
    })
  })

  const [{ isOver, canDrop }, dropRef] = useDrop({
    accept: FOLDER_DND_TYPE,
    canDrop: (item: DragItem) => item.folderId !== node.folder.id && depth < 3,
    drop: async (item: DragItem) => {
      if (item.folderId !== node.folder.id && depth < 3) {
        try {
          await window.electron.invoke('move-folder', item.folderId, node.folder.id)
          await onMove()
        } catch (error) {
          console.error('Error moving folder:', error)
          alert('Failed to move folder: ' + error)
        }
      }
    },
    collect: (monitor) => ({
      isOver: monitor.isOver(),
      canDrop: monitor.canDrop()
    })
  })

  const [{ isOverLift, isDragging: isDropZoneDragging }, dropRefLift] = useDrop({
    accept: FOLDER_DND_TYPE,
    canDrop: (item: DragItem) => item.folderId !== node.folder.id,
    drop: async (item: DragItem) => {
      const parentId = depth === 0 ? null : node.folder.parentId
      await window.electron.invoke('move-folder', item.folderId, parentId)
      await onMove()
    },
    collect: (monitor) => ({
      isOverLift: monitor.isOver({ shallow: true }),
      isDragging: monitor.getItem() != null
    })
  })

  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteLoading, setDeleteLoading] = useState(false)
  return (
    <Stack gap={0} style={{ paddingLeft: depth * 16 }}>
      <Box
        ref={(el) => {
          if (el) dropRefLift(el)
        }}
        style={{
          marginBottom: isOverLift ? 6 : 0,
          height: isOverLift ? 6 : isDropZoneDragging ? 4 : 0,
          background: isOverLift ? 'gray' : 'transparent',
          borderRadius: 4,
          transition: 'height 0.15s, background 0.15s, marginBottom 0.15s'
        }}
      />
      <Group
        style={{ position: 'relative' }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <Button
          ref={(el) => {
            dragRef(el)
            dropRef(el)
          }}
          fullWidth
          variant={isActive ? 'light' : 'subtle'}
          color={isActive ? 'blue' : 'gray'}
          onClick={() => onSelect(node.folder.id)}
          leftSection={
            <Group gap={4}>
              {hasChildren && (
                <Box
                  onClick={(e) => {
                    e.stopPropagation()
                    onToggle(node.folder.id)
                  }}
                  style={{ cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                >
                  {isExpanded ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
                </Box>
              )}
              <IconFolder size={18} />
            </Group>
          }
          styles={{
            inner: { justifyContent: 'flex-start' },
            root: {
              backgroundColor: isOver && canDrop ? theme.colors.blue[1] : undefined,
              cursor: isDragging ? 'move' : 'pointer',
              opacity: isDragging ? 0.5 : 1
            }
          }}
        >
          {editing ? (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleRename()
              }}
              style={{ width: '100%' }}
            >
              <TextInput
                ref={inputRef}
                value={editName}
                onChange={(e) => setEditName(e.currentTarget.value)}
                onBlur={() => {
                  setEditing(false)
                  setEditName(node.folder.name)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setEditing(false)
                    setEditName(node.folder.name)
                  }
                }}
                size="xs"
                styles={{ input: { padding: 2, paddingLeft: 6, minWidth: 40, maxWidth: 160 } }}
                onClick={(e) => e.stopPropagation()}
              />
            </form>
          ) : (
            <Box
              style={{ width: '100%', textAlign: 'left', cursor: 'inherit' }}
              onDoubleClick={(e) => {
                e.stopPropagation()
                setEditing(true)
              }}
            >
              {node.folder.name}
            </Box>
          )}
        </Button>
        <Group
          style={{
            position: 'absolute',
            right: 5,
            top: '50%',
            opacity: hovered ? 1 : 0,
            transform: `translateY(-50%) ${hovered ? 'translateX(0)' : 'translateX(20px)'}`,
            transition: 'opacity 0.3s, transform 0.3s'
          }}
        >
          <ActionIcon size="md" variant="subtle" onClick={() => setShowDeleteModal(true)}>
            <IconTrash size={16} />
          </ActionIcon>
        </Group>
      </Group>
      <Modal
        opened={showDeleteModal}
        onClose={() => setShowDeleteModal(false)}
        title={`Manage "${node.folder.name}"`}
        centered
        radius="md"
      >
        <Stack gap="sm">
          <Text>What do you want to do with it?</Text>
          <Group wrap="nowrap">
            <Button
              variant="light"
              color="red"
              loading={deleteLoading}
              onClick={async () => {
                try {
                  setDeleteLoading(true)
                  await window.electron.invoke('delete-folder', node.folder.id, true)
                  setShowDeleteModal(false)
                } catch (error) {
                  console.error('Failed to delete folder:', error)
                } finally {
                  setDeleteLoading(false)
                  setShowDeleteModal(false)
                }
              }}
              leftSection={<IconTrash size={14} />}
              fullWidth
            >
              Delete Folder
            </Button>
            <Button
              variant="light"
              color="red"
              loading={deleteLoading}
              onClick={async () => {
                await onMove()
                if (currentFolderId === node.folder.id && typeof onSelect === 'function') {
                  onSelect(null)
                }
                try {
                  setDeleteLoading(true)
                  await window.electron.invoke('empty-folder', node.folder.id)
                  setShowDeleteModal(false)
                } catch (error) {
                  console.error('Failed to empty folder:', error)
                } finally {
                  setDeleteLoading(false)
                  setShowDeleteModal(false)
                }
              }}
              leftSection={<IconFolderX size={14} />}
              fullWidth
            >
              Empty Folder
            </Button>
          </Group>
        </Stack>
      </Modal>
      {isExpanded && hasChildren && (
        <Stack gap={5} py="xs">
          {node.children.map((child) => (
            <FolderTreeItem
              key={child.folder.id}
              node={child}
              depth={depth + 1}
              isExpanded={expandedFolders.has(child.folder.id)}
              isActive={currentFolderId === child.folder.id}
              onToggle={onToggle}
              onSelect={onSelect}
              onMove={onMove}
              currentFolderId={currentFolderId}
              expandedFolders={expandedFolders}
            />
          ))}
        </Stack>
      )}
    </Stack>
  )
}
