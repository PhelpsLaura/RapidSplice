import { useRef, useState } from 'react'
import { toMediaUrl } from '../../shared/media'
import type { AbsolutePath } from '../../shared/types'
import { fileName } from './fileName'
import { useStore } from './store'
import { loadDuration } from './video'

interface OpenFile {
  // Shows the open dialog and loads the chosen file if it plays. Never rejects.
  open: () => Promise<void>
  // The unplayable-file message, until the next successful open
  error: string | null
  // Counts successful opens; keys the player so each one starts fresh
  loadCount: number
}

export function useOpenFile(): OpenFile {
  const [error, setError] = useState<string | null>(null)
  const [loadCount, setLoadCount] = useState(0)
  // Opens can overlap (Open clicked again while a file is being probed). Each
  // chosen file gets a number, and a probe only counts if no file was chosen
  // after it, so the last file chosen wins. Numbered after the dialog returns,
  // so a later cancelled dialog doesn't discard an earlier file.
  const lastChosen = useRef(0)

  async function open(): Promise<void> {
    let path: AbsolutePath | null
    try {
      path = await window.api.openFile()
    } catch (e) {
      // The handler never throws, but IPC itself can fail
      console.error('open dialog failed', e)
      return
    }
    if (path === null) return // cancelled: nothing changes

    const chosen = ++lastChosen.current
    const duration = await loadDuration(toMediaUrl(path))
    if (chosen !== lastChosen.current) return

    if (duration === null) {
      setError(`Can't play ${fileName(path)}. Choose a different file.`)
    } else {
      useStore.getState().loadFile(path, duration)
      setError(null)
      setLoadCount((n) => n + 1)
    }
  }

  return { open, error, loadCount }
}
