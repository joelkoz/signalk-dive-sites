// Waypoint queries: position + distance, bbox, limit (nearest first).
// Every query is answered from memory; an unaddressed one gets every point.

import type { Point } from './project'

export class QueryError extends Error {}

export interface Bbox {
  west: number
  south: number
  east: number
  north: number
}

export interface GeoQuery {
  position?: [number, number]
  distance?: number
  bbox?: Bbox
  limit?: number
}

const EARTH_RADIUS_M = 6_371_008.8

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = Math.PI / 180
  const a =
    Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)))
}

/** `[lon, lat]`, `"lon,lat"` or `{latitude, longitude}`. */
export function parsePosition(v: unknown): [number, number] | undefined {
  let lon: unknown
  let lat: unknown
  if (Array.isArray(v)) [lon, lat] = v
  else if (typeof v === 'string') [lon, lat] = v.replace(/[[\]\s]/g, '').split(',')
  else if (v && typeof v === 'object') ({ latitude: lat, longitude: lon } = v as { latitude: unknown; longitude: unknown })
  const x = typeof lon === 'string' && lon.trim() ? Number(lon) : lon
  const y = typeof lat === 'string' && lat.trim() ? Number(lat) : lat
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) return undefined
  if (Math.abs(y) > 90 || Math.abs(x) > 180) return undefined
  return [x, y]
}

/** `[west, south, east, north]` (array or comma string); west > east crosses the antimeridian. */
export function parseBbox(v: unknown): Bbox | undefined {
  const a = Array.isArray(v) ? v : typeof v === 'string' ? v.replace(/[[\]\s]/g, '').split(',') : undefined
  if (!a || a.length !== 4) return undefined
  const n = a.map((x) => (typeof x === 'string' && x.trim() ? Number(x) : x))
  if (!n.every((x) => typeof x === 'number' && Number.isFinite(x))) return undefined
  const [west, south, east, north] = n as number[]
  if (Math.abs(south) > 90 || Math.abs(north) > 90 || south > north) return undefined
  if (Math.abs(west) > 180 || Math.abs(east) > 180) return undefined
  return { west, south, east, north }
}

function parseNumber(v: unknown): number | undefined {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : undefined
}

/** Parses a provider query; throws QueryError for one it must reject. */
export function parseQuery(query: Record<string, unknown>): GeoQuery {
  const q: GeoQuery = {}
  if (query.position !== undefined) {
    q.position = parsePosition(query.position)
    if (!q.position) throw new QueryError('invalid position')
  }
  if (query.distance !== undefined) {
    q.distance = parseNumber(query.distance)
    if (q.distance === undefined) throw new QueryError('invalid distance')
  }
  if (query.bbox !== undefined) {
    q.bbox = parseBbox(query.bbox)
    if (!q.bbox) throw new QueryError('invalid bbox')
  }
  if (query.limit !== undefined) {
    const l = parseNumber(query.limit)
    if (l === undefined || l < 1) throw new QueryError('invalid limit')
    q.limit = Math.floor(l)
  }
  return q
}

function inBbox(p: Point, b: Bbox): boolean {
  if (p.lat < b.south || p.lat > b.north) return false
  return b.west <= b.east ? p.lon >= b.west && p.lon <= b.east : p.lon >= b.west || p.lon <= b.east
}

/**
 * The points a query selects. `distance` needs `position` (a distance alone
 * is ignored, as the resources API does). With a position the result is
 * nearest first; `limit` keeps the first N.
 */
export function selectPoints(points: readonly Point[], q: GeoQuery): Point[] {
  let out = q.bbox ? points.filter((p) => inBbox(p, q.bbox!)) : [...points]
  if (q.position) {
    const [lon, lat] = q.position
    const withD = out.map((p) => ({ p, d: haversine(lat, lon, p.lat, p.lon) }))
    const kept = q.distance !== undefined ? withD.filter((x) => x.d <= q.distance!) : withD
    kept.sort((a, b) => a.d - b.d)
    out = kept.map((x) => x.p)
  }
  return q.limit !== undefined ? out.slice(0, q.limit) : out
}
