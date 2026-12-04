import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react'
import type {
  AbsolutePath,
  ElectronAPI,
  ExportProgress,
  ExportResult,
  FfmpegCheckResult,
  JpegBytes
} from '../../src/shared/types'
import App from '../../src/renderer/src/App'
import { useStore } from '../../src/renderer/src/store'
import { loadDuration } from '../../src/renderer/src/video'

vi.mock('../../src/renderer/src/video')

const bothFound: FfmpegCheckResult = { ffmpeg: { found: true, version: '9.0.2' }, ffprobe: true }
const ffmpegMissing: FfmpegCheckResult = { ffmpeg: { found: false }, ffprobe: true }

const FIRST = '/Users/me/first.mp4' as AbsolutePath
const SECOND = '/Users/me/second.mp4' as AbsolutePath
const NOTES = '/Users/me/notes.txt' as AbsolutePath
const CANT_PLAY_NOTES = "Can't play notes.txt. Choose a different file."

const checkFfmpeg = vi.fn<ElectronAPI['checkFfmpeg']>()
const openFile = vi.fn<ElectronAPI['openFile']>()
const requestThumbnail = vi.fn<ElectronAPI['requestThumbnail']>()
const cancelThumbnail = vi.fn<ElectronAPI['cancelThumbnail']>()
const saveFile = vi.fn<ElectronAPI['saveFile']>()
const exportVideo = vi.fn<ElectronAPI['exportVideo']>()
const cancelExport = vi.fn<ElectronAPI['cancelExport']>()
const onExportProgress = vi.fn<ElectronAPI['onExportProgress']>()
const showInFolder = vi.fn<ElectronAPI['showInFolder']>()
const unsubscribeProgress = vi.fn()
// The progress callback the store last subscribed
let pushProgress: (progress: ExportProgress) => void = () => {}
const probe = vi.mocked(loadDuration)

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>
let play: MockInstance<HTMLMediaElement['play']>

beforeEach(() => {
  // clearMocks keeps implementations, so one test's mockReturnValue would
  // otherwise leak into the next
  checkFfmpeg.mockReset()
  openFile.mockReset()
  requestThumbnail.mockReset()
  // Pending unless a test says otherwise, so no result lands outside act()
  requestThumbnail.mockReturnValue(new Promise(() => {}))
  cancelThumbnail.mockReset()
  cancelThumbnail.mockResolvedValue(undefined)
  saveFile.mockReset()
  exportVideo.mockReset()
  cancelExport.mockReset()
  cancelExport.mockResolvedValue(undefined)
  showInFolder.mockReset()
  showInFolder.mockResolvedValue(undefined)
  unsubscribeProgress.mockReset()
  pushProgress = () => {}
  onExportProgress.mockReset()
  onExportProgress.mockImplementation((listener) => {
    pushProgress = listener
    return unsubscribeProgress
  })
  probe.mockReset()
  consoleError = vi.spyOn(console, 'error')
  // jsdom doesn't implement playback and reports it through console.error
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  // The player's frame loop would update state outside act() after a play event
  vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  // jsdom has no scrollIntoView; the clip row calls it on each added card
  Element.prototype.scrollIntoView = vi.fn()
  const api: ElectronAPI = {
    checkFfmpeg,
    openFile,
    requestThumbnail,
    cancelThumbnail,
    saveFile,
    exportVideo,
    cancelExport,
    onExportProgress,
    showInFolder,
    platform: 'darwin'
  }
  window.api = api
  useStore.setState(useStore.getInitialState(), true)
})

afterEach(() => {
  // Restore even when the expect fails, or every later test inherits the spies
  try {
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    vi.restoreAllMocks()
  }
})

function checkFinished(): Promise<void> {
  return waitFor(() => expect(useStore.getState().ffmpeg).not.toBeNull())
}

async function renderReady(): Promise<void> {
  checkFfmpeg.mockResolvedValue(bothFound)
  render(<App />)
  await checkFinished()
}

// A promise the test settles by hand
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => (resolve = res))
  return { promise, resolve }
}

// Lets pending promise callbacks (dialog, probe) run
function settle(): Promise<void> {
  return act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))
}

const openModal = (): HTMLElement => screen.getByRole('dialog', { name: 'Open a video to start' })
const toolbar = (): HTMLElement => screen.getByRole('banner')

function clickModalOpen(): void {
  fireEvent.click(within(openModal()).getByRole('button', { name: 'Open' }))
}

