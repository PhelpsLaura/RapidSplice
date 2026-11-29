import type { Clip } from './types'

// The shortest clip that can be added, in seconds (10 ms). The mark buttons
// show hundredths, so below this both could show the same time while a
// near-empty clip is still valid.
export const MIN_CLIP_SECONDS = 0.01

// Absorbs floating-point error, so e.g. In 0.1 and Out 0.11 (whose difference
// is 0.009999999…) count as exactly 10 ms apart
export const EPSILON = 1e-9

// Whether Out is at least MIN_CLIP_SECONDS after In. In >= Out, or Out less
// than MIN_CLIP_SECONDS after In, is still a legitimate state to be in; it just
// can't be added.
export function isValidRange(inPoint: number, outPoint: number): boolean {
  return outPoint - inPoint >= MIN_CLIP_SECONDS - EPSILON
}

// A clip's length in seconds
export function clipDuration(clip: Clip): number {
  return clip.endTime - clip.startTime
}
