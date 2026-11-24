import { useEffect, useRef } from 'react'
import type { Clip, ClipId } from '../../shared/types'
import ClipCard from './ClipCard'
import { useStore, type Thumbnail } from './store'
import { formatDuration } from './time'

interface Props {
  clips: Clip[]
  onMove: (id: ClipId, direction: -1 | 1) => void
  onRemove: (id: ClipId) => void
}

const LOADING: Thumbnail = { status: 'loading' }

// `1 clip · 38s total`, `3 clips · 2m 14s total`. The total is of the
// unrounded durations, so it can differ by a second from the cards' badges.
function summary(clips: Clip[]): string {
  const total = clips.reduce((sum, c) => sum + (c.endTime - c.startTime), 0)
  const count = clips.length === 1 ? '1 clip' : `${clips.length} clips`
  return `${count} · ${formatDuration(total)} total`
}

// The row below the player: header, one card per clip in export order, and
// the placeholder card at the right end. Thumbnails come from the store here,
// not through App, so a thumbnail arriving re-renders only this row, and of
// its cards (memoised) only the one whose thumbnail changed.
function ClipSequence({ clips, onMove, onRemove }: Props): React.JSX.Element {
  const thumbnails = useStore((s) => s.thumbnails)
  const scrollRef = useRef<HTMLDivElement>(null)
  const previousLength = useRef(clips.length)

  // Only an add grows the list, so moves and deletes never scroll. `nearest`
  // on both axes scrolls the row just enough and leaves the page alone.
  useEffect(() => {
    if (clips.length > previousLength.current) {
      const cards = scrollRef.current?.querySelectorAll('.clip-card')
      cards?.[cards.length - 1]?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    previousLength.current = clips.length
  }, [clips])

  return (
    <div className="sequence-section">
      <div className="sequence-header">
        <span className="sequence-title">Clip sequence</span>
        <span className="sequence-count">{summary(clips)}</span>
      </div>
      <div className="sequence-scroll" ref={scrollRef}>
        {clips.map((clip, i) => (
          <ClipCard
            key={clip.id}
            clip={clip}
            // The store adds an entry with every clip, so this is never
            // missing; the Record type just can't say so
            thumbnail={thumbnails[clip.id] ?? LOADING}
            isFirst={i === 0}
            isLast={i === clips.length - 1}
            onMove={onMove}
            onRemove={onRemove}
          />
        ))}
        <div className="clip-card-add">
          <div className="clip-card-add-icon">+</div>
          Mark in/out above and press Add Clip
        </div>
      </div>
    </div>
  )
}

export default ClipSequence
