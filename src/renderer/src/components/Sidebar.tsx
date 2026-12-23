import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
  useComputedColorScheme,
  useMantineTheme
} from '@mantine/core'
import { useForm } from '@mantine/form'
import { notifications } from '@mantine/notifications'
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
  IconTags,
  IconTrash
} from '@tabler/icons-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useDrag, useDragLayer, useDrop } from 'react-dnd'
import { getEmptyImage } from 'react-dnd-html5-backend'
import { Folder, FolderTreeNode, SYSTEM_FOLDERS } from '../../../shared/types'
import { getDashboardGlassPanelStyle } from '../theme/glass'
import './Sidebar.css'
import { SectionLabel } from './SectionLabel'

interface SidebarProps {
  currentFolderId: string | null
  onFolderSelect: (folderId: string | null) => void
  onOpenTagManager: () => void
}

export function Sidebar({ currentFolderId, onFolderSelect, onOpenTagManager }: SidebarProps) {
  const computedColorScheme = useComputedColorScheme('light')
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

  const loadFolderTree = useCallback(async () => {
    const tree = await window.api.folders.getTree()
    setFolderTree(tree)
  }, [])

  useEffect(() => {
    loadFolderTree()
  }, [loadFolderTree])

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
      <FolderDragLayer />
      <Box
        style={{
          width: 280,
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          ...getDashboardGlassPanelStyle(computedColorScheme),
          borderWidth: 0,
          borderRightWidth: 1,
          borderStyle: 'solid'
        }}
      >
        <Stack px="xs" py="md" gap="xs" flex={1}>
          <SectionLabel>System Folders</SectionLabel>
          <Stack gap={5}>
            <FolderItem
              folder={{
                ...SYSTEM_FOLDERS.ALL,
                name: 'All GIFs',
                parentId: null,
                color: '',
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
                color: '',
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
                color: '',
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
                color: '',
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

          <SectionLabel>My Folders</SectionLabel>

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
            <FolderListEndDropZone parentId={null} onMove={loadFolderTree} />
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
          <Button
            fullWidth
            variant="light"
            leftSection={<IconTags size={16} />}
            onClick={onOpenTagManager}
            mt="xs"
          >
            Manage Tags
          </Button>
        </Box>
      </Box>
      <Modal
        opened={modalOpen}
        onClose={() => {
          setModalOpen(false)
          reset()
        }}
        title="Create New Folder"
        radius="lg"
        centered
      >
        <form
          onSubmit={onSubmit(async (values) => {
            setCreating(true)
            try {
              await window.api.folders.create({
                name: values.folderName.trim()
              })
              setModalOpen(false)
              reset()
              await loadFolderTree()
            } catch (error) {
              notifications.show({
                color: 'red',
                title: 'Failed to create folder',
                message: String(error)
              })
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
      color={isActive ? color || 'accent' : color || 'gray'}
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

/**
 * Renders the folder-being-dragged pill exactly at the cursor, replacing the
 * native HTML5 drag ghost (hidden via getEmptyImage() in FolderTreeItem's
 * useDrag) which can render badly offset in this frameless window.
 */
function FolderDragLayer() {
  const { item, isDragging, currentOffset } = useDragLayer((monitor) => ({
    item: monitor.getItem() as DragItem | null,
    itemType: monitor.getItemType(),
    currentOffset: monitor.getClientOffset(),
    isDragging: monitor.isDragging() && monitor.getItemType() === FOLDER_DND_TYPE
  }))

  if (!isDragging || !currentOffset || !item) return null

  return (
    <div
      style={{
        position: 'fixed',
        pointerEvents: 'none',
        zIndex: 1000,
        top: 0,
        left: 0,
        transform: `translate(${currentOffset.x + 12}px, ${currentOffset.y + 12}px)`
      }}
    >
      <Group
        gap={6}
        px="sm"
        py={4}
        style={{
          borderRadius: 6,
          background: 'var(--mantine-color-body)',
          boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
          border: '1px solid var(--mantine-color-default-border)'
        }}
      >
        <IconFolder size={16} />
        <Text size="sm">{item.folderName}</Text>
      </Group>
    </div>
  )
}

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
        await window.api.folders.rename(node.folder.id, newName)
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Failed to rename folder',
          message: String(error)
        })
      }
    }
    setEditing(false)
  }

  const [{ isDragging }, dragRef, dragPreviewRef] = useDrag({
    type: FOLDER_DND_TYPE,
    item: { type: FOLDER_DND_TYPE, folderId: node.folder.id, folderName: node.folder.name },
    collect: (monitor) => ({
      isDragging: monitor.isDragging()
    })
  })

  // The browser's native HTML5 drag ghost can render badly offset from the
  // cursor (worse in this frameless window with a -webkit-app-region: drag
  // title bar). Hiding it and drawing our own preview via FolderDragLayer
  // (positioned from the DnD monitor's actual client offset) sidesteps that
  // entirely instead of chasing the native image's positioning quirks.
  useEffect(() => {
    dragPreviewRef(getEmptyImage(), { captureDraggingState: true })
  }, [dragPreviewRef])

  const [{ isOver, canDrop }, dropRef] = useDrop({
    accept: FOLDER_DND_TYPE,
    canDrop: (item: DragItem) => item.folderId !== node.folder.id && depth < 3,
    drop: async (item: DragItem) => {
      if (item.folderId !== node.folder.id && depth < 3) {
        try {
          await window.api.folders.move(item.folderId, node.folder.id)
          await onMove()
        } catch (error) {
          console.error('Error moving folder:', error)
          notifications.show({
            color: 'red',
            title: 'Failed to move folder',
            message: String(error)
          })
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
      try {
        // beforeFolderId places the dragged folder immediately above this
        // node in its (new) sibling list — without it, "position" never
        // changes and this drop would silently do nothing when the folder
        // is already under the same parent.
        await window.api.folders.move(item.folderId, parentId, node.folder.id)
        await onMove()
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Failed to move folder',
          message: String(error)
        })
      }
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
      <Group className="folder-tree-row" style={{ position: 'relative' }}>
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
          className="folder-row-actions"
          style={{
            position: 'absolute',
            right: 5,
            top: '50%'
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
        radius="lg"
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
                  await window.api.folders.delete(node.folder.id, true)
                  setShowDeleteModal(false)
                } catch (error) {
                  console.error('Failed to delete folder:', error)
                  notifications.show({
                    color: 'red',
                    title: 'Failed to delete folder',
                    message: String(error)
                  })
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
                  await window.api.folders.empty(node.folder.id)
                  setShowDeleteModal(false)
                } catch (error) {
                  console.error('Failed to empty folder:', error)
                  notifications.show({
                    color: 'red',
                    title: 'Failed to empty folder',
                    message: String(error)
                  })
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
          <FolderListEndDropZone parentId={node.folder.id} onMove={onMove} />
        </Stack>
      )}
    </Stack>
  )
}

interface FolderListEndDropZoneProps {
  parentId: string | null
  onMove: () => void
}

/** Drop target for appending a dragged folder to the end of a sibling list — the per-item drop zones above each FolderTreeItem only support inserting before that item. */
function FolderListEndDropZone({ parentId, onMove }: FolderListEndDropZoneProps) {
  const [{ isOver }, dropRef] = useDrop({
    accept: FOLDER_DND_TYPE,
    drop: async (item: DragItem) => {
      try {
        await window.api.folders.move(item.folderId, parentId, null)
        await onMove()
      } catch (error) {
        notifications.show({
          color: 'red',
          title: 'Failed to move folder',
          message: String(error)
        })
      }
    },
    collect: (monitor) => ({
      isOver: monitor.isOver()
    })
  })

  return (
    <Box
      ref={(el) => {
        if (el) dropRef(el)
      }}
      style={{
        height: isOver ? 6 : 4,
        background: isOver ? 'gray' : 'transparent',
        borderRadius: 4,
        transition: 'height 0.15s, background 0.15s'
      }}
    />
  )
}
