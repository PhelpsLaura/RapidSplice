// Seconds as `HH:MM:SS.cc` (hundredths). Display only: the stored times
// aren't rounded. Rounds to the hundredth before splitting, so 59.996 reads
// 00:01:00.00. Hours aren't capped at two digits. Negative, NaN and infinite
// input read 00:00:00.00.
export function formatTimestamp(seconds: number): string {
  const totalCs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 100) : 0
  const cs = totalCs % 100
  const totalSeconds = Math.floor(totalCs / 100)
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(cs, 2)}`
}

// Seconds as `HH:MM:SS`, for the clip cards. Rounds to the nearest second
// before splitting, so 59.6 reads 00:01:00. Hours aren't capped at two digits.
// Negative, NaN and infinite input read 00:00:00.
export function formatClockTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}`
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

// A clip length in whole seconds, with larger units only when needed: `1s`,
// `2m 1s`, `3h 2m 1s`. Rounds to the nearest second before splitting, so 59.6
// reads `1m 0s`. The magnitude is rounded, not the signed value, because
// Math.round rounds halves towards +∞ and would make −38.5 read `−38s` while
// 38.5 reads `39s`. Negative values get a U+2212 minus; a value that rounds to
// zero reads `0s` with no sign. NaN and infinite input read `0s`.
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds)) return '0s'
  const total = Math.round(Math.abs(seconds))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  const sign = seconds < 0 && total > 0 ? '−' : ''
  if (h > 0) return `${sign}${h}h ${m}m ${s}s`
  if (m > 0) return `${sign}${m}m ${s}s`
  return `${sign}${s}s`
}
