// Waypoint ids. Saved routes, notes and destinations refer to a waypoint by
// id, so an entry keeps its id for life: it is stored, never derived.

import { randomUUID } from 'node:crypto'

/** Signal K accepts only version 4 UUIDs in resource `href`s. */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const newId = (): string => randomUUID()
