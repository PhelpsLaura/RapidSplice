import { useEffect, useRef } from 'react'

interface Props {
  onOpen: () => void
  error: string | null // the unplayable-file message
}

// Shown until the first file is opened. Like the ffmpeg modal it can't be
// dismissed: no close button, and Escape and backdrop clicks do nothing.
function OpenVideoModal({ onOpen, error }: Props): React.JSX.Element {
  const buttonRef = useRef<HTMLButtonElement>(null)

  // Focused on open, so Space or Enter opens the dialog straight away
  useEffect(() => {
    buttonRef.current?.focus()
  }, [])

  return (
    <div className="modal-backdrop">
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="open-video-title">
        <h2 id="open-video-title" className="modal-title-lg">
          Open a video to start
        </h2>
        {error !== null && <p className="modal-error">{error}</p>}
        <div className="modal-actions">
          {/* Not disabled while the native dialog is up: on macOS the sheet blocks the window */}
          <button ref={buttonRef} className="btn btn-primary" onClick={onOpen}>
            Open
          </button>
        </div>
      </div>
    </div>
  )
}

export default OpenVideoModal
