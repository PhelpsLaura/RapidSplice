import type { Clip, ExportProgress } from '../../shared/types'
import { fileName } from './fileName'
import { useStore, type ExportState } from './store'
import { formatDuration } from './time'

interface Props {
  clips: Clip[] // the live clip list, for the idle summary
  platform: NodeJS.Platform
}

// The mockup puts two spaces between the bold heading and the text after it
const GAP = ' '

function clipCount(clips: Clip[]): string {
  return clips.length === 1 ? '1 clip' : `${clips.length} clips`
}

// The sum of the unrounded durations, as in the clip row's header
function totalDuration(clips: Clip[]): string {
  return formatDuration(clips.reduce((sum, c) => sum + (c.endTime - c.startTime), 0))
}

// The distinct source filenames, in the order the clips first use them
function sourceNames(clips: Clip[]): string {
  return [...new Set(clips.map((c) => fileName(c.sourceFile)))].join(', ')
}

function showInLabel(platform: NodeJS.Platform): string {
  if (platform === 'darwin') return 'Show in Finder'
  if (platform === 'win32') return 'Show in Explorer'
  return 'Show in Folder'
}

// The running step, from the export's snapshot rather than the live clips
function Step({
  clips,
  progress
}: {
  clips: [Clip, ...Clip[]]
  progress: ExportProgress | null
}): React.JSX.Element {
  if (progress === null) return <>Checking source formats</>
  switch (progress.phase) {
    case 'probing':
      return <>Checking source formats</>
    case 'trimming': {
      const clip = clips[progress.clipIndex] as Clip | undefined
      return (
        <>
          Cutting clip {progress.clipIndex + 1} of {clips.length}
          {clip && <span className="export-step-file"> ({fileName(clip.sourceFile)})</span>}
        </>
      )
    }
    case 'concatenating':
      return <>Joining {clips.length} clips</>
  }
}

// The bar below the clip row. It reads `export` from the store itself, so a
// progress event re-renders only the bar, not App or the player.
function ExportBar({ clips, platform }: Props): React.JSX.Element {
  const state: ExportState = useStore((s) => s.export)
  const startExport = useStore((s) => s.startExport)
  const cancelExport = useStore((s) => s.cancelExport)
  const dismissExport = useStore((s) => s.dismissExport)
  const showExportInFolder = useStore((s) => s.showExportInFolder)

  const exportButton = (enabled: boolean): React.JSX.Element => (
    <button className="btn btn-primary" disabled={!enabled} onClick={() => void startExport()}>
      Export
    </button>
  )

  switch (state.status) {
    case 'idle': {
      if (clips.length === 0) {
        return (
          <div className="export-bar">
            <div className="export-info">No clips yet</div>
            {exportButton(false)}
          </div>
        )
      }
      const summary = `${clipCount(clips)} · ${totalDuration(clips)} · ${sourceNames(clips)}`
      return (
        <div className="export-bar">
          <div className="export-info" title={summary}>
            <strong>{clipCount(clips)}</strong> · {totalDuration(clips)} · {sourceNames(clips)}
          </div>
          {exportButton(true)}
        </div>
      )
    }

    case 'running':
      return (
        <div className="export-bar export-bar--running">
          <div className="export-status">
            <div className="export-step">
              <strong>Exporting…</strong> {GAP}
              <Step clips={state.clips} progress={state.progress} />
            </div>
          </div>
          <button className="btn" onClick={cancelExport}>
            Cancel
          </button>
          {exportButton(false)}
        </div>
      )

    case 'cancelling':
      return (
        <div className="export-bar export-bar--running">
          <div className="export-status">
            <div className="export-step">
              <strong>Cancelling…</strong>
            </div>
          </div>
          <button className="btn" disabled>
            Cancel
          </button>
          {exportButton(false)}
        </div>
      )

    case 'success':
      return (
        <div className="export-bar export-bar--success">
          <span className="export-icon" aria-hidden="true">
            ✓
          </span>
          <div className="export-status">
            <div className="export-step">
              <strong>Export complete</strong> {GAP}·{GAP} {clipCount(state.clips)} ·{' '}
              {totalDuration(state.clips)}
            </div>
            <div className="export-path" title={state.outputPath}>
              {state.outputPath}
            </div>
          </div>
          <button className="btn" onClick={showExportInFolder}>
            {showInLabel(platform)}
          </button>
          {/* No Export button: a second export of the same clips is a Dismiss away */}
          <button className="btn" onClick={dismissExport}>
            Dismiss
          </button>
        </div>
      )

    case 'error':
      return (
        <div className="export-bar export-bar--error">
          <span className="export-icon" aria-hidden="true">
            !
          </span>
          <div className="export-status">
            <div>
              <strong>Export failed</strong> {GAP}
              {state.reason}
            </div>
            {state.detail !== null && <div className="export-error-detail">{state.detail}</div>}
            {state.tempDir !== null && (
              <div className="export-temp" title={state.tempDir}>
                Temp files kept in <span className="export-temp-path">{state.tempDir}</span>
              </div>
            )}
          </div>
          <button className="btn" onClick={dismissExport}>
            Dismiss
          </button>
          {exportButton(true)}
        </div>
      )
  }
}

export default ExportBar
