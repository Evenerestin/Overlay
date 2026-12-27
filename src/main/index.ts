import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  net,
  protocol,
  screen,
  shell,
  Tray
} from 'electron'
import { autoUpdater } from 'electron-updater'
import { existsSync } from 'fs'
import { join } from 'path'
import icon from '../../resources/icon.png?asset'
import { closeDatabase } from './database/Database'
import { registerGlobalShortcut } from './globalShortcutManager'
import {
  getSettingsManager,
  initializeServices,
  registerIpcHandlers,
  setMainWindowGetter,
  shutdownServices,
  warmUpSearch
} from './ipcHandlers'
import log from './logger'
import {
  captureForegroundWindow,
  setOverlayWindowGetter,
  setOwnWindowHandlesGetter,
  stopPowerShellHost
} from './pasteAutomation'

// Lets Playwright e2e runs point userData at a scratch directory instead of
// the real one, so running the test suite doesn't touch a developer's actual
// GIF library/settings.
if (process.env.OVERLAY_E2E_USER_DATA) {
  app.setPath('userData', process.env.OVERLAY_E2E_USER_DATA)
}

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let tray: Tray | null = null
let isQuitting = false
// Timestamp of the last overlay show(). Showing a transparent, always-on-top
// window on Windows can momentarily bounce OS focus during the compositor
// transition, firing a spurious `blur` immediately after show — which the
// auto-hide handler below would act on, hiding the overlay a frame after it
// appeared and then re-showing on the explicit focus() call (a visible
// "opened twice" flicker). Ignoring blurs for a short window after show()
// swallows that transient without affecting a genuine click-away blur.
let lastOverlayShowAt = 0
const OVERLAY_SHOW_SETTLE_MS = 300
// Guards toggleOverlay against overlapping invocations across its internal
// `await` (see toggleOverlay for why).
let isTogglingOverlay = false
// Opening the native file-picker from the overlay steals window focus, which
// would otherwise trigger the blur handler below and hide the overlay out
// from under the dialog. The renderer toggles this around that dialog.
let suppressOverlayAutoHide = false

// Decimal HWND strings of our own windows, for auto-paste to recognize and
// refuse to treat itself as the "previously focused" paste target. Windows
// HWNDs are pointer-sized; getNativeWindowHandle() returns them little-endian.
function getOwnWindowHandles(): string[] {
  const handles: string[] = []
  for (const win of [mainWindow, overlayWindow]) {
    if (win && !win.isDestroyed()) {
      try {
        handles.push(win.getNativeWindowHandle().readBigUInt64LE(0).toString())
      } catch (error) {
        log.error('[overlay] Failed to read native window handle:', error)
      }
    }
  }
  return handles
}

function createSafeWindowOpenHandler() {
  return ({ url }: { url: string }): { action: 'deny' } => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        shell.openExternal(url)
      }
    } catch (error) {
      log.error('[window-open] Rejected malformed URL:', url, error)
    }
    return { action: 'deny' }
  }
}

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
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    show: false,
    frame: false,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      additionalArguments: ['--window-type=main']
    }
  })
  mainWindow = win

  win.on('ready-to-show', () => {
    win.show()
  })

  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault()
      win.hide()
    }
  })

  // The renderer draws its own maximize/restore icon, so it needs to know
  // when the window's maximized state changes — not just from its own
  // button clicks, but also from OS-level actions like double-clicking the
  // (now custom) title bar or a Windows snap gesture.
  win.on('maximize', () => win.webContents.send('main-window-maximized-changed', true))
  win.on('unmaximize', () => win.webContents.send('main-window-maximized-changed', false))

  win.webContents.setWindowOpenHandler(createSafeWindowOpenHandler())

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function createOverlayWindow(): Promise<void> {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize

  overlayWindow = new BrowserWindow({
    width,
    height,
    show: false,
    frame: false,
    transparent: true,
    // Windows can otherwise paint the initial frame opaque even with
    // transparent: true; an explicit fully-transparent hex forces it.
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    fullscreen: false,
    hasShadow: false,

    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      additionalArguments: ['--window-type=overlay'],
      // The overlay is shown/hidden repeatedly. By default Chromium throttles
      // (and can drop the compositor surface of) a hidden window, so the next
      // show() paints a blank/transparent frame before re-rendering — a
      // visible appear→disappear→reappear flicker. Keeping the hidden window
      // unthrottled holds its rendered surface warm so re-show is instant.
      backgroundThrottling: false
    }
  })

  overlayWindow.setIgnoreMouseEvents(false)

  overlayWindow.on('blur', () => {
    // Windows can emit a second `blur` for a window that is already hidden
    // (seen in logs as two "Auto-hiding on blur" lines per open/close) —
    // nothing to do in that case.
    if (!overlayWindow?.isVisible()) return
    const sinceShow = Date.now() - lastOverlayShowAt
    if (
      overlayWindow &&
      !overlayWindow.webContents.isDevToolsOpened() &&
      !suppressOverlayAutoHide &&
      sinceShow >= OVERLAY_SHOW_SETTLE_MS
    ) {
      log.info('[overlay] Auto-hiding on blur')
      overlayWindow.hide()
    } else if (overlayWindow && sinceShow < OVERLAY_SHOW_SETTLE_MS) {
      log.info(`[overlay] Ignoring blur ${sinceShow}ms after show (settle guard)`)
    }
  })

  // backgroundThrottling: false (above) keeps the page 'visible' while hidden,
  // so the renderer can't detect a re-show on its own.
  const { webContents } = overlayWindow
  overlayWindow.on('show', () => webContents.send('overlay-visibility', true))
  overlayWindow.on('hide', () => webContents.send('overlay-visibility', false))

  overlayWindow.on('focus', () => {
    suppressOverlayAutoHide = false
  })

  overlayWindow.webContents.setWindowOpenHandler(createSafeWindowOpenHandler())

  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    overlayWindow.loadURL(process.env['ELECTRON_RENDERER_URL'] + '#overlay')
  } else {
    overlayWindow.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: 'overlay'
    })
  }

  const window = overlayWindow
  return new Promise((resolve) => {
    window.once('ready-to-show', () => resolve())
  })
}

