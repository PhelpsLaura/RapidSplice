import { describe, it, expect } from 'vitest'
import type { AbsolutePath } from '../../src/shared/types'
import { fileName } from '../../src/renderer/src/fileName'

describe('fileName', () => {
  it('reads a macOS path', () => {
    expect(fileName('/Users/me/Movies/recording.mkv' as AbsolutePath)).toBe('recording.mkv')
  })

  it('reads a Windows path', () => {
    expect(fileName('C:\\Users\\me\\Videos\\recording.mp4' as AbsolutePath)).toBe('recording.mp4')
  })

  it('keeps spaces in the name', () => {
    expect(fileName('/Users/me/My Movies/stream 2026-11-23.mp4' as AbsolutePath)).toBe(
      'stream 2026-11-23.mp4'
    )
  })
})
