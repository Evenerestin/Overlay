import { Menu } from '@mantine/core'
import { IconFolder } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { Folder, FolderTreeNode, SYSTEM_FOLDERS } from '../../../shared/types'

function flattenFolders(nodes: FolderTreeNode[], depth = 0): { folder: Folder; depth: number }[] {
  return nodes.flatMap((node) => [
    { folder: node.folder, depth },
    ...flattenFolders(node.children, depth + 1)
  ])
}

interface FolderPickerMenuProps {
  children: React.ReactNode
  onSelect: (folderId: string) => void
}

/** Nestable/standalone folder picker — pass any trigger element as children. */
export function FolderPickerMenu({ children, onSelect }: FolderPickerMenuProps) {
  const [folders, setFolders] = useState<{ folder: Folder; depth: number }[]>([])

  useEffect(() => {
    window.api.folders
      .getTree()
      .then((tree) => {
        const userFolders = tree.filter(
          (node) => !Object.values(SYSTEM_FOLDERS).some((sys) => sys.id === node.folder.id)
        )
        setFolders(flattenFolders(userFolders))
      })
      .catch((error) => {
        console.error('Failed to load folders:', error)
      })
  }, [])

  return (
    <Menu
      trigger="click-hover"
      openDelay={100}
      closeDelay={200}
      position="right-start"
      withinPortal
    >
      <Menu.Target>{children}</Menu.Target>
      <Menu.Dropdown>
        {folders.length === 0 ? (
          <Menu.Item disabled>No folders yet</Menu.Item>
        ) : (
          folders.map(({ folder, depth }) => (
            <Menu.Item
              key={folder.id}
              leftSection={<IconFolder size={14} />}
              pl={12 + depth * 12}
              onClick={() => onSelect(folder.id)}
            >
              {folder.name}
            </Menu.Item>
          ))
        )}
      </Menu.Dropdown>
    </Menu>
  )
}
