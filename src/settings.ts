// What the server serves: the Show switches and the query (server-wide, for
// every device). Stored as settings.json in the plugin data directory.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'

import type { Point } from './project'
import type { Level, SiteKind } from './model'
import { LEVELS, SITE_KINDS } from './templates'



/** dive = marked for scuba; snorkel = marked for snorkeling. */
export const ACTIVITIES = ['any', 'dive', 'snorkel'] as const
export type Activity = (typeof ACTIVITIES)[number]

export interface Settings {
  show: { sites: boolean; subSites: boolean; moorings: boolean }
  query: {
    activity: Activity
    /** Empty = any level. */
    levels: Level[]
    /** Empty = any kind. */
    kinds: SiteKind[]
    /** Bottom depth range in metres; null = open. */
    minDepth: number | null
    maxDepth: number | null
  }
}

export const DEFAULT_SETTINGS: Settings = {
  show: { sites: true, subSites: false, moorings: true },
  query: { activity: 'any', levels: [], kinds: [], minDepth: null, maxDepth: null }
}

export const MAX_DEPTH_M = 200

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Validates a whole settings object. Tolerant by design: unknown keys are
 * dropped and a missing member takes its default, so older files keep
 * loading; a wrong value type is an error.
 */
export function validateSettings(v: unknown): { ok: true; value: Settings } | { ok: false; error: string } {
  if (!isObj(v)) return { ok: false, error: 'settings must be an object' }
  const out: Settings = structuredClone(DEFAULT_SETTINGS)
  if (v.show !== undefined) {
    if (!isObj(v.show)) return { ok: false, error: 'show must be an object' }
    for (const k of ['sites', 'subSites', 'moorings'] as const) {
      const b = v.show[k]
      if (b === undefined) continue
      if (typeof b !== 'boolean') return { ok: false, error: `show.${k} must be true or false` }
      out.show[k] = b
    }
  }
  if (v.query !== undefined) {
    const q = v.query
    if (!isObj(q)) return { ok: false, error: 'query must be an object' }
    if (q.activity !== undefined) {
      if (!(ACTIVITIES as readonly unknown[]).includes(q.activity))
        return { ok: false, error: `query.activity must be ${ACTIVITIES.join(', ')}` }
      out.query.activity = q.activity as Activity
    }
    for (const [key, allowed] of [
      ['levels', LEVELS],
      ['kinds', SITE_KINDS]
    ] as const) {
      const a = q[key]
      if (a === undefined) continue
      if (!Array.isArray(a) || !a.every((x) => (allowed as readonly unknown[]).includes(x)))
        return { ok: false, error: `query.${key} must list only: ${allowed.join(', ')}` }
      // canonical order, no duplicates
      ;(out.query[key] as string[]) = allowed.filter((x) => a.includes(x))
    }
    for (const key of ['minDepth', 'maxDepth'] as const) {
      const d = q[key]
      if (d === undefined || d === null) continue
      if (typeof d !== 'number' || !Number.isFinite(d) || d < 0 || d > MAX_DEPTH_M)
        return { ok: false, error: `query.${key} must be null or 0–${MAX_DEPTH_M} metres` }
      out.query[key] = d
    }
    if (out.query.minDepth !== null && out.query.maxDepth !== null && out.query.minDepth > out.query.maxDepth)
      return { ok: false, error: 'query.minDepth is deeper than query.maxDepth' }
  }
  return { ok: true, value: out }
}

export function loadSettings(path: string, error: (m: string) => void): Settings {
  if (!existsSync(path)) return structuredClone(DEFAULT_SETTINGS)
  try {
    const v = validateSettings(JSON.parse(readFileSync(path, 'utf8')))
    if (v.ok) return v.value
    error(`${path}: ${v.error}; using the defaults`)
  } catch (e) {
    error(`${path}: ${(e as Error).message}; using the defaults`)
  }
  return structuredClone(DEFAULT_SETTINGS)
}

export function saveSettings(path: string, s: Settings): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n')
  renameSync(tmp, path)
}

/** Whether the query is narrowed at all (the panel shows a "filtered" note). */
export function queryActive(s: Settings): boolean {
  const q = s.query
  return q.activity !== 'any' || q.levels.length > 0 || q.kinds.length > 0 || q.minDepth !== null || q.maxDepth !== null
}

/**
 * Whether the server serves a point. A mooring is tested on its own site's
 * fields (it carries them). With a depth range set, a point the entry gives
 * with no depth is not served.
 */
export function isServed(p: Point, s: Settings): boolean {
  if (p.kind === 'site' && !s.show.sites) return false
  if (p.kind === 'subSite' && !s.show.subSites) return false
  if (p.kind === 'mooring' && !s.show.moorings) return false
  const f = p.waypoint.feature.properties
  const q = s.query
  if (q.activity === 'dive' && f.scuba !== true) return false
  if (q.activity === 'snorkel' && f.snorkeling !== true) return false
  if (q.levels.length && !q.levels.includes(f.level as Level)) return false
  if (q.kinds.length && !q.kinds.includes(f.siteKind as SiteKind)) return false
  if (q.minDepth !== null || q.maxDepth !== null) {
    const d = f.bottomDepth
    if (typeof d !== 'number') return false
    // compare at centimetres: the panel converts feet, which rounds
    if (q.minDepth !== null && d < q.minDepth - 0.01) return false
    if (q.maxDepth !== null && d > q.maxDepth + 0.01) return false
  }
  return true
}
