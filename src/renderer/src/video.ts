// Whether Chromium can play `url`, and how long it is. Resolves with the
// duration, or null when the file can't be played or has no usable duration
// (live streams, some WebM files), since the scrubber and Out point need one.
// Never rejects. Probing in a detached element keeps a failed open from
// disturbing the player's own <video>.
export function loadDuration(url: string): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video')

    function finish(duration: number | null): void {
      video.removeEventListener('loadedmetadata', onLoaded)
      video.removeEventListener('error', onError)
      // Drops the probe's request
      video.removeAttribute('src')
      video.load()
      resolve(duration)
    }
    function onLoaded(): void {
      const { duration } = video
      finish(Number.isFinite(duration) && duration > 0 ? duration : null)
    }
    function onError(): void {
      finish(null)
    }

    video.addEventListener('loadedmetadata', onLoaded)
    video.addEventListener('error', onError)
    video.preload = 'metadata'
    video.src = url
  })
}
