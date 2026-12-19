// The stored dive-site entry and its validation. One entry per waypoint: a
// site, a sub-site (a named part of a site) or a mooring buoy. Positions are
// [lon, lat]; depths and distances are metres.

import { UUID_RE } from './ids'
import { LEVELS, QUALITIES3, RATINGS3, SITE_KINDS } from './templates'

export const KINDS = ['site', 'subSite', 'mooring'] as const
export type Kind = (typeof KINDS)[number]
export type SiteKind = (typeof SITE_KINDS)[number]
export type Level = (typeof LEVELS)[number]
export type Rating3 = (typeof RATINGS3)[number]
export type Quality3 = (typeof QUALITIES3)[number]
export const ACCESS_MODES = ['boat', 'shore'] as const
export type AccessMode = (typeof ACCESS_MODES)[number]

/** Whether an entry of `kind` may have a `parent` of `parentKind`: a sub-site's is a site, a mooring's a site or sub-site. */
export const parentFits = (kind: Kind, parentKind: Kind): boolean =>
  kind === 'subSite' ? parentKind === 'site' : kind === 'mooring' ? parentKind !== 'mooring' : false

/** The source of sites a user adds by hand. */
export const USER_GUIDE = 'User supplied'

export interface Entry {
  /** A v4 UUID: the waypoint id. */
  id: string
  kind: Kind
  /** A sub-site's site; a mooring's site or sub-site. It may be in another guide. */
  parentId?: string
  /** The source: the data set the entry came from. */
  guide: string
  /** A locked entry is changed only by deleting its whole guide. */
  locked: boolean
  name: string
  position: [number, number]
  /** Markdown: the waypoint's own description. */
  description?: string
  // query fields (a mooring takes its parent's)
  siteKind?: SiteKind
  snorkeling?: boolean
  scuba?: boolean
  level?: Level
  bottomDepth?: number
  // sites and sub-sites
  area?: string
  siteType?: string
  difficulty?: Rating3
  current?: Rating3
  depthRating?: Rating3
  reef?: Quality3
  fauna?: Quality3
  accessMode?: AccessMode
  accessFrom?: string
  accessDistance?: number
  /** Where the data came from within its source, such as "page 42". */
  reference?: string
  /** Markdown: the long description. */
  guideText?: string
  /** File names of the guide's stored images, in display order. */
  images?: string[]
}

/** The longest text a field takes; Markdown descriptions get more. */
export const MAX_TEXT = 200
export const MAX_MARKDOWN = 20_000
export const MAX_BOTTOM_DEPTH_M = 1000
export const MAX_ACCESS_DISTANCE_M = 1_000_000
export const MAX_GUIDE_ENTRIES = 5000
export const IMAGE_NAME_RE = /^[a-z0-9-]+\.jpg$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export class ValidationError extends Error {}

const fail = (where: string, msg: string): never => {
  throw new ValidationError(`${where}${msg}`)
}

/** A guide name: what `guide` holds and what bulk delete matches. */
export function checkGuideName(v: unknown, where = ''): string {
  if (typeof v !== 'string' || !v.trim() || v.length > MAX_TEXT || v !== v.trim())
    fail(where, `guide must be a name of 1–${MAX_TEXT} characters with no leading or trailing spaces`)
  return v as string
}

/**
 * Validates one submitted entry. `id` may be missing (`newId` fills it);
 * `locked` defaults to false. Unknown members are dropped. Cross-entry rules
 * (parents, unique ids) are the store's.
 */
