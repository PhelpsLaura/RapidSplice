import { app, shell, BrowserWindow } from 'electron'
import { join } from 'path'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import icon from '../../resources/icon.png?asset'
import { cancelWorkOnUnload, registerIpcHandlers } from './ipc'
import { closeExports, removeExportFilesSync } from './exportVideo'
import { killAllProcesses } from './runProcess'
import { closeThumbnailQueue, withMacInstallDirs } from './ffmpeg'
import { handleMediaProtocol, registerMediaScheme } from './media'

// A packaged app launched from Finder or the Dock doesn't get the shell's PATH,
// so a Homebrew ffmpeg wouldn't be found. Every spawn reads process.env.PATH.
// Not in dev: `npm run dev` runs from a terminal, and the manual check of the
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

function createWindow(): void {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 900,
    height: 760,
    // Below this the layout can't fit: the clip row keeps its height, so the
    // player's controls would spill over it, and the controls row doesn't
    // wrap. Everything but the video takes ~440px of height with a clip card
    // in the row and the export bar idle, so 700 leaves the video ~260px
    // (~150px while the export bar shows an error with a full detail box);
    // the controls row needs ~700px of width, plus a margin.
    minWidth: 760,
    minHeight: 700,
    // Sizes are of the page, not the frame, so the minimum holds whatever
    // the title bar's height on each OS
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

  // HMR for renderer base on electron-vite cli.
  // Load the remote URL for development or the local html file for production.
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  // Set app user model id for windows
  electronApp.setAppUserModelId('com.rapidsplice.app')

  // Default open or close DevTools by F12 in development
  // and ignore CommandOrControl + R in production.
  // see https://github.com/alex8088/electron-toolkit/tree/master/packages/utils
  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  // Register once, before any window exists; registering inside createWindow()
  // would throw when macOS re-creates the window on `activate`.
  registerIpcHandlers()
  handleMediaProtocol()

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
  removeExportFilesSync()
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

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and require them here.
