// Stored entries → waypoint resources, and a waypoint written through the
// Signal K resources API → an entry.

import { parentFits, type Entry, type Kind } from './model'
import { MOORING_TEMPLATE, SITE_TEMPLATE, SUB_SITE_TEMPLATE, type TemplateId } from './templates'

export type FieldValue = string | number | boolean

export interface WaypointResource {
  name: string
  description?: string
  type: TemplateId
  feature: {
    type: 'Feature'
    geometry: { type: 'Point'; coordinates: [number, number] }
    properties: Record<string, FieldValue>
  }
}

export interface Point {
  id: string
  guide: string
  kind: Kind
  lon: number
  lat: number
  waypoint: WaypointResource
}

export const TEMPLATE_OF: Record<Kind, TemplateId> = {
  site: SITE_TEMPLATE,
  subSite: SUB_SITE_TEMPLATE,
  mooring: MOORING_TEMPLATE
}

/** What projection needs from the store. */
export interface ProjectionSource {
  all(): Entry[]
  get(id: string): Entry | undefined
  hasImage(guide: string, file: string): boolean
  imageUrl(e: Entry, file: string): string
}

const QUERY_KEYS = ['siteKind', 'snorkeling', 'scuba', 'level', 'bottomDepth'] as const
const SITE_KEYS = [
  'area',
  'siteType',
  'difficulty',
  'current',
  'depthRating',
  'reef',
  'fauna',
  'accessMode',
  'accessFrom',
  'accessDistance',
  'reference',
  'guideText'
] as const

/** Every entry → its waypoint: one per site, sub-site and mooring. */
export function projectAll(src: ProjectionSource): Point[] {
  const entries = src.all()
  const mooringCount = new Map<string, number>()
  for (const e of entries) if (e.kind === 'mooring' && e.parentId) mooringCount.set(e.parentId, (mooringCount.get(e.parentId) ?? 0) + 1)
  return entries.map((e) => project(e, src, mooringCount.get(e.id) ?? 0))
}

function project(e: Entry, src: ProjectionSource, moorings: number): Point {
  const type = TEMPLATE_OF[e.kind]
  // A parent that is gone, or (after its guide was re-submitted) of a kind that doesn't fit, isn't linked.
  const stored = e.parentId ? src.get(e.parentId) : undefined
  const parent = stored && parentFits(e.kind, stored.kind) ? stored : undefined
  // A mooring carries its parent's query fields, so the query treats it as its site.
  const q = e.kind === 'mooring' && parent ? parent : e
  // A locked entry is read-only everywhere; an unlocked one is edited and deleted through our
  // actions.handlers handlers (a host keeps Move and saves it through the resources API).
  const props: Record<string, FieldValue> = { skIcon: type, readOnly: e.locked, guide: e.guide, locked: e.locked }
  for (const k of QUERY_KEYS) if (q[k] !== undefined) props[k] = q[k]!

  if (e.kind === 'mooring') {
    props.mooring = e.name
    if (parent) {
      props.site = parent.name
      props.siteId = parent.id
    }
  } else {
    for (const k of SITE_KEYS) if (e[k] !== undefined) props[k] = e[k]!
    if (moorings) props.moorings = moorings
    const images = (e.images ?? []).filter((f) => src.hasImage(e.guide, f))
    if (images[0]) props.image1 = src.imageUrl(e, images[0])
    if (images[1]) props.image2 = src.imageUrl(e, images[1])
    if (e.kind === 'subSite' && parent) {
      props.parentSite = parent.name
      props.parentSiteId = parent.id
    }
  }

  const waypoint: WaypointResource = {
    name: e.name,
    type,
    feature: { type: 'Feature', geometry: { type: 'Point', coordinates: e.position }, properties: props }
  }
  if (e.description) waypoint.description = e.description
  return { id: e.id, guide: e.guide, kind: e.kind, lon: e.position[0], lat: e.position[1], waypoint }
}

/**
 * A waypoint PUT through the resources API → entry input for the store.
 * Derived fields (counts, image URLs, parent names) are ignored; the parent
 * comes from `parentSiteId`/`siteId`, and images are kept from `old`.
 */
export function entryFromWaypoint(id: string, wp: Record<string, unknown>, old: Entry | undefined): Record<string, unknown> {
  const feature = (wp.feature ?? {}) as { geometry?: { coordinates?: unknown }; properties?: Record<string, unknown> }
  const p = feature.properties ?? {}
  const kind = (Object.keys(TEMPLATE_OF) as Kind[]).find((k) => TEMPLATE_OF[k] === wp.type) ?? old?.kind ?? 'site'
  const out: Record<string, unknown> = {
    id,
    kind,
    name: wp.name,
    position: feature.geometry?.coordinates,
    description: wp.description
  }
  if (p.guide !== undefined) out.guide = p.guide
  if (p.locked !== undefined) out.locked = p.locked
  const parentId = kind === 'subSite' ? p.parentSiteId : kind === 'mooring' ? p.siteId : undefined
  out.parentId = parentId ?? (kind !== 'site' ? old?.parentId : undefined)
  if (kind !== 'mooring') {
    for (const k of [...QUERY_KEYS, ...SITE_KEYS]) if (p[k] !== undefined) out[k] = p[k]
    if (old?.images) out.images = old.images
  }
  return out
}
