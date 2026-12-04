// Seconds as `HH:MM:SS.cc` (hundredths). Rounds to the hundredth before
// splitting, so 59.996 reads 00:01:00.00. Hours can exceed two digits.
// Negative, NaN and infinite input read 00:00:00.00.
export function formatTimestamp(time: number): string {
  const totalHundredths = Number.isFinite(time) && time > 0 ? Math.round(time * 100) : 0
  const hundredths = totalHundredths % 100
  const { hours, minutes, seconds } = splitSeconds(Math.floor(totalHundredths / 100))
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}.${pad(hundredths, 2)}`
}

// Seconds as `HH:MM:SS`, for the clip cards. Rounds to the nearest second
// before splitting, so 59.6 reads 00:01:00. Hours can exceed two digits.
// Negative, NaN and infinite input read 00:00:00.
export function formatClockTime(time: number): string {
  const total = Number.isFinite(time) && time > 0 ? Math.round(time) : 0
  const { hours, minutes, seconds } = splitSeconds(total)
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}`
}

// A whole, non-negative number of seconds as hours, minutes (0–59) and
// seconds (0–59)
function splitSeconds(total: number): { hours: number; minutes: number; seconds: number } {
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor(total / 60) % 60,
    seconds: total % 60
  }
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0')
}

// A clip length in whole seconds, with larger units only when needed: `1s`,
// `2m 1s`, `3h 2m 1s`. Rounds to the nearest second before splitting, so 59.6
// reads `1m 0s`. The magnitude is rounded, not the signed value, because
// Math.round rounds halves towards +∞ and would make −38.5 read `−38s` while
// 38.5 reads `39s`. Negative values get a U+2212 minus; a value that rounds to
// zero reads `0s` with no sign. NaN and infinite input read `0s`.
export function formatDuration(duration: number): string {
  if (!Number.isFinite(duration)) return '0s'
  const total = Math.round(Math.abs(duration))
  const { hours, minutes, seconds } = splitSeconds(total)
  const sign = duration < 0 && total > 0 ? '\u2212' : ''
  if (hours > 0) return `${sign}${hours}h ${minutes}m ${seconds}s`
  if (minutes > 0) return `${sign}${minutes}m ${seconds}s`
  return `${sign}${seconds}s`
}
