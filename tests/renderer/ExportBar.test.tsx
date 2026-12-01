import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import type { AbsolutePath, Clip, ClipId, NonEmpty } from '../../src/shared/types'
import ExportBar from '../../src/renderer/src/ExportBar'
import { useStore, type ExportState } from '../../src/renderer/src/store'

// React reports act() warnings through console.error; fail on any of them
let consoleError: MockInstance<typeof console.error>

const startExport = vi.fn(async () => {})
const cancelExport = vi.fn()
const dismissExport = vi.fn()
const showExportInFolder = vi.fn()

beforeEach(() => {
  consoleError = vi.spyOn(console, 'error')
  useStore.setState(useStore.getInitialState(), true)
  // The bar's own logic is only which action each button calls; the actions
  // are tested in store.test.ts
  useStore.setState({ startExport, cancelExport, dismissExport, showExportInFolder })
})

afterEach(() => {
  // Restore even when the expect fails, or every later test inherits the spy
  try {
    expect(consoleError).not.toHaveBeenCalled()
  } finally {
    consoleError.mockRestore()
  }
})

function makeClip(id: string, file: string, startTime: number, endTime: number): Clip {
  return { id: id as ClipId, sourceFile: `/Users/me/${file}` as AbsolutePath, startTime, endTime }
}

const A1 = makeClip('a1', 'recording.mp4', 0, 38.4) // 38.4s
const B = makeClip('b', 'b-roll.mp4', 10, 70) // 60s
const A2 = makeClip('a2', 'recording.mp4', 100, 135.4) // 35.4s; total 133.8 → 2m 14s
const THREE: NonEmpty<Clip> = [A1, B, A2]
const OUT = '/Users/me/Movies/episode-42-final.mp4' as AbsolutePath

function renderBar(
  state: ExportState,
  clips: Clip[] = THREE,
  platform: NodeJS.Platform = 'darwin'
): HTMLElement {
  useStore.setState({ export: state })
  const { container } = render(<ExportBar clips={clips} platform={platform} />)
  return container.querySelector('.export-bar')!
}

