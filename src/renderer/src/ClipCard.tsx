import { memo } from 'react'
import { assertNever } from '../../shared/assertNever'
import { clipDuration } from '../../shared/clips'
import type { Clip, ClipId } from '../../shared/types'
import { fileName } from './fileName'
import type { Direction, Thumbnail } from './store'
import { formatClockTime, formatDuration } from './time'

interface Props {
  clip: Clip
  thumbnail: Thumbnail
  isFirst: boolean
  isLast: boolean
  // Called with the card's own clip id. Pass functions that don't change
  // between renders (the store's actions): the card is memoized, so with
  // stable props it re-renders only when its clip, thumbnail or position does.
  onMove: (id: ClipId, direction: Direction) => void
  onRemove: (id: ClipId) => void
}

// `←` is disabled on the first card and `→` on the last, rather than hidden,
// so every card keeps the same shape.
const ClipCard = memo(function ClipCard({
  clip,
  thumbnail,
  isFirst,
  isLast,
  onMove,
  onRemove
}: Props): React.JSX.Element {
  const name = fileName(clip.sourceFile)
  return (
    <div className="clip-card">
      <ClipThumb thumbnail={thumbnail} startTime={clip.startTime} />
      <div className="clip-filename" title={name}>
        {name}
      </div>
      <div className="clip-duration">{formatDuration(clipDuration(clip))}</div>
      <div className="clip-actions">
        <button
          className="clip-btn"
          aria-label="Move Clip Left"
          disabled={isFirst}
          onClick={() => onMove(clip.id, -1)}
        >
          <span aria-hidden="true">←</span>
        </button>
        <button
          className="clip-btn"
          aria-label="Move Clip Right"
          disabled={isLast}
          onClick={() => onMove(clip.id, 1)}
        >
          <span aria-hidden="true">→</span>
        </button>
        <button
          className="clip-btn-remove"
          aria-label="Remove Clip"
          onClick={() => onRemove(clip.id)}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
    </div>
  )
})

function ClipThumb({
  thumbnail,
  startTime
}: {
  thumbnail: Thumbnail
  startTime: number
}): React.JSX.Element {
  switch (thumbnail.status) {
    case 'loading':
      return <div className="clip-thumb clip-thumb--loading">Loading…</div>
    case 'failed':
      return <div className="clip-thumb">No thumbnail available</div>
    case 'ready':
      return (
        <div className="clip-thumb clip-thumb--loaded">
          <img src={thumbnail.url} alt={`Frame at ${formatClockTime(startTime)}`} />
        </div>
      )
    default:
      return assertNever(thumbnail)
  }
}

export default ClipCard
