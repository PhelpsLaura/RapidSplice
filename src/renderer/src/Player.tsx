import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { toMediaUrl } from '../../shared/media'
import type { AbsolutePath } from '../../shared/types'
import MarkControls from './MarkControls'
import { isValidRange } from './marks'
import { formatTimestamp } from './time'
import { usePlaybackShortcuts } from './usePlaybackShortcuts'

interface Props {
  sourceFile: AbsolutePath | null // null with no file open
  duration: number // 0 with no file open
  shortcutsEnabled: boolean // false while a startup modal is shown
  marks: { inPoint: number; outPoint: number } | null // null with no file open
  onSetIn: (time: number) => void
  onSetOut: (time: number) => void
  onSwap: () => void
  onAddClip: () => void
}

// The video, scrubber with the In/Out region box, play/pause button, current
// timestamp and mark controls. App keys it on the open count, so every open
// starts with a fresh <video> and fresh state.
// The current time and playing state live here, not in the store: the time
// changes every frame, and the <video> is the source of truth for both.
function Player({
  sourceFile,
  duration,
  shortcutsEnabled,
  marks,
  onSetIn,
  onSetOut,
  onSwap,
  onAddClip
}: Props): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [currentTime, setCurrentTime] = useState(0)
  // From the element's own events, not from what was last requested
  const [playing, setPlaying] = useState(false)
  // Removes the window listeners of a scrub in progress
  const endScrub = useRef<(() => void) | null>(null)
  const noFile = sourceFile === null

  // `timeupdate` fires only about four times a second, too coarse for a
  // hundredths display, so read the time every frame while playing
  useEffect(() => {
    if (!playing) return
    let frame = requestAnimationFrame(function tick() {
      if (videoRef.current) setCurrentTime(videoRef.current.currentTime)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing])

  // A file opened mid-drag remounts the player; its release mustn't resume
  useEffect(() => () => endScrub.current?.(), [])

  function togglePlayback(): void {
    const video = videoRef.current
    if (!video) return
    if (video.paused) play(video)
    else video.pause()
  }

  // Read from the element, not the `currentTime` state, which can be up to a
  // frame behind. Not rounded: only the display rounds, to the hundredth.
  // Neither changes playback.
  // Stable between frames, so the memoised MarkControls doesn't re-render
  const markIn = useCallback((): void => {
    if (videoRef.current && !noFile) onSetIn(videoRef.current.currentTime)
  }, [noFile, onSetIn])

  const markOut = useCallback((): void => {
    if (videoRef.current && !noFile) onSetOut(videoRef.current.currentTime)
  }, [noFile, onSetOut])

  usePlaybackShortcuts(shortcutsEnabled, { togglePlay: togglePlayback, markIn, markOut })

  function syncTime(event: React.SyntheticEvent<HTMLVideoElement>): void {
    setCurrentTime(event.currentTarget.currentTime)
  }

  function seek(event: React.ChangeEvent<HTMLInputElement>): void {
    const time = Number(event.target.value)
    if (videoRef.current) videoRef.current.currentTime = time
    // At once, so the playhead follows the pointer before the seek completes
    setCurrentTime(time)
  }

  // Pauses while the scrubber is pressed and resumes on release, wherever the
  // pointer is released. A click without a drag does the same.
  function startScrub(event: React.PointerEvent<HTMLInputElement>): void {
    const video = videoRef.current
    if (event.button !== 0 || !video) return
    endScrub.current?.()

    const resumeAfterScrub = !video.paused
    if (resumeAfterScrub) video.pause()

    function detach(): void {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      endScrub.current = null
    }
    function release(): void {
      detach()
      // play() on an ended video restarts it, so a drag to the end stays there
      if (resumeAfterScrub && video && video.currentTime < video.duration) play(video)
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    endScrub.current = detach
  }

  // Every scrubber layer is placed by a percentage of the duration
  const percent = (time: number): string =>
    `${duration > 0 ? Math.min(100, Math.max(0, (time / duration) * 100)) : 0}%`
  const layerPositions = {
    '--progress': percent(currentTime),
    ...(marks && {
      '--region-start': percent(Math.min(marks.inPoint, marks.outPoint)),
      '--region-end': percent(Math.max(marks.inPoint, marks.outPoint)),
      '--in-pos': percent(marks.inPoint),
      '--out-pos': percent(marks.outPoint)
    })
  } as React.CSSProperties

  return (
    <div className="player-section">
      <video
        ref={videoRef}
        className="player-video"
        src={noFile ? undefined : toMediaUrl(sourceFile)}
        onPlay={() => setPlaying(true)}
        onPause={(event) => {
          setPlaying(false)
          syncTime(event)
        }}
        onEnded={() => setPlaying(false)}
        onSeeked={syncTime}
        onTimeUpdate={syncTime}
        onLoadedMetadata={syncTime}
      />
      {/* The track, fill and region box are drawn under the range input,
          whose own track is transparent, so the playhead (its thumb) sits on
          top of the region. See .scrubber-layers in main.css. */}
      <div className="scrubber-wrap">
        <div className="scrubber-layers" style={layerPositions}>
          <div className="scrubber-track" />
          <div className="scrubber-fill" />
          {marks && <RegionBox marks={marks} />}
        </div>
        <input
          type="range"
          className="scrubber"
          aria-label="Seek"
          min={0}
          max={duration}
          step="any"
          value={currentTime}
          disabled={noFile}
          onChange={seek}
          onPointerDown={startScrub}
        />
      </div>
      <div className="playback-controls">
        <button
          className="btn btn-ghost btn-play"
          aria-label={playing ? 'Pause' : 'Play'}
          disabled={noFile}
          onClick={togglePlayback}
        >
          {playing ? '❚❚' : '▶'}
        </button>
        <div className="timestamp">{formatTimestamp(currentTime)}</div>
        <div className="spacer" />
        <MarkControls
          marks={marks}
          onMarkIn={markIn}
          onMarkOut={markOut}
          onSwap={onSwap}
          onAddClip={onAddClip}
        />
      </div>
    </div>
  )
}

interface RegionBoxProps {
  marks: { inPoint: number; outPoint: number }
}

// The box spans --region-start to --region-end, min(In, Out) to max(In, Out).
// Each label sits at its own point and is never swapped, so when In > Out the
// In label is on the right. Memoised, like MarkControls: Player re-renders
// every frame during playback, but the marks don't change.
const RegionBox = memo(function RegionBox({
  marks: { inPoint, outPoint }
}: RegionBoxProps): React.JSX.Element {
  const invalidClass = isValidRange(inPoint, outPoint) ? '' : ' invalid'
  return (
    <>
      <div className={`scrubber-region${invalidClass}`} />
      <span className={`scrubber-region-label scrubber-region-label-in${invalidClass}`}>In</span>
      <span className={`scrubber-region-label scrubber-region-label-out${invalidClass}`}>Out</span>
    </>
  )
})

// play() rejects with AbortError when a pause or a new source interrupts it.
// The element's events already describe what happened, so that one is ignored.
function play(video: HTMLVideoElement): void {
  video.play().catch((e: unknown) => {
    if (!(e instanceof DOMException && e.name === 'AbortError')) console.error('play failed', e)
  })
}

export default Player
