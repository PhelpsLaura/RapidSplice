export interface InstallInstructions {
  label: string // "Install on <label>"
  command: string
  note: string | null
}

// How to install ffmpeg on each platform, or null where there are no
// instructions. ffmpeg ships ffprobe in the same package on all three.
export function installInstructions(platform: NodeJS.Platform): InstallInstructions | null {
  switch (platform) {
    case 'darwin':
      return {
        label: 'macOS',
        command: 'brew install ffmpeg',
        note: 'Requires Homebrew (brew.sh).'
      }
    case 'win32':
      // An exact package id: a plain `winget install ffmpeg` is a search, and
      // stops with "multiple packages found" when it matches more than one
      return { label: 'Windows', command: 'winget install --id Gyan.FFmpeg -e', note: null }
    case 'linux':
      // apt covers the most common distros; the note covers the next two
      return {
        label: 'Debian or Ubuntu',
        command: 'sudo apt install ffmpeg',
        note: 'On Fedora: sudo dnf install ffmpeg-free. On Arch: sudo pacman -S ffmpeg.'
      }
    default:
      return null
  }
}
