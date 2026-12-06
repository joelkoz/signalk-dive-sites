// Coordinate entry: degrees, degrees and decimal minutes, or degrees, minutes
// and seconds, with a hemisphere letter or a sign. Shown as degrees and
// decimal minutes, as chart plotters do.

const HEMI = { lat: ['N', 'S'], lon: ['E', 'W'] } as const

/** Parses one coordinate; undefined when it isn't one, or is out of range. */
export function parseCoord(text: string, axis: 'lat' | 'lon'): number | undefined {
  let t = text.trim().toUpperCase().replace(/,/g, '.')
  if (!t) return undefined
  let sign = 1
  const [pos, neg] = HEMI[axis]
  const letter = /^([NSEW])|([NSEW])$/.exec(t)
  if (letter) {
    const l = letter[1] ?? letter[2]
    if (l !== pos && l !== neg) return undefined
    if (l === neg) sign = -1
    t = t.replace(/^[NSEW]|[NSEW]$/g, '').trim()
  }
  if (t.startsWith('-')) {
    if (letter) return undefined
    sign = -sign
    t = t.slice(1)
  } else if (t.startsWith('+')) t = t.slice(1)
  const parts = t
    .split(/[°º'′"″\s]+/)
    .filter(Boolean)
    .map(Number)
  if (!parts.length || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined
  const [d, m = 0, s = 0] = parts
  if (parts.length > 1 && (!Number.isInteger(d) || m >= 60)) return undefined
  if (parts.length > 2 && (!Number.isInteger(m) || s >= 60)) return undefined
  const v = sign * (d + m / 60 + s / 3600)
  return Math.abs(v) <= (axis === 'lat' ? 90 : 180) ? v : undefined
}

function format(v: number, axis: 'lat' | 'lon'): string {
  const [pos, neg] = HEMI[axis]
  const a = Math.abs(v)
  let d = Math.floor(a)
  let m = Math.round((a - d) * 60 * 1000) / 1000
  if (m >= 60) {
    d += 1
    m = 0
  }
  return `${d}° ${m.toFixed(3)}′ ${v < 0 ? neg : pos}`
}

export const formatLat = (v: number): string => format(v, 'lat')
export const formatLon = (v: number): string => format(v, 'lon')
