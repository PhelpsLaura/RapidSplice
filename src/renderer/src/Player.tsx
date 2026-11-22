import { useEffect, useRef, useState } from 'react'
import { toMediaUrl } from '../../shared/media'
import type { AbsolutePath } from '../../shared/types'
import { formatTimestamp } from './time'
import { usePlaybackShortcuts } from './usePlaybackShortcuts'

interface Props {
  sourceFile: AbsolutePath | null // null with no file open
  duration: number // 0 with no file open
  shortcutsEnabled: boolean // false while a startup modal is shown
}

// The video, scrubber, play/pause button and current timestamp. App keys it on
// the open count, so every open starts with a fresh <video> and fresh state.
// The current time and playing state live here, not in the store: the time
// changes every frame, and the <video> is the source of truth for both.
function Player({ sourceFile, duration, shortcutsEnabled }: Props): React.JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [currentTime, setCurrentTime] = useState(0)
  // From the element's own events, not from what was last requested
  const [playing, setPlaying] = useState(false)
  // Removes the window listeners of a scrub in progress
  const endScrub = useRef<(() => void) | null>(null)
  const noFile = sourceFile === null

  // `timeupdate` fires only about four times a second, too coarse for a
  // millisecond display, so read the time every frame while playing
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

  usePlaybackShortcuts(shortcutsEnabled, togglePlayback)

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

  const progress = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0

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
        style={{ '--progress': `${progress}%` } as React.CSSProperties}
      />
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
      </div>
    </div>
  )
}

// play() rejects with AbortError when a pause or a new source interrupts it.
// The element's events already describe what happened, so that one is ignored.
function play(video: HTMLVideoElement): void {
  video.play().catch((e: unknown) => {
    if (!(e instanceof DOMException && e.name === 'AbortError')) console.error('play failed', e)
  })
}

export default Player
