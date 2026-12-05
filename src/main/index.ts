import { app, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { cancelWorkOnUnload, registerIpcHandlers } from './ipc'
import { closeExports, deleteExportFilesSync } from './exportVideo'
import { killAllProcesses } from './runProcess'
import { closeThumbnailQueue, withMacInstallDirs } from './ffmpeg'
import { handleMediaProtocol, registerMediaScheme } from './media'

// A packaged app launched from Finder or the Dock gets launchd's minimal PATH,
// which leaves out Homebrew's ffmpeg. Every spawn reads process.env.PATH.
// Packaged only: `npm run dev` runs from a terminal, and the manual check of the
// "ffmpeg not found" modal starts the app with a PATH that leaves ffmpeg out.
if (process.platform === 'darwin' && app.isPackaged) {
  process.env['PATH'] = withMacInstallDirs(process.env['PATH'])
}

// Has to run before `ready`, so at the top level
registerMediaScheme()

function isWebUrl(url: string): boolean {
  const protocol = URL.parse(url)?.protocol
  return protocol === 'http:' || protocol === 'https:'
}

const WINDOW_WIDTH_PX = 900
const WINDOW_HEIGHT_PX = 760

// Below this the layout can't fit: the clip row keeps its height, so the
// player's controls would spill over it, and the controls row doesn't
// wrap. Everything but the video takes ~440px of height with a clip card
// in the row and the export bar idle, so 700 leaves the video ~260px
// (~150px while the export bar shows an error with a full detail box);
// the controls row needs ~700px of width, plus a margin.
const MIN_WINDOW_WIDTH_PX = 760
const MIN_WINDOW_HEIGHT_PX = 700

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: WINDOW_WIDTH_PX,
    height: WINDOW_HEIGHT_PX,
    minWidth: MIN_WINDOW_WIDTH_PX,
    minHeight: MIN_WINDOW_HEIGHT_PX,
    useContentSize: true,
    show: false,
    autoHideMenuBar: true,
    ...(process.platform === 'linux' ? { icon } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  // Only web links go to the browser. Other schemes (file:, smb:, custom
  // protocol handlers) could launch apps or open network connections.
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (isWebUrl(details.url)) shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // The app is a single page. Blocking navigation means no other page can
  // ever load in this window and get `window.api`.
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })

  cancelWorkOnUnload(mainWindow.webContents)

  if (is.dev && process.env['ELECTRON_RENDERER_URL'] !== undefined) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.rapidsplice.app')

  // F12 toggles DevTools in development; Cmd/Ctrl+R is ignored in production
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Register once, before any window exists; registering inside createWindow()
  // would throw when macOS re-creates the window on `activate`.
  registerIpcHandlers()
  handleMediaProtocol()

  createWindow()

  app.on('activate', function () {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

// Stops everything on the way out. The thumbnail queue and exports are closed
// first, so a slot freed by a kill starts no queued extraction and the
// running export starts no further step. The export's files are deleted after
// the sweep has sent its kills, without waiting for the export's own cleanup.
function stopAllWork(): void {
  closeThumbnailQueue()
  closeExports()
  killAllProcesses()
  deleteExportFilesSync()
}

// A child process outlives the app on macOS and Linux, so kill every one still
// running on the way out. `exit` also covers ways of quitting that skip
// `will-quit`; killing twice is harmless.
app.on('will-quit', stopAllWork)
process.on('exit', killAllProcesses)

// Each child runs in its own process group, so Ctrl+C in `npm run dev` (or a
// SIGTERM) never reaches it, and Node's default for these signals exits
// without emitting `exit`. Kill first, in case quitting is held up.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    stopAllWork()
    app.quit()
  })
}
