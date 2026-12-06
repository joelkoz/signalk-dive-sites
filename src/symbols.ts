// The plugin's symbols (Symbols API: one resource per symbol, aliased
// `divesite:<id>`): the chart markers, which waypoints name in `skIcon`, and
// the toolbar button's art, which the manifest names in `symbol`. UUIDs are
// fixed forever.

import { join } from 'node:path'

import { SYMBOL_ROUTE } from './routes'
import { MOORING_TEMPLATE, SITE_TEMPLATE, SUB_SITE_TEMPLATE } from './templates'

export interface SymbolDef {
  /** Local id, also the file name under assets/symbols. */
  id: string
  uuid: string
  alias: string
  name: string
  description: string
  /** Symbols API roles; empty keeps a symbol out of hosts' marker pickers. */
  roles: string[]
  /** Chart markers only. */
  scale?: number
  /** Pixels from the SVG's top-left (32×32); the marker's position. Chart markers only. */
  anchor?: [number, number]
}

export const BUTTON_SYMBOL = 'divesite:diveFlag'

export const SYMBOLS: readonly SymbolDef[] = [
  {
    id: 'dive-site',
    uuid: 'd4c58cff-2075-4e18-ad70-55cc83c91e84',
    alias: SITE_TEMPLATE,
    name: 'Dive site',
    description: 'A diver-down flag on a staff: a dive or snorkel site.',
    roles: ['waypoint'],
    scale: 1,
    anchor: [4.5, 31]
  },
  {
    id: 'dive-sub-site',
    uuid: '8d840581-1701-4d0a-a3fd-f9c9bbebecc0',
    alias: SUB_SITE_TEMPLATE,
    name: 'Dive sub-site',
    description: 'A smaller diver-down flag: a named part of a larger dive site.',
    roles: ['waypoint'],
    scale: 0.7,
    anchor: [4.5, 31]
  },
  {
    id: 'dive-mooring',
    uuid: 'd66b7973-bcfd-4013-bf59-54d2a6631baa',
    alias: MOORING_TEMPLATE,
    name: 'Dive mooring',
    description: 'A diver-down flag with an anchor: a mooring buoy at a dive site.',
    roles: ['waypoint'],
    scale: 0.65,
    anchor: [16, 16]
  },
  {
    id: 'dive-flag',
    uuid: '69e19fbf-4c6c-410d-a8a0-88169c3c83bb',
    alias: BUTTON_SYMBOL,
    name: 'Dive flag',
    description: 'A square diver-down flag: the Dive sites button.',
    roles: []
  }
]

export function symbolResource(def: SymbolDef, version: string, timestamp: string): Record<string, unknown> {
  return {
    uuid: def.uuid,
    alias: [def.alias],
    name: def.name,
    description: def.description,
    mediaType: 'image/svg+xml',
    // The version query makes new art bypass cached copies after an upgrade.
    url: `${SYMBOL_ROUTE}/${def.id}.svg?v=${encodeURIComponent(version)}`,
    roles: def.roles,
    tags: ['diving'],
    ...(def.scale !== undefined && { scale: def.scale }),
    ...(def.anchor && { anchor: def.anchor }),
    timestamp
  }
}

/** A uuid, a qualified alias or a bare local id. */
export function findSymbol(ref: string): SymbolDef | undefined {
  return SYMBOLS.find((d) => d.uuid === ref || d.alias === ref || d.id === ref)
}

/** The symbol a request for "<id>.svg" names. */
export function symbolForFile(file: string): SymbolDef | undefined {
  const m = /^([a-z0-9-]+)\.svg$/.exec(file)
  return m ? SYMBOLS.find((d) => d.id === m[1]) : undefined
}

export function symbolsDir(): string {
  return join(__dirname, '..', 'assets', 'symbols')
}