const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('idle', () => {
  it('with no clips shows No clips yet and disables Export', () => {
    const bar = renderBar({ status: 'idle' }, [])
    expect(bar).toHaveClass('export-bar')
    expect(bar.className).toBe('export-bar')
    expect(bar).toHaveTextContent('No clips yet')
    expect(button('Export')).toBeDisabled()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('with one clip shows 1 clip, its duration and filename', () => {
    const bar = renderBar({ status: 'idle' }, [A1])
    expect(bar.querySelector('.export-info')).toHaveTextContent('1 clip · 38s · recording.mp4')
    expect(bar.querySelector('strong')).toHaveTextContent('1 clip')
    expect(button('Export')).toBeEnabled()
  })

  it('with three clips from two files shows the count, total and distinct names in first-use order', () => {
    const bar = renderBar({ status: 'idle' })
    const info = bar.querySelector('.export-info')!
    expect(info).toHaveTextContent('3 clips · 2m 14s · recording.mp4, b-roll.mp4')
    expect(info).toHaveAttribute('title', '3 clips · 2m 14s · recording.mp4, b-roll.mp4')
    expect(bar.querySelector('strong')).toHaveTextContent('3 clips')
  })

  // Records a known limitation (subtask 9, Open question 2): two sources with
  // the same filename in different folders read as one. The backlog fix for
  // telling them apart changes this test on purpose.
  it('shows a shared filename once in idle', () => {
    const jan = makeClip('jan', 'Jan/Recording.mp4', 0, 10)
    const feb = makeClip('feb', 'Feb/Recording.mp4', 0, 20)
    const bar = renderBar({ status: 'idle' }, [jan, feb])
    expect(bar.querySelector('.export-info')).toHaveTextContent('2 clips · 30s · Recording.mp4')
    expect(bar.querySelector('.export-info')?.textContent).not.toMatch(/,/)
  })

  it('reads the live clips', () => {
    renderBar({ status: 'idle' }, [B])
    expect(screen.getByText(/b-roll\.mp4/)).toBeInTheDocument()
  })
})

describe('running', () => {
  it.each([
    ['null progress', null, 'Checking source formats'],
    ['checking formats', { status: 'checking-formats' }, 'Checking source formats'],
    [
      'the first cut',
      { status: 'cutting-clips', clipIndex: 0 },
      'Cutting clip 1 of 3 (recording.mp4)'
    ],
    [
      'the second cut',
      { status: 'cutting-clips', clipIndex: 1 },
      'Cutting clip 2 of 3 (b-roll.mp4)'
    ],
    ['joining clips', { status: 'joining-clips' }, 'Joining 3 clips']
  ] as const)('with %s shows the step from the snapshot', (_name, progress, step) => {
    // The live list differs from the snapshot, which is what's shown
    const bar = renderBar({ status: 'running', clips: THREE, progress }, [B])
    expect(bar).toHaveClass('export-bar--running')
    expect(bar.querySelector('strong')).toHaveTextContent('Exporting…')
    expect(bar.querySelector('.export-step')!.textContent!.replace(/\s+/g, ' ')).toBe(
      `Exporting… ${step}`
    )
  })

  it('enables Cancel, which calls cancelExport, and disables Export', () => {
    renderBar({ status: 'running', clips: THREE, progress: null })
    expect(button('Export')).toBeDisabled()
    fireEvent.click(button('Cancel'))
    expect(cancelExport).toHaveBeenCalledTimes(1)
    expect(screen.getAllByRole('button')).toHaveLength(2)
  })
})

describe('cancelling', () => {
  it('shows only Cancelling… with Cancel and Export disabled', () => {
    const bar = renderBar({ status: 'cancelling' })
    expect(bar).toHaveClass('export-bar--running')
    expect(bar.querySelector('.export-status')).toHaveTextContent(/^Cancelling…$/)
    expect(button('Cancel')).toBeDisabled()
    expect(button('Export')).toBeDisabled()
  })
})

describe('success', () => {
  const success: ExportState = { status: 'success', clips: THREE, outputPath: OUT }

  it('shows the icon, count and total from the snapshot, and the path', () => {
    const bar = renderBar(success, [])
    expect(bar).toHaveClass('export-bar--success')
    expect(bar.querySelector('.export-icon')).toHaveTextContent('✓')
    expect(bar.querySelector('.export-step')!.textContent!.replace(/\s+/g, ' ')).toBe(
      'Export complete · 3 clips · 2m 14s'
    )
    const path = bar.querySelector('.export-path')!
    expect(path).toHaveTextContent(OUT)
    expect(path).toHaveAttribute('title', OUT)
  })

  it('reads 1 clip for one', () => {
    renderBar({ status: 'success', clips: [A1], outputPath: OUT })
    expect(screen.getByText(/1 clip ·/)).toBeInTheDocument()
  })

  it.each([
    ['darwin', 'Show in Finder'],
    ['win32', 'Show in Explorer'],
    ['linux', 'Show in Folder'],
    ['freebsd', 'Show in Folder']
  ] as const)('labels the reveal button for %s', (platform, label) => {
    renderBar(success, THREE, platform)
    expect(button(label)).toBeEnabled()
  })

  it('calls each action from its button, and has no Export button', () => {
    renderBar(success)
    fireEvent.click(button('Show in Finder'))
    expect(showExportInFolder).toHaveBeenCalledTimes(1)
    fireEvent.click(button('Dismiss'))
    expect(dismissExport).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Export' })).not.toBeInTheDocument()
  })
})

describe('error', () => {
  const TEMP = '/var/folders/xy/T/rapidsplice-k3j9' as AbsolutePath

  it('shows the reason, the detail box and the temp folder line', () => {
    const bar = renderBar({
      status: 'error',
      reason: 'ffmpeg error while cutting clip 2 of 3',
      detail: 'moov atom not found\nInvalid data found when processing input',
      tempDir: TEMP
    })
    expect(bar).toHaveClass('export-bar--error')
    expect(bar.querySelector('.export-icon')).toHaveTextContent('!')
    expect(bar.querySelector('strong')).toHaveTextContent('Export failed')
    expect(bar).toHaveTextContent('ffmpeg error while cutting clip 2 of 3')
    expect(bar.querySelector('.export-error-detail')!.textContent).toBe(
      'moov atom not found\nInvalid data found when processing input'
    )
    const temp = bar.querySelector('.export-temp')!
    expect(temp).toHaveTextContent(`Temp files kept in ${TEMP}`)
    expect(temp).toHaveAttribute('title', TEMP)
  })

  it('shows neither the detail box nor the temp line when both are null', () => {
    const bar = renderBar({
      status: 'error',
      reason: "Can't export over a source recording: a.mp4. Choose a different file name.",
      detail: null,
      tempDir: null
    })
    expect(bar).toHaveTextContent("Can't export over a source recording")
    expect(bar.querySelector('.export-error-detail')).toBeNull()
    expect(bar.querySelector('.export-temp')).toBeNull()
  })

  it('shows the detail box without a temp line', () => {
    const bar = renderBar({
      status: 'error',
      reason: "Source files use different formats and can't be joined without re-encoding.",
      detail: 'Resolution   a.mp4  1920×1080\n             b.mp4  1280×720',
      tempDir: null
    })
    expect(bar.querySelector('.export-error-detail')).not.toBeNull()
    expect(bar.querySelector('.export-temp')).toBeNull()
  })

  it('calls Dismiss and Export, with Export enabled', () => {
    renderBar({ status: 'error', reason: 'x', detail: null, tempDir: null })
    expect(screen.getAllByRole('button')).toHaveLength(2)
    fireEvent.click(button('Dismiss'))
    expect(dismissExport).toHaveBeenCalledTimes(1)
    fireEvent.click(button('Export'))
    expect(startExport).toHaveBeenCalledTimes(1)
  })
})

it('calls startExport from idle', () => {
  renderBar({ status: 'idle' })
  fireEvent.click(button('Export'))
  expect(startExport).toHaveBeenCalledTimes(1)
})