async function toggleOverlay(): Promise<void> {
  // toggleOverlay is async and yields at `await captureForegroundWindow()`
  // *before* the window is actually shown. Without this guard, a second
  // trigger arriving during that gap (hotkey auto-repeat, or the Header
  // toggle button racing the global shortcut) re-enters, still sees the
  // window as not-yet-visible, and issues an overlapping show/hide — which
  // manifests as the overlay appearing, disappearing, then reappearing.
  if (isTogglingOverlay) {
    log.info('[overlay] Ignoring re-entrant toggle while one is in progress')
    return
  }
  isTogglingOverlay = true
  try {
    if (!overlayWindow) {
      // Awaited so the very first hotkey press shows the overlay once its
      // content has loaded, instead of only constructing a hidden window and
      // leaving the user to press the hotkey a second time to see it.
      await createOverlayWindow()
    }

    if (!overlayWindow) return

    if (overlayWindow.isVisible()) {
      overlayWindow.hide()
    } else {
      // Must complete before show()/focus() below, otherwise the overlay's
      // own window is what gets captured instead of whatever was focused
      // beforehand — see captureForegroundWindow()'s doc comment.
      await captureForegroundWindow()
      // The worker may have been idle for a while; get the model ready before typing.
      warmUpSearch()
      lastOverlayShowAt = Date.now()
      overlayWindow.show()
      overlayWindow.focus()
    }
  } finally {
    isTogglingOverlay = false
  }
}

function showDashboard(): void {
  if (!mainWindow) {
    createWindow()
    return
  }

  mainWindow.show()
  mainWindow.focus()
}

function createTray(): void {
  tray = new Tray(icon)
  tray.setToolTip('Overlay')

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Show Dashboard', click: showDashboard },
    { label: 'Toggle Overlay', click: toggleOverlay },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true
        app.quit()
      }
    }
  ])

  tray.setContextMenu(contextMenu)
  tray.on('click', showDashboard)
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
        log.error('[local-file] Security violation', {
          requested: normalizedPath,
          allowed: userDataPath
        })
        return new Response('Forbidden', { status: 403 })
      }

      const nativePath = process.platform === 'win32' ? filePath.replace(/\//g, '\\') : filePath

      if (!existsSync(nativePath)) {
        log.error('[local-file] File not found:', nativePath)
        return new Response('Not Found', { status: 404 })
      }
      const fileUrl = `file:///${filePath}`

      return net.fetch(fileUrl)
    } catch (error) {
      log.error('[local-file] Error:', error)
      return new Response('Internal Server Error', { status: 500 })
    }
  })

  electronApp.setAppUserModelId('com.electron')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  await initializeServices()
  registerIpcHandlers()
  setOverlayWindowGetter(() => overlayWindow)
  setOwnWindowHandlesGetter(getOwnWindowHandles)
  setMainWindowGetter(() => mainWindow)

  const hotkey = getSettingsManager().getAll().hotkey
  const ret = registerGlobalShortcut(hotkey, toggleOverlay)

  if (!ret) {
    log.warn('Global shortcut registration failed')
  }

  ipcMain.on('toggle-overlay', () => {
    toggleOverlay()
  })

  ipcMain.on('close-overlay', () => {
    if (overlayWindow) {
      overlayWindow.hide()
    }
  })

  ipcMain.on('overlay-suppress-autohide', (_event, value: boolean) => {
    suppressOverlayAutoHide = value
  })

  ipcMain.on('main-window-minimize', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })

  ipcMain.on('main-window-toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) {
      win.unmaximize()
    } else {
      win.maximize()
    }
  })

  ipcMain.on('main-window-close', (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.on('ping', () => log.info('pong'))

  createTray()
  createWindow()

  if (!is.dev) {
    autoUpdater.logger = log
    autoUpdater.checkForUpdatesAndNotify().catch((error) => {
      log.error('[auto-update] Failed to check for updates:', error)
    })
  }

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  // The app is a global-hotkey overlay utility: it should keep running in the
  // tray after the dashboard window closes, not quit. Only the tray's Quit
  // item or an OS-level shutdown (before-quit) should terminate it.
})

app.on('before-quit', () => {
  isQuitting = true
  shutdownServices() // stop AI work before the DB it writes to is closed
  closeDatabase()
  globalShortcut.unregisterAll()
  stopPowerShellHost()
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
})
