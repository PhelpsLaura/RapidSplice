import { assertNever } from '../../shared/assertNever'
import type { Clip, ExportProgress, NonEmpty } from '../../shared/types'
import { clipCountLabel, totalDuration } from './clipSummary'
import { fileName } from './fileName'
import { useStore, type ExportState } from './store'
import { formatDuration } from './time'

interface Props {
  clips: Clip[] // the live clip list, for the idle summary
  platform: NodeJS.Platform
}

// Widens the gap between the bold heading and the text after it
const GAP = '\u00a0'

// The distinct source filenames, in the order the clips first use them
function sourceNames(clips: Clip[]): string {
  return [...new Set(clips.map((c) => fileName(c.sourceFile)))].join(', ')
}

function showInLabel(platform: NodeJS.Platform): string {
  switch (platform) {
    case 'darwin':
      return 'Show in Finder'
    case 'win32':
      return 'Show in Explorer'
    default:
      return 'Show in Folder'
  }
}

// The running step, from the export's snapshot rather than the live clips
function Step({
  clips,
  progress
}: {
  clips: NonEmpty<Clip>
  progress: ExportProgress | null
}): React.JSX.Element {
  if (progress === null) return <>Checking source formats…</>
  switch (progress.status) {
    case 'checking-formats':
      return <>Checking source formats…</>
    case 'cutting-clips': {
      const clip = clips[progress.clipIndex]
      return (
        <>
          Cutting clip {progress.clipIndex + 1} of {clips.length}
          {clip !== undefined && (
            <span className="export-step-file"> ({fileName(clip.sourceFile)})</span>
          )}
          …
        </>
      )
    }
    case 'joining-clips':
      return <>Joining {clips.length} clips…</>
    default:
      return assertNever(progress)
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
      const count = clipCountLabel(clips)
      const total = formatDuration(totalDuration(clips))
      const summary = `${count} · ${total} · ${sourceNames(clips)}`
      return (
        <div className="export-bar">
          <div className="export-info" title={summary}>
            <strong>{count}</strong> · {total} · {sourceNames(clips)}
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
              <strong>Export complete</strong> {GAP}·{GAP} {clipCountLabel(state.clips)} ·{' '}
              {formatDuration(totalDuration(state.clips))}
            </div>
            <div className="export-path" title={state.outputPath}>
              {state.outputPath}
            </div>
          </div>
          <button className="btn" onClick={showExportInFolder}>
            {showInLabel(platform)}
          </button>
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

    default:
      return assertNever(state)
  }
}

export default ExportBar
