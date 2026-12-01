import type { ElectronAPI } from './types'

// The `window.api` methods that call main with `invoke`. The preload handles
// `onExportProgress` and `platform` itself.
export type InvokeMethod = Exclude<keyof ElectronAPI, 'onExportProgress' | 'platform'>

// Each channel's arguments and result come from ElectronAPI, so the preload,
// main and the renderer's types can't drift apart. Arguments go over IPC in
// the same order as the method's parameters.
export type InvokeArgs<M extends InvokeMethod> = Parameters<ElectronAPI[M]>
export type InvokeResult<M extends InvokeMethod> = Awaited<ReturnType<ElectronAPI[M]>>

// IPC channel names, shared by the preload and main so they can't drift apart.
// `satisfies` fails to compile if an invoke method has no channel.
export const IPC = {
  openFile: 'dialog:open-file',
  saveFile: 'dialog:save-file',
  checkFfmpeg: 'ffmpeg:check-ffmpeg',
  requestThumbnail: 'ffmpeg:request-thumbnail',
  cancelThumbnail: 'ffmpeg:cancel-thumbnail',
  exportVideo: 'ffmpeg:export-video',
  cancelExport: 'ffmpeg:cancel-export',
  exportProgress: 'ffmpeg:export-progress',
  showInFolder: 'shell:show-in-folder'
} as const satisfies Record<InvokeMethod | 'exportProgress', string>