function clickToolbarOpen(): void {
  fireEvent.click(within(toolbar()).getByRole('button', { name: 'Open' }))
}

// Opens `path` from the modal; the probe answers with `duration`
async function openFromModal(path: AbsolutePath | null, duration: number | null): Promise<void> {
  openFile.mockResolvedValueOnce(path)
  probe.mockResolvedValueOnce(duration)
  clickModalOpen()
  await settle()
}

async function openFromToolbar(path: AbsolutePath | null, duration: number | null): Promise<void> {
  openFile.mockResolvedValueOnce(path)
  probe.mockResolvedValueOnce(duration)
  clickToolbarOpen()
  await settle()
}

// fireEvent returns false when the event was default-prevented
function space(): boolean {
  return fireEvent.keyDown(window, { key: ' ' })
}

// Seeks the player's video to `time`, as a scrub or playback would
function seekTo(time: number): void {
  const video = document.querySelector('video')!
  Object.defineProperty(video, 'currentTime', { value: time, configurable: true, writable: true })
  fireEvent.seeked(video)
}

const markTime = (name: 'In' | 'Out'): string =>
  screen.getByRole('button', { name: new RegExp(`^${name}`) }).querySelector('.mark-btn-time')
    ?.textContent ?? ''
const addClipButton = (): HTMLElement => screen.getByRole('button', { name: 'Add Clip' })
const cards = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>('.clip-card'))
const cardNames = (): string[] =>
  cards().map((card) => card.querySelector('.clip-filename')?.textContent ?? '')

// Marks In and Out at the given times and clicks Add Clip
function addClipAt(inPoint: number, outPoint: number): void {
  seekTo(inPoint)
  fireEvent.keyDown(window, { key: 'i' })
  seekTo(outPoint)
  fireEvent.keyDown(window, { key: 'o' })
  fireEvent.click(addClipButton())
}

const JPEG: JpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])

