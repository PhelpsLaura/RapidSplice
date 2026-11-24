import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { loadDuration } from '../../src/renderer/src/video'

const URL = 'media://local/%2Fclip.mp4'

let probe: HTMLVideoElement

beforeEach(() => {
  const createElement = document.createElement.bind(document)
  vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    const element = createElement(tag)
    if (element instanceof HTMLVideoElement) probe = element
    return element
  })
  // jsdom doesn't implement media loading and reports it as an error
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

// Starts a probe, then reports metadata with the given duration
function loadedWith(duration: number): Promise<number | null> {
  const result = loadDuration(URL)
  Object.defineProperty(probe, 'duration', { value: duration })
  probe.dispatchEvent(new Event('loadedmetadata'))
  return result
}

describe('loadDuration', () => {
  it('probes the URL for metadata only', () => {
    void loadDuration(URL)
    expect(probe.preload).toBe('metadata')
    expect(probe.getAttribute('src')).toBe(URL)
  })

  it('resolves with a finite positive duration', async () => {
    expect(await loadedWith(3723.45)).toBe(3723.45)
  })

  it('resolves null on error', async () => {
    const result = loadDuration(URL)
    probe.dispatchEvent(new Event('error'))
    expect(await result).toBeNull()
  })

  it('resolves null for a duration it cannot use', async () => {
    expect(await loadedWith(Infinity)).toBeNull()
    expect(await loadedWith(NaN)).toBeNull()
    expect(await loadedWith(0)).toBeNull()
  })

  it('drops the probe source afterwards', async () => {
    await loadedWith(10)
    expect(probe.hasAttribute('src')).toBe(false)
    expect(HTMLMediaElement.prototype.load).toHaveBeenCalled()
  })
})
