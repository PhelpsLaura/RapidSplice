import { useEffect } from 'react'
import ClipSequence from './ClipSequence'
import ExportBar from './ExportBar'
import FfmpegMissingModal from './FfmpegMissingModal'
import OpenVideoModal from './OpenVideoModal'
import Player from './Player'
import Toolbar from './Toolbar'
import { fileName } from './fileName'
import { useStore } from './store'
import { useOpenFile } from './useOpenFile'

function App(): React.JSX.Element {
  const ffmpeg = useStore((s) => s.ffmpeg)
  const player = useStore((s) => s.player)
  const clips = useStore((s) => s.clips)
  // Actions never change, so these never cause a re-render. Each is selected
  // on its own: a selector returning a new object would loop re-rendering.
  const setInPoint = useStore((s) => s.setInPoint)
  const setOutPoint = useStore((s) => s.setOutPoint)
  const swapMarks = useStore((s) => s.swapMarks)
  const addClip = useStore((s) => s.addClip)
  const moveClip = useStore((s) => s.moveClip)
  const removeClip = useStore((s) => s.removeClip)
  const { open, error, loadCount } = useOpenFile()

  // Once on mount. getState() keeps the dependency array honestly empty.
  useEffect(() => {
    void useStore.getState().runFfmpegCheck()
  }, [])

  // Modals wait for the first check (ffmpeg is null until then). The ffmpeg
  // modal takes precedence over the open modal.
  const ffmpegMissing = ffmpeg !== null && (!ffmpeg.ffmpeg.found || !ffmpeg.ffprobe)
  const ffmpegReady = ffmpeg !== null && !ffmpegMissing
  const showOpenModal = ffmpegReady && player === null
  const shortcutsEnabled = ffmpegReady && player !== null

  return (
    <div className="app">
      {/* Inert behind a modal, so keyboard focus stays in the modal. This
          keeps the toolbar's Open from loading a file behind the ffmpeg modal,
          where the player's own controls would answer the keyboard even with
          shortcuts off. */}
      <div className="app-content" inert={ffmpegMissing || showOpenModal}>
        <Toolbar
          fileName={player === null ? null : fileName(player.sourceFile)}
          error={error}
          onOpen={() => void open()}
        />
        <Player
          key={loadCount}
          sourceFile={player?.sourceFile ?? null}
          duration={player?.duration ?? 0}
          shortcutsEnabled={shortcutsEnabled}
          marks={player === null ? null : { inPoint: player.inPoint, outPoint: player.outPoint }}
          onSetIn={setInPoint}
          onSetOut={setOutPoint}
          onSwap={swapMarks}
          onAddClip={addClip}
        />
        <ClipSequence clips={clips} onMove={moveClip} onRemove={removeClip} />
        <ExportBar clips={clips} platform={window.api.platform} />
      </div>
      {ffmpegMissing && (
        <FfmpegMissingModal
          result={ffmpeg}
          platform={window.api.platform}
          onCheckAgain={() => useStore.getState().runFfmpegCheck()}
        />
      )}
      {showOpenModal && <OpenVideoModal onOpen={() => void open()} error={error} />}
    </div>
  )
}

export default App
