import { useEffect } from 'react'
import FfmpegMissingModal from './FfmpegMissingModal'
import { useStore } from './store'

function App(): React.JSX.Element {
  const ffmpeg = useStore((s) => s.ffmpeg)

  // Once on mount. getState() keeps the dependency array honestly empty.
  useEffect(() => {
    void useStore.getState().runFfmpegCheck()
  }, [])

  // No modal while the first check runs (ffmpeg is null)
  const ffmpegMissing = ffmpeg !== null && (!ffmpeg.ffmpeg.found || !ffmpeg.ffprobe)

  return (
    <>
      <h1>SuperFastEditor</h1>
      {ffmpegMissing && (
        <FfmpegMissingModal
          result={ffmpeg}
          platform={window.api.platform}
          onCheckAgain={() => useStore.getState().runFfmpegCheck()}
        />
      )}
    </>
  )
}

export default App