describe('App', () => {
  it('shows no modal while the check is running', () => {
    checkFfmpeg.mockReturnValue(new Promise(() => {}))
    render(<App />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('shows the open modal over the empty layout after a passing check', async () => {
    await renderReady()
    expect(openModal()).toBeInTheDocument()
    expect(within(toolbar()).getByText('No file open')).toBeInTheDocument()
  })

  it('shows the ffmpeg modal, not the open modal, when a binary is missing', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    expect(screen.getByRole('dialog', { name: 'ffmpeg not found' })).toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  // jsdom doesn't enforce inert, so only the attribute can be checked here
  it('makes the toolbar and player inert behind the ffmpeg modal', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    expect(toolbar().closest('[inert]')).not.toBeNull()
    expect(screen.getByRole('slider', { name: 'Seek' }).closest('[inert]')).not.toBeNull()
  })

  it('makes the toolbar and player inert behind the open modal', async () => {
    await renderReady()
    expect(toolbar().closest('[inert]')).not.toBeNull()
    expect(screen.getByRole('slider', { name: 'Seek' }).closest('[inert]')).not.toBeNull()
  })

  it('makes nothing inert once a file is open', async () => {
    await renderReady()
    await openFromModal(FIRST, 60)
    expect(document.querySelector('[inert]')).toBeNull()
  })

  it('shows the open modal when Check Again succeeds', async () => {
    checkFfmpeg.mockResolvedValueOnce(ffmpegMissing).mockResolvedValueOnce(bothFound)
    render(<App />)
    await checkFinished()

    fireEvent.click(screen.getByRole('button', { name: 'Check Again' }))
    await waitFor(() => expect(openModal()).toBeInTheDocument())
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
  })

  it('leaves the modal up when the dialog is cancelled', async () => {
    await renderReady()
    await openFromModal(null, null)
    expect(openModal()).toBeInTheDocument()
    expect(probe).not.toHaveBeenCalled()
  })

  it('closes the modal and names the file once a playable file is opened', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    expect(probe).toHaveBeenCalledWith(`media://local/${encodeURIComponent(FIRST)}`)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(within(toolbar()).getByText('first.mp4')).toBeInTheDocument()
    expect(useStore.getState().player).toEqual({
      sourceFile: FIRST,
      duration: 120,
      inPoint: 0,
      outPoint: 120
    })
  })

  it('keeps the modal and shows the error for an unplayable file', async () => {
    await renderReady()
    await openFromModal(NOTES, null)
    expect(within(openModal()).getByText(CANT_PLAY_NOTES)).toBeInTheDocument()
    expect(useStore.getState().player).toBeNull()
  })

  it('keeps the open file on an unplayable one, until the next successful open', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)

    await openFromToolbar(NOTES, null)
    expect(within(toolbar()).getByText('first.mp4')).toBeInTheDocument()
    expect(within(toolbar()).getByText(CANT_PLAY_NOTES)).toBeInTheDocument()
    expect(useStore.getState().player?.sourceFile).toBe(FIRST)

    await openFromToolbar(SECOND, 60)
    expect(within(toolbar()).getByText('second.mp4')).toBeInTheDocument()
    expect(screen.queryByText(CANT_PLAY_NOTES)).not.toBeInTheDocument()
  })

  it('keeps the last file chosen when opens overlap', async () => {
    await renderReady()
    const firstProbe = deferred<number | null>()
    openFile.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(SECOND)
    probe.mockReturnValueOnce(firstProbe.promise).mockResolvedValueOnce(60)

    clickModalOpen()
    await settle()
    clickModalOpen()
    await settle()
    firstProbe.resolve(120)
    await settle()

    expect(useStore.getState().player?.sourceFile).toBe(SECOND)
    expect(within(toolbar()).getByText('second.mp4')).toBeInTheDocument()
  })

  it('still loads a pending file when a later dialog is cancelled', async () => {
    await renderReady()
    const firstProbe = deferred<number | null>()
    openFile.mockResolvedValueOnce(FIRST).mockResolvedValueOnce(null)
    probe.mockReturnValueOnce(firstProbe.promise)

    clickModalOpen()
    await settle()
    clickModalOpen()
    await settle()
    firstProbe.resolve(120)
    await settle()

    expect(useStore.getState().player?.sourceFile).toBe(FIRST)
  })

  it('starts a newly opened file paused at zero, even while one is playing', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    const video = document.querySelector('video')!
    Object.defineProperty(video, 'currentTime', { value: 42, configurable: true })
    fireEvent.play(video)
    fireEvent.timeUpdate(video)
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()
    expect(document.querySelector('.timestamp')).toHaveTextContent('00:00:42.00')

    // The same file again still starts over
    await openFromToolbar(FIRST, 120)
    expect(document.querySelector('video')).not.toBe(video)
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument()
    expect(document.querySelector('.timestamp')).toHaveTextContent('00:00:00.00')
  })

  it('toggles playback with Space once a file is open', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    expect(space()).toBe(false)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('leaves Space alone while the open modal is shown', async () => {
    await renderReady()
    expect(space()).toBe(true)
    expect(play).not.toHaveBeenCalled()
  })

  it('leaves Space alone while the ffmpeg modal is shown', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    expect(space()).toBe(true)
  })

  it('logs once and changes nothing when the dialog call fails', async () => {
    await renderReady()
    consoleError.mockImplementation(() => {})
    openFile.mockRejectedValueOnce(new Error('IPC failed'))
    clickModalOpen()
    await settle()

    expect(consoleError).toHaveBeenCalledTimes(1)
    consoleError.mockClear() // expected here only; afterEach checks for others
    expect(openModal()).toBeInTheDocument()
    expect(useStore.getState().player).toBeNull()
  })

  it('marks In and Out with I and O', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    seekTo(10.5)
    expect(fireEvent.keyDown(window, { key: 'i' })).toBe(false)
    seekTo(42.25)
    expect(fireEvent.keyDown(window, { key: 'o' })).toBe(false)

    expect(markTime('In')).toBe('00:00:10.50')
    expect(markTime('Out')).toBe('00:00:42.25')
    expect(addClipButton()).toBeEnabled()
  })

  it('adds the clip and keeps In and Out', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    seekTo(10.5)
    fireEvent.keyDown(window, { key: 'i' })
    seekTo(42.25)
    fireEvent.keyDown(window, { key: 'o' })

    fireEvent.click(addClipButton())
    expect(markTime('In')).toBe('00:00:10.50')
    expect(markTime('Out')).toBe('00:00:42.25')
    expect(addClipButton()).toBeEnabled()
    const { clips } = useStore.getState()
    expect(clips).toHaveLength(1)
    expect(clips[0]).toMatchObject({ sourceFile: FIRST, startTime: 10.5, endTime: 42.25 })
  })

  it('disables Add Clip when In is set after Out', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    seekTo(30)
    fireEvent.keyDown(window, { key: 'o' })
    seekTo(60)
    fireEvent.keyDown(window, { key: 'i' })
    expect(addClipButton()).toBeDisabled()
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      'Out point must be at least 0.01 seconds after In point.'
    )

    fireEvent.click(screen.getByRole('button', { name: 'Swap In and Out' }))
    expect(markTime('In')).toBe('00:00:30.00')
    expect(markTime('Out')).toBe('00:01:00.00')
    expect(addClipButton()).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Swap In and Out' })).not.toBeInTheDocument()
  })

  it('leaves I and O alone while the open modal is shown', async () => {
    await renderReady()
    expect(fireEvent.keyDown(window, { key: 'i' })).toBe(true)
    expect(fireEvent.keyDown(window, { key: 'o' })).toBe(true)
    expect(useStore.getState().player).toBeNull()
    expect(markTime('In')).toBe('00:00:00.00')
    expect(markTime('Out')).toBe('00:00:00.00')
  })

  it('adds a card that shows loading, then the thumbnail', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    const thumbnail = deferred<JpegBytes | null>()
    requestThumbnail.mockReturnValueOnce(thumbnail.promise)
    expect(cards()).toHaveLength(0)

    addClipAt(12, 50)
    expect(requestThumbnail).toHaveBeenCalledWith(useStore.getState().clips[0]!.id, FIRST, 12)
    expect(cards()).toHaveLength(1)
    expect(within(cards()[0]!).getByText('Loading…')).toBeInTheDocument()
    expect(document.querySelector('.sequence-count')).toHaveTextContent('1 clip · 38s total')

    thumbnail.resolve(JPEG)
    await settle()
    expect(within(cards()[0]!).getByRole('img', { name: 'Frame at 00:00:12' })).toHaveAttribute(
      'src',
      'blob:test-1'
    )
  })

  it('moves and removes cards', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    addClipAt(10, 20)
    addClipAt(30, 45)
    // The clips' lengths tell the cards apart
    const durations = (): string[] =>
      cards().map((card) => card.querySelector('.clip-duration')?.textContent ?? '')
    expect(durations()).toEqual(['10s', '15s'])

    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Move Clip Right' }))
    expect(durations()).toEqual(['15s', '10s'])

    const removed = useStore.getState().clips[0]!.id
    fireEvent.click(within(cards()[0]!).getByRole('button', { name: 'Remove Clip' }))
    expect(durations()).toEqual(['10s'])
    // Its thumbnail was still loading
    expect(cancelThumbnail).toHaveBeenCalledWith(removed)
    expect(useStore.getState().clips).toHaveLength(1)
    expect(Object.keys(useStore.getState().thumbnails)).toEqual([useStore.getState().clips[0]!.id])
  })

  it('keeps each card on its own file across opens', async () => {
    await renderReady()
    await openFromModal(FIRST, 120)
    addClipAt(10, 20)
    await openFromToolbar(SECOND, 60)
    addClipAt(5, 15)
    expect(cardNames()).toEqual(['first.mp4', 'second.mp4'])
  })

  it('makes the clip row inert behind the open modal', async () => {
    await renderReady()
    expect(document.querySelector('.sequence-section')?.closest('[inert]')).not.toBeNull()
  })

  it('leaves I and O alone while the ffmpeg modal is shown', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    // A file already in the store, so only the modal can be what stops them
    act(() => useStore.getState().loadFile(FIRST, 120))
    seekTo(30)
    expect(fireEvent.keyDown(window, { key: 'i' })).toBe(true)
    expect(fireEvent.keyDown(window, { key: 'o' })).toBe(true)
    expect(useStore.getState().player).toMatchObject({ inPoint: 0, outPoint: 120 })
  })

  it('makes the export bar inert behind the open modal, showing No clips yet', async () => {
    await renderReady()
    const bar = document.querySelector('.export-bar')!
    expect(bar.closest('[inert]')).not.toBeNull()
    expect(bar).toHaveTextContent('No clips yet')
  })

  it('makes the export bar inert behind the ffmpeg modal', async () => {
    checkFfmpeg.mockResolvedValue(ffmpegMissing)
    render(<App />)
    await checkFinished()
    expect(document.querySelector('.export-bar')?.closest('[inert]')).not.toBeNull()
  })

  describe('export', () => {
    const OUT = '/Users/me/out.mp4' as AbsolutePath
    const bar = (): HTMLElement => document.querySelector<HTMLElement>('.export-bar')!
    const barButton = (name: string): HTMLElement => within(bar()).getByRole('button', { name })

    async function readyWithClips(): Promise<void> {
      await renderReady()
      await openFromModal(FIRST, 120)
      addClipAt(10, 20)
      addClipAt(30, 45)
    }

    it('leaves the bar idle when the save dialog is cancelled', async () => {
      await readyWithClips()
      saveFile.mockResolvedValueOnce(null)
      fireEvent.click(barButton('Export'))
      await settle()
      expect(saveFile).toHaveBeenCalledExactlyOnceWith(FIRST)
      expect(exportVideo).not.toHaveBeenCalled()
      expect(bar()).toHaveTextContent('2 clips · 25s · first.mp4')
    })

    it('runs Export → save dialog → running → success → Show in Finder → Dismiss', async () => {
      await readyWithClips()
      const result = deferred<ExportResult>()
      saveFile.mockResolvedValueOnce(OUT)
      exportVideo.mockReturnValueOnce(result.promise)

      fireEvent.click(barButton('Export'))
      await settle()
      expect(bar()).toHaveClass('export-bar--running')
      expect(bar()).toHaveTextContent('Checking source formats…')
      expect(barButton('Export')).toBeDisabled()

      act(() => pushProgress({ status: 'cutting-clips', clipIndex: 1 }))
      expect(bar()).toHaveTextContent('Cutting clip 2 of 2 (first.mp4)…')
      act(() => pushProgress({ status: 'joining-clips' }))
      expect(bar()).toHaveTextContent('Joining 2 clips…')

      result.resolve({ kind: 'success', outputPath: OUT })
      await settle()
      expect(bar()).toHaveClass('export-bar--success')
      expect(bar()).toHaveTextContent('Export complete')
      expect(bar()).toHaveTextContent(OUT)

      fireEvent.click(barButton('Show in Finder'))
      expect(showInFolder).toHaveBeenCalledExactlyOnceWith(OUT)
      await settle()

      fireEvent.click(barButton('Dismiss'))
      expect(bar()).not.toHaveClass('export-bar--success')
      expect(bar()).toHaveTextContent('2 clips · 25s · first.mp4')
    })

    it('exports clips from two files in the order they were added', async () => {
      await renderReady()
      await openFromModal(FIRST, 120)
      addClipAt(10, 20)
      await openFromToolbar(SECOND, 60)
      addClipAt(5, 15)
      const sources = (): AbsolutePath[] =>
        exportVideo.mock.lastCall![0].clips.map((clip) => clip.sourceFile)

      saveFile.mockResolvedValueOnce(OUT)
      exportVideo.mockResolvedValueOnce({ kind: 'success', outputPath: OUT })
      fireEvent.click(barButton('Export'))
      await settle()
      expect(saveFile).toHaveBeenCalledExactlyOnceWith(FIRST)
      expect(exportVideo).toHaveBeenCalledTimes(1)
      const [job] = exportVideo.mock.lastCall!
      expect(job.outputPath).toBe(OUT)
      expect(job.clips).toMatchObject([
        { sourceFile: FIRST, startTime: 10, endTime: 20 },
        { sourceFile: SECOND, startTime: 5, endTime: 15 }
      ])

      fireEvent.click(barButton('Dismiss'))
      fireEvent.click(within(cards()[1]!).getByRole('button', { name: 'Move Clip Left' }))
      saveFile.mockResolvedValueOnce(OUT)
      exportVideo.mockResolvedValueOnce({ kind: 'success', outputPath: OUT })
      fireEvent.click(barButton('Export'))
      await settle()
      expect(saveFile).toHaveBeenLastCalledWith(SECOND)
      expect(exportVideo).toHaveBeenCalledTimes(2)
      expect(sources()).toEqual([SECOND, FIRST])
    })

    it('shows Cancelling… after Cancel, then idle when main confirms', async () => {
      await readyWithClips()
      const result = deferred<ExportResult>()
      saveFile.mockResolvedValueOnce(OUT)
      exportVideo.mockReturnValueOnce(result.promise)
      fireEvent.click(barButton('Export'))
      await settle()

      fireEvent.click(barButton('Cancel'))
      expect(bar()).toHaveTextContent('Cancelling…')
      expect(barButton('Cancel')).toBeDisabled()
      expect(barButton('Export')).toBeDisabled()
      expect(cancelExport).toHaveBeenCalledTimes(1)

      result.resolve({ kind: 'cancelled' })
      await settle()
      expect(bar()).toHaveTextContent('2 clips · 25s · first.mp4')
    })
  })
})
