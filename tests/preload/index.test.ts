import { describe, it, expect, vi, beforeAll } from 'vitest'
import type {
  AbsolutePath,
  ClipId,
  ElectronAPI,
  ExportJob,
  ExportProgress
} from '../../src/shared/types'
import { IPC } from '../../src/shared/ipc'

// Holds the object the preload passes to contextBridge. Stored by a plain
// function because Vitest clears mock.calls before each test.
const exposed = vi.hoisted(() => ({ api: null as ElectronAPI | null }))

const ipcRenderer = vi.hoisted(() => ({
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn()
}))

vi.mock('electron', () => ({
  contextBridge: {
    exposeInMainWorld: (_key: string, value: ElectronAPI) => {
      exposed.api = value
    }
  },
  ipcRenderer
}))

function getApi(): ElectronAPI {
  if (!exposed.api) throw new Error('preload did not expose an api')
  return exposed.api
}

describe('preload', () => {
  beforeAll(async () => {
    await import('../../src/preload/index')
  })

  it('exposes exactly the ElectronAPI methods plus platform', () => {
    expect(Object.keys(getApi()).sort()).toEqual(
      [
        'cancelExport',
        'cancelThumbnail',
        'checkFfmpeg',
        'exportVideo',
        'requestThumbnail',
        'onExportProgress',
        'openFile',
        'platform',
        'saveFile',
        'showInFolder'
      ].sort()
    )
  })

  it('invokes the right channel with the right arguments', async () => {
    const api = getApi()
    const input = '/in.mp4' as AbsolutePath
    const output = '/out.mp4' as AbsolutePath
    const job: ExportJob = {
      clips: [{ id: 'a' as ClipId, sourceFile: input, startTime: 0, endTime: 1 }],
      outputPath: output
    }

    await api.openFile()
    await api.saveFile(input)
    await api.checkFfmpeg()
    await api.requestThumbnail('a' as ClipId, input, 2.5)
    await api.cancelThumbnail('a' as ClipId)
    await api.exportVideo(job)
    await api.cancelExport()
    await api.showInFolder(output)

    expect(ipcRenderer.invoke.mock.calls).toEqual([
      [IPC.openFile],
      [IPC.saveFile, input],
      [IPC.checkFfmpeg],
      [IPC.requestThumbnail, 'a', input, 2.5],
      [IPC.cancelThumbnail, 'a'],
      [IPC.exportVideo, job],
      [IPC.cancelExport],
      [IPC.showInFolder, output]
    ])
  })

  it('passes only the progress payload to onExportProgress callbacks', () => {
    const listener = vi.fn()
    getApi().onExportProgress(listener)

    expect(ipcRenderer.on).toHaveBeenCalledTimes(1)
    const [channel, ipcListener] = ipcRenderer.on.mock.calls[0]!
    expect(channel).toBe(IPC.exportProgress)

    const progress: ExportProgress = { status: 'cutting-clips', clipIndex: 1 }
    ipcListener({ sender: {} }, progress)

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(progress)
  })

  it('unsubscribe removes the same listener it registered', () => {
    const unsubscribe = getApi().onExportProgress(vi.fn())
    const listener = ipcRenderer.on.mock.calls[0]![1]

    unsubscribe()

    expect(ipcRenderer.removeListener).toHaveBeenCalledTimes(1)
    expect(ipcRenderer.removeListener).toHaveBeenCalledWith(IPC.exportProgress, listener)
  })

  it('exposes process.platform', () => {
    expect(getApi().platform).toBe(process.platform)
  })
})
