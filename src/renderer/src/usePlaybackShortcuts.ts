import { useEffect, useEffectEvent } from 'react'

interface ShortcutActions {
  togglePlay: () => void
  markIn: () => void
  markOut: () => void
}

// The window-level keyboard shortcuts: `Space` toggles playback, `I` sets In
// and `O` sets Out. These are the MVP's only shortcuts. While `enabled` is
// false (a startup modal is open) there is no listener at all, so every key
// keeps its default behavior there, such as `Space` pressing the focused
// button.
export function usePlaybackShortcuts(enabled: boolean, actions: ShortcutActions): void {
  // Always the latest callbacks, without re-attaching the listener each render
  const togglePlay = useEffectEvent(actions.togglePlay)
  const markIn = useEffectEvent(actions.markIn)
  const markOut = useEffectEvent(actions.markOut)

  useEffect(() => {
    if (!enabled) return

    function onKeyDown(event: KeyboardEvent): void {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return
      // `event.key`, not `event.code`: the letter printed on the key works on
      // any Latin layout. Lowercased so Shift and Caps Lock don't matter.
      const key = event.key === ' ' ? 'space' : event.key.toLowerCase()
      if (key !== 'space' && key !== 'i' && key !== 'o') return
      // Chromium presses a focused button on keyup only if this keydown wasn't
      // prevented, and a prevented Space doesn't scroll. Prevented on repeats
      // too, so a held key never presses a button or scrolls, and acts once.
      event.preventDefault()
      if (event.repeat) return
      if (key === 'space') togglePlay()
      else if (key === 'i') markIn()
      else markOut()
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [enabled])
}
