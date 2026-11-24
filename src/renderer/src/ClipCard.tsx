import type { Clip } from '../../shared/types'
import { fileName } from './fileName'
import type { Thumbnail } from './store'
import { formatClockTime, formatDuration } from './time'

interface Props {
  clip: Clip
  thumbnail: Thumbnail
  isFirst: boolean
  isLast: boolean
  onMoveLeft: () => void
  onMoveRight: () => void
  onRemove: () => void
}

// One clip in the sequence: its thumbnail, filename, times, duration and the
// move and delete buttons. `←` is disabled on the first card and `→` on the
// last, rather than hidden, so every card keeps the same shape.
function ClipCard({
  clip,
  thumbnail,
  isFirst,
  isLast,
  onMoveLeft,
  onMoveRight,
  onRemove
}: Props): React.JSX.Element {
  const name = fileName(clip.sourceFile)
  return (
    <div className="clip-card">
      <ClipThumb thumbnail={thumbnail} startTime={clip.startTime} />
      <div className="clip-filename" title={name}>
        {name}
      </div>
      <div className="clip-times">
        {formatClockTime(clip.startTime)} <span>→</span> {formatClockTime(clip.endTime)}
      </div>
      <div className="clip-duration">{formatDuration(clip.endTime - clip.startTime)}</div>
      <div className="clip-actions">
        <button
          className="clip-btn"
          aria-label="Move clip left"
          disabled={isFirst}
          onClick={onMoveLeft}
        >
          <span aria-hidden="true">←</span>
        </button>
        <button
          className="clip-btn"
          aria-label="Move clip right"
          disabled={isLast}
          onClick={onMoveRight}
        >
          <span aria-hidden="true">→</span>
        </button>
        <button className="clip-btn-delete" aria-label="Delete clip" onClick={onRemove}>
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </div>
  )
}

function ClipThumb({
  thumbnail,
  startTime
}: {
  thumbnail: Thumbnail
  startTime: number
}): React.JSX.Element {
  switch (thumbnail.status) {
    case 'loading':
      return <div className="clip-thumb clip-thumb--loading">loading…</div>
    case 'failed':
      return <div className="clip-thumb">no thumb</div>
    case 'ready':
      return (
        <div className="clip-thumb clip-thumb--loaded">
          <img src={thumbnail.url} alt={`Frame at ${formatClockTime(startTime)}`} />
        </div>
      )
  }
}

export default ClipCard
