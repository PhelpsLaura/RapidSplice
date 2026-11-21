import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { ExportProgress } from '../shared/types'
import { IPC, type InvokeMethod, type InvokeResult } from '../shared/ipc'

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

// Stubs for now. Later subtasks replace each one with real logic; inputs are
// ignored until then.
const handlers: Handlers = {
  // Subtask 4
  openFile: () => null,

  // Subtask 8
  saveFile: () => null,

  // Subtask 3
  checkFfmpeg: () => ({
    ffmpeg: { found: true, version: 'stub' },
    ffprobe: true
  }),

  // Subtask 6
  getThumbnail: () => null,

  // Subtask 8
  exportVideo: () => ({
    status: 'error',
    message: 'Export not implemented yet'
  }),
  cancelExport: () => {},
  showInFolder: () => {}
}

export function registerIpcHandlers(): void {
  for (const method of Object.keys(handlers) as InvokeMethod[]) {
    ipcMain.handle(IPC[method], (event, ...args: unknown[]) => handlers[method](args, event))
  }
}

// The typed way to push export progress to the renderer that started the export.
// Skips the send if that window has closed, since send() would throw.
export function sendExportProgress(sender: WebContents, progress: ExportProgress): void {
  if (!sender.isDestroyed()) sender.send(IPC.exportProgress, progress)
}
