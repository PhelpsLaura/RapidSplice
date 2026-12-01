import { BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { ExportProgress } from '../shared/types'
import { IPC, type InvokeMethod, type InvokeResult } from '../shared/ipc'
import { showOpenVideoDialog, showSaveVideoDialog } from './dialogs'
import { exportedPathIsAllowed } from './exportOutputs'
import { cancelExport, cancelWindowExport, exportVideo } from './exportVideo'
import {
  cancelThumbnail,
  cancelWindowThumbnails,
  checkFfmpeg,
  parseClipId,
  parseThumbnailArgs,
  requestThumbnail
} from './ffmpeg'
import { toAbsolutePath } from './paths'

// One handler per invoke method; a missing handler or a wrong result type
// fails to compile. `args` is `unknown[]` because ipcMain.handle types it as
// `any`, which would let a handler trust a value the renderer could have cast;
// validate it (e.g. with `toAbsolutePath`) before use. Return an error result
// instead of throwing: a throw reaches the renderer as a rejected promise with
// a message Electron rewrites, which the types don't show.
type Handlers = {
  [M in InvokeMethod]: (
    args: unknown[],
    event: IpcMainInvokeEvent
  ) => InvokeResult<M> | Promise<InvokeResult<M>>
}

// Cancels the window's thumbnail requests and its export when it leaves the
// page that made them (a reload, or any other navigation) or closes. Call once
// per window, when it's created.
export function cancelWorkOnUnload(sender: WebContents): void {
  // Read now: a destroyed WebContents' properties can't be read
  const windowId = sender.id
  const cancelWork = (): void => {
    cancelWindowThumbnails(windowId)
    cancelWindowExport(windowId)
  }
  sender.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) cancelWork()
  })
  sender.on('render-process-gone', cancelWork)
  sender.once('destroyed', cancelWork)
}

const handlers: Handlers = {
  // The window that asked, so the dialog is a sheet on it on macOS
  openFile: (_args, event) => showOpenVideoDialog(BrowserWindow.fromWebContents(event.sender)),

  // The first clip's source, which the dialog checks before using
  saveFile: (args, event) =>
    showSaveVideoDialog(BrowserWindow.fromWebContents(event.sender), args[0]),

  checkFfmpeg: () => checkFfmpeg(),

  requestThumbnail: (args, event) => {
    const parsed = parseThumbnailArgs(args)
    if (parsed === null) return null
    return requestThumbnail(event.sender.id, parsed.clipId, parsed.sourceFile, parsed.time)
  },

  cancelThumbnail: (args, event) => {
    const clipId = args.length === 1 ? parseClipId(args[0]) : null
    if (clipId !== null) cancelThumbnail(event.sender.id, clipId)
  },

  exportVideo: (args, event) => exportVideo(event.sender, args),

  cancelExport: () => cancelExport(),

  // Reveals only a file this session exported
  showInFolder: (args) => {
    if (args.length !== 1 || typeof args[0] !== 'string') return
    const path = toAbsolutePath(args[0])
    if (path !== null && exportedPathIsAllowed(path)) shell.showItemInFolder(path)
  }
}

export function registerIpcHandlers(): void {
  // `Object.keys` is typed `string[]`; `handlers` has exactly the `InvokeMethod`
  // keys, since `Handlers` is a mapped type over them
  for (const method of Object.keys(handlers) as InvokeMethod[]) {
    ipcMain.handle(IPC[method], (event, ...args: unknown[]) => handlers[method](args, event))
  }
}

// The typed way to push export progress to the renderer that started the export.
// Skips the send if that window has closed, since send() would throw.
export function sendExportProgress(sender: WebContents, progress: ExportProgress): void {
  if (!sender.isDestroyed()) sender.send(IPC.exportProgress, progress)
}
