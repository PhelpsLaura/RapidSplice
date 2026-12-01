import { describe, it, expect } from 'vitest'
import { installInstructions } from '../../src/renderer/src/ffmpegInstall'

describe('installInstructions', () => {
  it('uses Homebrew on macOS, with a note', () => {
    expect(installInstructions('darwin')).toEqual({
      label: 'macOS',
      command: 'brew install ffmpeg',
      note: 'Requires Homebrew (brew.sh).'
    })
  })

  it('uses winget on Windows', () => {
    expect(installInstructions('win32')).toEqual({
      label: 'Windows',
      command: 'winget install --id Gyan.FFmpeg -e',
      note: null
    })
  })

  it('uses apt on Linux, with a note for Fedora and Arch', () => {
    expect(installInstructions('linux')).toEqual({
      label: 'Debian or Ubuntu',
      command: 'sudo apt install ffmpeg',
      note: 'On Fedora: sudo dnf install ffmpeg-free. On Arch: sudo pacman -S ffmpeg.'
    })
  })

  it('returns null for a platform with no instructions', () => {
    expect(installInstructions('freebsd')).toBeNull()
  })
})
