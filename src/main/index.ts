import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { app, BrowserWindow, globalShortcut, ipcMain, net, protocol, screen, shell } from 'electron'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import path, { join } from 'path'
import icon from '../../resources/icon.png?asset'
import { closeDatabase } from './database/Database'
import { initializeServices, registerIpcHandlers } from './ipcHandlers'

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'local-file',
    privileges: {
      secure: true,
      supportFetchAPI: true,
      bypassCSP: true,
      stream: true,
      standard: true
    }
  }
])

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      additionalArguments: ['--window-type=main']
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow!.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createOverlayWindow(): void {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize

  overlayWindow = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreen: false,
    hasShadow: false,

    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      additionalArguments: ['--window-type=overlay']
    }
  })

  overlayWindow.setIgnoreMouseEvents(false)

  overlayWindow.on('blur', () => {
    if (overlayWindow && !overlayWindow.webContents.isDevToolsOpened()) {
      overlayWindow.hide()
    }
  })

  overlayWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    overlayWindow.loadURL(process.env['ELECTRON_RENDERER_URL'] + '#overlay')
  } else {
    overlayWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: 'overlay'
    })
  }
}

function toggleOverlay(): void {
  if (!overlayWindow) {
    createOverlayWindow()
    return
  }

  if (overlayWindow.isVisible()) {
    overlayWindow.hide()
  } else {
    overlayWindow.show()
    overlayWindow.focus()
  }
}

app.whenReady().then(async () => {
  protocol.handle('local-file', async (request) => {
    try {
      let filePath = request.url

      if (filePath.startsWith('local-file:///')) {
        filePath = filePath.slice('local-file:///'.length)
      } else if (filePath.startsWith('local-file://')) {
        filePath = filePath.slice('local-file://'.length)
      }
      filePath = decodeURIComponent(filePath)

      if (process.platform === 'win32') {
        if (!/^[a-zA-Z]:/.test(filePath)) {
          const match = filePath.match(/^([a-zA-Z])(\/|\\)/)
          if (match) {
            filePath = match[1].toUpperCase() + ':' + filePath.slice(1)
          }
        }

        filePath = filePath.replace(/\\/g, '/')
      }

      const userDataPath = app.getPath('userData').replace(/\\/g, '/')
      const normalizedPath = filePath.replace(/\\/g, '/')

      if (!normalizedPath.startsWith(userDataPath)) {
        console.error('[local-file] Security violation')
        console.error('   Requested:', normalizedPath)
        console.error('   Allowed:', userDataPath)
        return new Response('Forbidden', { status: 403 })
      }

      const nativePath = process.platform === 'win32' ? filePath.replace(/\//g, '\\') : filePath

      if (!existsSync(nativePath)) {
        console.error('[local-file] File not found:', nativePath)
        return new Response('Not Found', { status: 404 })
      }
      const fileUrl = `file:///${filePath}`

      return net.fetch(fileUrl)
    } catch (error) {
      console.error('[local-file] Error:', error)
      return new Response('Internal Server Error', { status: 500 })
    }
  })

  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  await initializeServices()
  registerIpcHandlers()

  const ret = globalShortcut.register('CommandOrControl+Shift+Space', () => {
    toggleOverlay()
  })

  if (!ret) {
    console.log('Global shortcut registration failed')
  }

  ipcMain.on('toggle-overlay', () => {
    toggleOverlay()
  })

  ipcMain.on('close-overlay', () => {
    if (overlayWindow) {
      overlayWindow.hide()
    }
  })


  ipcMain.on('ping', () => console.log('pong'))

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  closeDatabase()
  globalShortcut.unregisterAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})
