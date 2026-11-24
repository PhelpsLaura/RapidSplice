// @vitest-environment node
import { EventEmitter } from 'events'
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest'
import { BrowserWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { AbsolutePath, ExportProgress, JpegBytes } from '../../src/shared/types'
import { IPC } from '../../src/shared/ipc'
import { showOpenVideoDialog } from '../../src/main/dialogs'
import {
  cancelThumbnail,
  cancelWindowThumbnails,
  checkFfmpeg,
  parseClipId,
  parseThumbnailArgs,
  requestThumbnail
} from '../../src/main/ffmpeg'
import {
  cancelThumbnailsOnUnload,
  registerIpcHandlers,
  sendExportProgress
} from '../../src/main/ipc'

type Listener = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown

// Every (channel, listener) pair passed to ipcMain.handle. Stored by a plain
// function, not read from mock.calls, since Vitest clears calls before each test.
const registered = vi.hoisted(() => [] as [string, Listener][])

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, listener: Listener) => {
      registered.push([channel, listener])
    }
  },
  BrowserWindow: { fromWebContents: vi.fn() }
}))

vi.mock('../../src/main/dialogs', () => ({ showOpenVideoDialog: vi.fn() }))

vi.mock('../../src/main/ffmpeg', () => ({
  checkFfmpeg: vi.fn(),
  parseClipId: vi.fn(),
  parseThumbnailArgs: vi.fn(),
  requestThumbnail: vi.fn(),
  cancelThumbnail: vi.fn(),
  cancelWindowThumbnails: vi.fn()
}))

const WINDOW_ID = 7

// The event Electron passes a handler; only `sender.id` is read, and
// `sender` itself for openFile
const sender = { id: WINDOW_ID }
const event = { sender } as unknown as IpcMainInvokeEvent

// Calls the channel's handler the way Electron does: the event, then the
// renderer's arguments
function invoke(channel: string, ...args: unknown[]): unknown {
  const entry = registered.find(([c]) => c === channel)
  if (entry === undefined) throw new Error(`no handler for ${channel}`)
  return entry[1](event, ...args)
}

beforeAll(() => {
  registerIpcHandlers()
})

beforeEach(() => {
  // clearMocks keeps implementations, so one test's return value would leak into the next
  vi.resetAllMocks()
})

describe('registerIpcHandlers', () => {
  it('registers one handler per invoke channel, each once, and none for export progress', () => {
    const channels = registered.map(([channel]) => channel)
    const expected = Object.entries(IPC)
      .filter(([method]) => method !== 'exportProgress')
      .map(([, channel]) => channel)
    expect([...channels].sort()).toEqual([...expected].sort())
    expect(channels).not.toContain(IPC.exportProgress)
  })
})

describe('openFile handler', () => {
  it("shows the dialog on the sender's window and returns its result", async () => {
    const window = {} as BrowserWindow
    vi.mocked(BrowserWindow.fromWebContents).mockReturnValue(window)
    vi.mocked(showOpenVideoDialog).mockResolvedValue('/videos/clip.mp4' as AbsolutePath)

    expect(await invoke(IPC.openFile)).toBe('/videos/clip.mp4')
    expect(BrowserWindow.fromWebContents).toHaveBeenCalledWith(sender)
    expect(showOpenVideoDialog).toHaveBeenCalledWith(window)
  })
})

describe('checkFfmpeg handler', () => {
  it("returns checkFfmpeg's result", async () => {
    const result = { ffmpeg: { found: true as const, version: '7.1' }, ffprobe: true }
    vi.mocked(checkFfmpeg).mockResolvedValue(result)

    expect(await invoke(IPC.checkFfmpeg)).toBe(result)
  })
})

describe('getThumbnail handler', () => {
  it('passes the raw arguments to the parser', async () => {
    vi.mocked(parseThumbnailArgs).mockReturnValue(null)
    await invoke(IPC.getThumbnail, 'clip-1', '/videos/clip.mp4', 3)
    expect(parseThumbnailArgs).toHaveBeenCalledWith(['clip-1', '/videos/clip.mp4', 3])
  })

  it('returns null and requests nothing when the parser rejects the arguments', async () => {
    vi.mocked(parseThumbnailArgs).mockReturnValue(null)

    expect(await invoke(IPC.getThumbnail, 'bad id', 42)).toBeNull()
    expect(requestThumbnail).not.toHaveBeenCalled()
    expect(cancelThumbnail).not.toHaveBeenCalled()
    expect(cancelWindowThumbnails).not.toHaveBeenCalled()
    expect(checkFfmpeg).not.toHaveBeenCalled()
  })

  it("requests the parsed thumbnail for the sender's window and returns the result", async () => {
    const sourceFile = '/videos/clip.mp4' as AbsolutePath
    const bytes = new Uint8Array([0xff, 0xd8]) as JpegBytes
    vi.mocked(parseThumbnailArgs).mockReturnValue({ clipId: 'clip-1', sourceFile, time: 3 })
    vi.mocked(requestThumbnail).mockResolvedValue(bytes)

    expect(await invoke(IPC.getThumbnail, 'clip-1', '/videos/clip.mp4', 3)).toBe(bytes)
    expect(requestThumbnail).toHaveBeenCalledWith(WINDOW_ID, 'clip-1', sourceFile, 3)
  })
})

