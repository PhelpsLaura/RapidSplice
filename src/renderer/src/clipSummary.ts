import { clipDuration } from '../../shared/clips'
import type { Clip } from '../../shared/types'

// `1 clip`, `3 clips`
export function clipCountLabel(clips: Clip[]): string {
  return clips.length === 1 ? '1 clip' : `${clips.length} clips`
}

// The sum of the unrounded durations, in seconds
export function totalDuration(clips: Clip[]): number {
  return clips.reduce((sum, clip) => sum + clipDuration(clip), 0)
}
