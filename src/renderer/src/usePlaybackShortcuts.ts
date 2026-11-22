import { useEffect, useEffectEvent } from 'react'

// The window-level keyboard shortcuts: `Space` toggles playback. While
// `enabled` is false (a startup modal is open) there is no listener at all, so
// `Space` keeps its default behavior there, such as pressing the focused
// button. Subtask 5 adds `I` and `O` here under the same rules.
export function usePlaybackShortcuts(enabled: boolean, onTogglePlay: () => void): void {
  // Always the latest callback, without re-attaching the listener each render
  const togglePlay = useEffectEvent(onTogglePlay)

  useEffect(() => {
    if (!enabled) return

    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== ' ' || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.isComposing) return
      // Chromium presses a focused button on keyup only if this keydown wasn't
      // prevented, and a prevented Space doesn't scroll. Prevented on repeats
      // too, so a held Space never presses a button or scrolls.
      event.preventDefault()
      if (!event.repeat) togglePlay()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
