import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { app, BrowserWindow, globalShortcut, ipcMain, protocol, screen, shell } from 'electron'
import { readFile } from 'fs/promises'
import { join } from 'path'
import icon from '../../resources/icon.png?asset'
import { closeDatabase } from './database/Database'
import { initializeServices, registerIpcHandlers } from './ipcHandlers'

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null

function createWindow(): void {
  // Create the browser window.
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

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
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
    transparent: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreen: false,
    hasShadow: false,
    backgroundColor: '#0f172a',
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      additionalArguments: ['--window-type=overlay']
    }
  })

  // Make window click-through for areas without content
  overlayWindow.setIgnoreMouseEvents(false)

  overlayWindow.on('blur', () => {
    // Hide overlay when it loses focus
    if (overlayWindow && !overlayWindow.webContents.isDevToolsOpened()) {
      overlayWindow.hide()
    }
  })

  overlayWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Load the same content but with overlay mode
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

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(async () => {
  // Register custom protocol to serve local files (use registerFileProtocol for <img> tags)
  const { existsSync } = require('fs')
  protocol.registerFileProtocol('local-file', (request, callback) => {
    let filePath = decodeURIComponent(request.url.replace('local-file://', ''))
    // Normalize to forward slashes for Electron
    filePath = filePath.replace(/\\/g, '/')
    let mimeType = ''
    if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) {
      mimeType = 'image/jpeg'
    } else if (filePath.endsWith('.png')) {
      mimeType = 'image/png'
    } else if (filePath.endsWith('.gif')) {
      mimeType = 'image/gif'
    }
    if (!existsSync(filePath)) {
      console.error('[local-file protocol] File not found:', filePath)
      callback({ error: -6 }) // FILE_NOT_FOUND
      return
    }
    callback({ path: filePath, mimeType })
  })

  // Set app user model id for windows
  electronApp.setAppUserModelId('com.electron')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Initialize database and services
  await initializeServices()
  registerIpcHandlers()

  // Register global shortcut for overlay (Ctrl+Shift+Space)
  const ret = globalShortcut.register('CommandOrControl+Shift+Space', () => {
    toggleOverlay()
  })

  if (!ret) {
    console.log('Global shortcut registration failed')
  }

  // IPC handlers for overlay
  ipcMain.on('toggle-overlay', () => {
    toggleOverlay()
  })

  ipcMain.on('close-overlay', () => {
    if (overlayWindow) {
      overlayWindow.hide()
    }
  })

  // IPC test
  ipcMain.on('ping', () => console.log('pong'))

  createWindow()

  app.on('activate', function () {
    // On macOS it's common to re-create a window in the app when the
    // dock icon is clicked and there are no other windows open.
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  closeDatabase()
  globalShortcut.unregisterAll()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('will-quit', () => {
  // Unregister all shortcuts
  globalShortcut.unregisterAll()
})

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
