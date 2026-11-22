import { useEffect, useRef, useState } from 'react'
import type { FfmpegCheckResult } from '../../shared/types'
import { installInstructions } from './ffmpegInstall'

interface Props {
  result: FfmpegCheckResult
  platform: NodeJS.Platform
  onCheckAgain: () => Promise<void>
}

// Blocks the app until ffmpeg and ffprobe are both found. It can't be
// dismissed: no close button, and Escape and backdrop clicks do nothing.
// A plain element rather than <dialog>, which Escape would close.
function FfmpegMissingModal({ result, platform, onCheckAgain }: Props): React.JSX.Element {
  const [checking, setChecking] = useState(false)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const install = installInstructions(platform)
  // Name ffmpeg unless it was found, so the title never contradicts its row
  const title = result.ffmpeg.found ? 'ffprobe not found' : 'ffmpeg not found'

  // Focus Check again on open, and again after a re-check that still fails:
  // Chromium drops focus to <body> when the focused button is disabled
  useEffect(() => {
    if (!checking) buttonRef.current?.focus()
  }, [checking])

  async function checkAgain(): Promise<void> {
    setChecking(true)
    try {
      await onCheckAgain()
    } catch {
      // The store keeps the last result; this only stops an unhandled rejection
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ffmpeg-missing-title">
        <div className="modal-icon error" aria-hidden="true">
          !
        </div>
        <h2 id="ffmpeg-missing-title">{title}</h2>
        <p>
          SuperFastEditor uses ffmpeg to cut and join video. Both <code>ffmpeg</code> and{' '}
          <code>ffprobe</code> must be installed and on your PATH.
        </p>
        <div className="status-check-list">
          <StatusCheckRow name="ffmpeg" found={result.ffmpeg.found} />
          <StatusCheckRow name="ffprobe" found={result.ffprobe} />
        </div>
        {install ? (
          <div className="install-box">
            <span className="install-label">Install on {install.label}</span>
            <span className="install-cmd">{install.command}</span>
            <span className="install-note">
              {install.note ? `${install.note} ` : ''}Other options: ffmpeg.org/download
            </span>
          </div>
        ) : (
          <p>Download ffmpeg for your system from ffmpeg.org/download.</p>
        )}
        <p>
          If “Check again” still fails after installing, quit the app and start it again from a new
          terminal. A running app keeps the PATH it was launched with.
        </p>
        <div className="modal-actions">
          <button
            ref={buttonRef}
            className="btn btn-primary"
            disabled={checking}
            onClick={() => void checkAgain()}
          >
            {checking ? 'Checking' : 'Check again'}
          </button>
        </div>
      </div>
    </div>
  )
}

// One required binary and whether the check found it
function StatusCheckRow({ name, found }: { name: string; found: boolean }): React.JSX.Element {
  return (
    <div className="status-check-row" data-testid={`status-check-${name}`}>
      {/* The status words say it; the mark would be read as "multiplication x" */}
      <span className={found ? 'status-check-found' : 'status-check-missing'} aria-hidden="true">
        {found ? '✓' : '✕'}
      </span>
      <code>{name}</code>
      {found ? '\u00a0found' : '\u00a0not found'}
    </div>
  )
}

export default FfmpegMissingModal
