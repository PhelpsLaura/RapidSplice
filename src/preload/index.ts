import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { ElectronAPI, ExportProgress } from '../shared/types'
import { IPC, type InvokeArgs, type InvokeMethod, type InvokeResult } from '../shared/ipc'

// Calls main on the method's channel. The result type is trusted here, without
// a runtime check; main's handlers are type-checked against the same types.
function invoke<M extends InvokeMethod>(
  method: M,
  ...args: InvokeArgs<M>
): Promise<InvokeResult<M>> {
  return ipcRenderer.invoke(IPC[method], ...args)
}

const api: ElectronAPI = {
  openFile: () => invoke('openFile'),
  saveFile: (sourceFile) => invoke('saveFile', sourceFile),
  checkFfmpeg: () => invoke('checkFfmpeg'),
  requestThumbnail: (clipId, sourceFile, time) =>
    invoke('requestThumbnail', clipId, sourceFile, time),
  cancelThumbnail: (clipId) => invoke('cancelThumbnail', clipId),
  exportVideo: (job) => invoke('exportVideo', job),
  cancelExport: () => invoke('cancelExport'),
  onExportProgress: (listener) => {
    // Wrapped so the renderer receives only the progress, not the IpcRendererEvent
    const ipcListener = (_event: IpcRendererEvent, progress: ExportProgress): void =>
      listener(progress)
    ipcRenderer.on(IPC.exportProgress, ipcListener)
    return () => {
      ipcRenderer.removeListener(IPC.exportProgress, ipcListener)
    }
  },
  showInFolder: (path) => invoke('showInFolder', path),
  platform: process.platform
}

// The window is sandboxed with context isolation on, so `window.api` is the
// renderer's only way to reach the main process.
contextBridge.exposeInMainWorld('api', api)