describe('cancelThumbnail handler', () => {
  it("cancels the clip's request for the sender's window", async () => {
    vi.mocked(parseClipId).mockReturnValue('clip-1')

    expect(await invoke(IPC.cancelThumbnail, 'clip-1')).toBeUndefined()
    expect(parseClipId).toHaveBeenCalledWith('clip-1')
    expect(cancelThumbnail).toHaveBeenCalledWith(WINDOW_ID, 'clip-1')
  })

  it.each([
    ['no arguments', []],
    ['two arguments', ['clip-1', 'clip-2']]
  ])('cancels nothing with %s', async (_name, args) => {
    // The parser would accept the id, so only the argument count stops it
    vi.mocked(parseClipId).mockReturnValue('clip-1')

    expect(await invoke(IPC.cancelThumbnail, ...args)).toBeUndefined()
    expect(cancelThumbnail).not.toHaveBeenCalled()
  })

  it('cancels nothing when the parser rejects the id', async () => {
    vi.mocked(parseClipId).mockReturnValue(null)

    expect(await invoke(IPC.cancelThumbnail, 'bad id')).toBeUndefined()
    expect(cancelThumbnail).not.toHaveBeenCalled()
    expect(cancelWindowThumbnails).not.toHaveBeenCalled()
    expect(requestThumbnail).not.toHaveBeenCalled()
    expect(checkFfmpeg).not.toHaveBeenCalled()
  })
})

describe('cancelThumbnailsOnUnload', () => {
  // A WebContents that emits events like Electron's; its id can't be read
  // once `alive` is false, as with a destroyed WebContents
  function fakeWebContents(): { contents: WebContents; destroy: () => void } {
    let alive = true
    const emitter = new EventEmitter()
    Object.defineProperty(emitter, 'id', {
      get: () => {
        if (!alive) throw new Error('Object has been destroyed')
        return WINDOW_ID
      }
    })
    return {
      contents: emitter as unknown as WebContents,
      destroy: () => {
        alive = false
      }
    }
  }

  it('cancels on a reload', () => {
    const { contents } = fakeWebContents()
    cancelThumbnailsOnUnload(contents)
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(cancelWindowThumbnails).toHaveBeenCalledExactlyOnceWith(WINDOW_ID)
  })

  it.each([
    ['a same-document navigation', { isMainFrame: true, isSameDocument: true }],
    ['a subframe navigation', { isMainFrame: false, isSameDocument: false }]
  ])('cancels nothing on %s', (_name, details) => {
    const { contents } = fakeWebContents()
    cancelThumbnailsOnUnload(contents)
    contents.emit('did-start-navigation', details)
    expect(cancelWindowThumbnails).not.toHaveBeenCalled()
  })

  it('cancels when the renderer process is gone', () => {
    const { contents } = fakeWebContents()
    cancelThumbnailsOnUnload(contents)
    contents.emit('render-process-gone', {}, { reason: 'crashed', exitCode: 1 })
    expect(cancelWindowThumbnails).toHaveBeenCalledExactlyOnceWith(WINDOW_ID)
  })

  it('cancels once on destroyed, after the id can no longer be read', () => {
    const { contents, destroy } = fakeWebContents()
    cancelThumbnailsOnUnload(contents)
    destroy()
    contents.emit('destroyed')
    contents.emit('destroyed')
    expect(cancelWindowThumbnails).toHaveBeenCalledExactlyOnceWith(WINDOW_ID)
  })
})

describe('sendExportProgress', () => {
  const progress: ExportProgress = { phase: 'trimming', clipIndex: 2 }

  it('sends the progress to a live sender', () => {
    const send = vi.fn()
    sendExportProgress({ isDestroyed: () => false, send } as unknown as WebContents, progress)
    expect(send).toHaveBeenCalledExactlyOnceWith(IPC.exportProgress, progress)
  })

  it('sends nothing to a destroyed sender', () => {
    const send = vi.fn()
    sendExportProgress({ isDestroyed: () => true, send } as unknown as WebContents, progress)
    expect(send).not.toHaveBeenCalled()
  })
})
