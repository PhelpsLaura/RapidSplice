// @vitest-environment node
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { resolve } from 'path'
import { dialog, type BrowserWindow, type OpenDialogReturnValue } from 'electron'
import type { AbsolutePath } from '../../src/shared/types'
import { showOpenVideoDialog } from '../../src/main/dialogs'
import { isAllowed, resetOpenedFiles } from '../../src/main/openedFiles'

vi.mock('electron', () => ({ dialog: { showOpenDialog: vi.fn() } }))

// The window-less overload; the tests pass no window
const showOpenDialog = vi.mocked(
  dialog.showOpenDialog as (options: Electron.OpenDialogOptions) => Promise<OpenDialogReturnValue>
)

beforeEach(() => {
  // clearMocks keeps implementations, so one test's result would leak into the next
  showOpenDialog.mockReset()
  resetOpenedFiles()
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
        { name: 'All Files', extensions: ['*'] }
      ]
    })
  })

  it('passes the window, so the dialog is a sheet on it', async () => {
    chosen([], true)
    const window = {} as BrowserWindow
    await showOpenVideoDialog(window)
    expect(vi.mocked(dialog.showOpenDialog).mock.calls[0][0]).toBe(window)
  })

  it('returns null when cancelled', async () => {
    chosen([], true)
    expect(await showOpenVideoDialog(null)).toBeNull()
  })

  it('returns null for a relative path and does not allow it', async () => {
    chosen(['clip.mp4'])
    expect(await showOpenVideoDialog(null)).toBeNull()
    expect(isAllowed('clip.mp4' as AbsolutePath)).toBe(false)
  })

  it('returns a valid path normalized and allows it', async () => {
    chosen(['/Users/me/./videos/../clip.mp4'])
    const path = await showOpenVideoDialog(null)
    expect(path).toBe(resolve('/Users/me/clip.mp4'))
    expect(isAllowed(path!)).toBe(true)
  })

  it('returns null when the dialog rejects', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    showOpenDialog.mockRejectedValue(new Error('no dialog'))
    expect(await showOpenVideoDialog(null)).toBeNull()
    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockRestore()
  })
})
