// Seconds as `HH:MM:SS.mmm`. Rounds to the millisecond before splitting, so
// 59.9996 reads 00:01:00.000. Hours aren't capped at two digits. Negative,
// NaN and infinite input read 00:00:00.000.
export function formatTimestamp(seconds: number): string {
  const totalMs = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0
  const ms = totalMs % 1000
  const totalSeconds = Math.floor(totalMs / 1000)
  const s = totalSeconds % 60
  const m = Math.floor(totalSeconds / 60) % 60
  const h = Math.floor(totalSeconds / 3600)
  return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}.${pad(ms, 3)}`
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}
