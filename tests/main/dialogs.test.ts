// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { resolve } from 'path'
import {
  dialog,
  type BrowserWindow,
  type OpenDialogReturnValue,
  type SaveDialogReturnValue
} from 'electron'
import type { AbsolutePath } from '../../src/shared/types'
import { showOpenVideoDialog, showSaveVideoDialog } from '../../src/main/dialogs'
import { exportToPathIsAllowed, resetExportOutputs } from '../../src/main/exportOutputs'
import { allowOpenedPath, openedPathIsAllowed, resetOpenedFiles } from '../../src/main/openedFiles'

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() } }))

// The window-less overload; the tests pass no window
const showOpenDialog = vi.mocked(
  dialog.showOpenDialog as (options: Electron.OpenDialogOptions) => Promise<OpenDialogReturnValue>
)

const showSaveDialog = vi.mocked(
  dialog.showSaveDialog as (options: Electron.SaveDialogOptions) => Promise<SaveDialogReturnValue>
)

beforeEach(() => {
  // clearMocks keeps implementations, so one test's result would leak into the next
  showOpenDialog.mockReset()
  showSaveDialog.mockReset()
  resetOpenedFiles()
  resetExportOutputs()
})

function chosen(filePaths: string[], canceled = false): void {
  showOpenDialog.mockResolvedValue({ canceled, filePaths })
}

describe('showOpenVideoDialog', () => {
  it('offers videos first, then all files', async () => {
    chosen([], true)
    await showOpenVideoDialog(null)
    expect(showOpenDialog).toHaveBeenCalledWith({
      properties: ['openFile'],
      filters: [
        { name: 'Videos', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'] },
        { name: 'All files', extensions: ['*'] }
      ]
    })
  })

  it('passes the window, so the dialog is a sheet on it', async () => {
    chosen([], true)
    const window = {} as BrowserWindow
    await showOpenVideoDialog(window)
    expect(vi.mocked(dialog.showOpenDialog).mock.calls[0]![0]).toBe(window)
  })

  it('returns null when cancelled', async () => {
    chosen([], true)
    expect(await showOpenVideoDialog(null)).toBeNull()
  })

  it('returns null for a relative path and does not allow it', async () => {
    chosen(['clip.mp4'])
    expect(await showOpenVideoDialog(null)).toBeNull()
    expect(openedPathIsAllowed('clip.mp4' as AbsolutePath)).toBe(false)
  })

  it('returns a valid path normalized and allows it', async () => {
    chosen(['/Users/me/./videos/../clip.mp4'])
    const path = await showOpenVideoDialog(null)
    expect(path).toBe(resolve('/Users/me/clip.mp4'))
    expect(openedPathIsAllowed(path!)).toBe(true)
  })

  it('returns null when the dialog rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    showOpenDialog.mockRejectedValue(new Error('no dialog'))
    expect(await showOpenVideoDialog(null)).toBeNull()
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })
})

describe('showSaveVideoDialog', () => {
  const SOURCE = resolve('/Users/me/Movies/recording.mp4') as AbsolutePath
  const BASE = {
    title: 'Export Video',
    buttonLabel: 'Export',
    properties: ['createDirectory', 'showOverwriteConfirmation']
  }

  function saved(filePath: string, canceled = false): void {
    showSaveDialog.mockResolvedValue({ canceled, filePath })
  }

  it("opens in an opened source's folder, named after it, filtered to its extension", async () => {
    allowOpenedPath(SOURCE)
    saved('', true)
    await showSaveVideoDialog(null, SOURCE)
    expect(showSaveDialog).toHaveBeenCalledWith({
      ...BASE,
      defaultPath: resolve('/Users/me/Movies/recording-edited.mp4'),
      filters: [{ name: 'Video', extensions: ['mp4'] }]
    })
  })

  it('has no filter for a source with no extension', async () => {
    const noExt = resolve('/Users/me/Movies/recording') as AbsolutePath
    allowOpenedPath(noExt)
    saved('', true)
    await showSaveVideoDialog(null, noExt)
    expect(showSaveDialog).toHaveBeenCalledWith({
      ...BASE,
      defaultPath: resolve('/Users/me/Movies/recording-edited')
    })
  })

  it.each([
    ['a file that was never opened', SOURCE],
    ['a relative path', 'recording.mp4'],
    ['a non-string', 42],
    ['no argument', undefined]
  ])('opens with no default for %s', async (_name, arg) => {
    saved('', true)
    await showSaveVideoDialog(null, arg)
    expect(showSaveDialog).toHaveBeenCalledWith(BASE)
  })

  it('passes the window, so the dialog is a sheet on it', async () => {
    saved('', true)
    const window = {} as BrowserWindow
    await showSaveVideoDialog(window, SOURCE)
    expect(vi.mocked(dialog.showSaveDialog).mock.calls[0]![0]).toBe(window)
  })

  it('returns the chosen path normalized and allows it as an output', async () => {
    saved('/Users/me/Movies/./out.mp4')
    const path = await showSaveVideoDialog(null, SOURCE)
    expect(path).toBe(resolve('/Users/me/Movies/out.mp4'))
    expect(exportToPathIsAllowed(path!)).toBe(true)
  })

  it('returns null when cancelled and allows nothing', async () => {
    saved('/Users/me/Movies/out.mp4', true)
    expect(await showSaveVideoDialog(null, SOURCE)).toBeNull()
    expect(exportToPathIsAllowed(resolve('/Users/me/Movies/out.mp4') as AbsolutePath)).toBe(false)
  })

  it('returns null for a relative path and does not allow it', async () => {
    saved('out.mp4')
    expect(await showSaveVideoDialog(null, SOURCE)).toBeNull()
    expect(exportToPathIsAllowed('out.mp4' as AbsolutePath)).toBe(false)
  })

  it('returns null and logs when the dialog rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    showSaveDialog.mockRejectedValue(new Error('no dialog'))
    expect(await showSaveVideoDialog(null, SOURCE)).toBeNull()
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })
})