export function validateEntry(v: unknown, newId: () => string, where = ''): Entry {
  if (!isObj(v)) return fail(where, 'an entry must be an object')
  const id = v.id === undefined ? newId() : v.id
  if (typeof id !== 'string' || !UUID_RE.test(id)) fail(where, 'id must be a version 4 UUID')
  const out: Entry = {
    id: (id as string).toLowerCase(),
    kind: oneOf(v.kind ?? 'site', KINDS, 'kind', where),
    guide: checkGuideName(v.guide, where),
    locked: v.locked === undefined ? false : bool(v.locked, 'locked', where),
    name: text(v.name, 'name', where, MAX_TEXT, true) as string,
    position: position(v.position, where)
  }
  if (v.parentId !== undefined) {
    if (typeof v.parentId !== 'string' || !UUID_RE.test(v.parentId)) fail(where, 'parentId must be a version 4 UUID')
    out.parentId = (v.parentId as string).toLowerCase()
  }
  if (out.kind === 'site' && out.parentId) fail(where, 'a site has no parentId')
  if (out.kind !== 'site' && !out.parentId) fail(where, `a ${out.kind} needs a parentId`)

  const opt = <K extends keyof Entry>(k: K, f: (x: unknown) => Entry[K]) => {
    if (v[k] !== undefined && v[k] !== null && v[k] !== '') out[k] = f(v[k])
  }
  opt('description', (x) => text(x, 'description', where, MAX_MARKDOWN))
  if (out.kind !== 'mooring') {
    opt('siteKind', (x) => oneOf(x, SITE_KINDS, 'siteKind', where))
    opt('snorkeling', (x) => bool(x, 'snorkeling', where))
    opt('scuba', (x) => bool(x, 'scuba', where))
    opt('level', (x) => oneOf(x, LEVELS, 'level', where))
    opt('bottomDepth', (x) => metres(x, 'bottomDepth', where, MAX_BOTTOM_DEPTH_M))
    opt('area', (x) => text(x, 'area', where))
    opt('siteType', (x) => text(x, 'siteType', where))
    opt('difficulty', (x) => oneOf(x, RATINGS3, 'difficulty', where))
    opt('current', (x) => oneOf(x, RATINGS3, 'current', where))
    opt('depthRating', (x) => oneOf(x, RATINGS3, 'depthRating', where))
    opt('reef', (x) => oneOf(x, QUALITIES3, 'reef', where))
    opt('fauna', (x) => oneOf(x, QUALITIES3, 'fauna', where))
    opt('accessMode', (x) => oneOf(x, ACCESS_MODES, 'accessMode', where))
    opt('accessFrom', (x) => text(x, 'accessFrom', where))
    opt('accessDistance', (x) => metres(x, 'accessDistance', where, MAX_ACCESS_DISTANCE_M))
    opt('reference', (x) => text(x, 'reference', where))
    opt('guideText', (x) => text(x, 'guideText', where, MAX_MARKDOWN))
    opt('images', (x) => {
      if (!Array.isArray(x) || !x.every((f) => typeof f === 'string' && IMAGE_NAME_RE.test(f)))
        fail(where, 'images must list file names like "name.jpg" (a-z, 0-9 and -)')
      return [...new Set(x as string[])]
    })
  }
  return out
}

function text(v: unknown, name: string, where: string, max = MAX_TEXT, required = false): string {
  if (typeof v !== 'string' || (required && !v.trim()) || v.length > max)
    fail(where, `${name} must be ${required ? 'a non-empty' : 'a'} string of at most ${max} characters`)
  return v as string
}

function bool(v: unknown, name: string, where: string): boolean {
  if (typeof v !== 'boolean') fail(where, `${name} must be true or false`)
  return v as boolean
}

function oneOf<T extends string>(v: unknown, values: readonly T[], name: string, where: string): T {
  if (!(values as readonly unknown[]).includes(v)) fail(where, `${name} must be one of: ${values.join(', ')}`)
  return v as T
}

function metres(v: unknown, name: string, where: string, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) fail(where, `${name} must be 0–${max} metres`)
  return v as number
}

function position(v: unknown, where: string): [number, number] {
  if (
    !Array.isArray(v) ||
    v.length !== 2 ||
    !v.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
    Math.abs(v[0]) > 180 ||
    Math.abs(v[1]) > 90
  )
    fail(where, 'position must be [longitude, latitude] in degrees')
  const [lon, lat] = v as [number, number]
  return [lon, lat]
}
