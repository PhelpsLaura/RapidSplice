import { useEffect } from 'react'
import ClipSequence from './ClipSequence'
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
  const thumbnails = useStore((s) => s.thumbnails)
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

  // No modal while the first check runs (ffmpeg is null). The ffmpeg modal
  // takes precedence over the open modal.
  const ffmpegMissing = ffmpeg !== null && (!ffmpeg.ffmpeg.found || !ffmpeg.ffprobe)
  const ffmpegReady = ffmpeg !== null && !ffmpegMissing
  const showOpenModal = ffmpegReady && player === null
  // The editor is usable and no startup modal is open
  const shortcutsEnabled = ffmpegReady && player !== null

  return (
    <div className="app">
      {/* Inert behind a modal, so Tab can't reach the toolbar, the player or
          the clip row. Otherwise the toolbar's Open could load a file behind
          the ffmpeg modal, and the player's own controls would then answer
          the keyboard even with shortcuts off. */}
      <div className="app-content" inert={ffmpegMissing || showOpenModal}>
        <Toolbar
          fileName={player ? fileName(player.sourceFile) : null}
          error={error}
          onOpen={() => void open()}
        />
        <Player
          key={loadCount}
          sourceFile={player?.sourceFile ?? null}
          duration={player?.duration ?? 0}
          shortcutsEnabled={shortcutsEnabled}
          marks={player ? { inPoint: player.inPoint, outPoint: player.outPoint } : null}
          onSetIn={setInPoint}
          onSetOut={setOutPoint}
          onSwap={swapMarks}
          onAddClip={addClip}
        />
        <ClipSequence
          clips={clips}
          thumbnails={thumbnails}
          onMove={moveClip}
          onRemove={removeClip}
        />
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
