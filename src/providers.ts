// Resource providers: waypoints (writable), and the read-only templates,
// symbols and plotterExtensions manifest.

import { UUID_RE } from './ids'
import { parseQuery, QueryError, selectPoints } from './query'
import type { Service } from './service'
import { BUTTON_SYMBOL, findSymbol, SYMBOLS, symbolResource } from './symbols'
import { TEMPLATE_IDS, TEMPLATES, templateByKey, templateKey } from './templates'

export interface ProviderMethods {
  listResources(query: Record<string, unknown>): Promise<Record<string, unknown>>
  getResource(id: string, property?: string): Promise<object>
  setResource(id: string, value: Record<string, unknown>): Promise<void>
  deleteResource(id: string): Promise<void>
}

const readOnly = (what: string) => async () => {
  throw new Error(`${what} from the dive-site repository are read-only`)
}

export function waypointsProvider(get: () => Service | undefined, error: (m: string) => void): ProviderMethods {
  return {
    async listResources(query) {
      const s = get()
      if (!s) return {}
      let q
      try {
        q = parseQuery(query ?? {})
      } catch (e) {
        if (e instanceof QueryError) throw new Error(e.message)
        throw e
      }
      try {
        return Object.fromEntries(selectPoints(s.servedPoints(), q).map((p) => [p.id, p.waypoint]))
      } catch (e) {
        error(`listResources failed: ${(e as Error).message}`)
        return {}
      }
    },
    async getResource(id) {
      // Any known point, served or not: a saved route or destination that
      // names a hidden mooring still resolves.
      const p = UUID_RE.test(id) ? get()?.point(id) : undefined
      if (!p) throw new Error(`Waypoint ${id} not found`)
      return p.waypoint
    },
    // The server sends these here for an id we hold, or with ?provider=.
    // Locked entries refuse; the store says why.
    async setResource(id, value) {
      const s = get()
      if (!s) throw new Error('The dive-site repository is not running')
      if (!UUID_RE.test(id)) throw new Error('A dive-site id is a version 4 UUID')
      s.putWaypoint(id, value)
    },
    async deleteResource(id) {
      const s = get()
      if (!s) throw new Error('The dive-site repository is not running')
      s.deleteEntry(id)
    }
  }
}

export function templatesProvider(isRunning: () => boolean): ProviderMethods {
  return {
    async listResources(query) {
      if (!isRunning()) return {}
      const rt = query?.resourceType
      if (rt !== undefined && rt !== 'waypoints') return {}
      return Object.fromEntries(TEMPLATE_IDS.map((id) => [templateKey(id), TEMPLATES[id]]))
    },
    async getResource(id) {
      const t = isRunning() ? templateByKey(id) : undefined
      if (!t) throw new Error(`Template ${id} not found`)
      return t
    },
    setResource: readOnly('Templates'),
    deleteResource: readOnly('Templates')
  }
}

export function symbolsProvider(isRunning: () => boolean, version: string, timestamp: string): ProviderMethods {
  return {
    async listResources() {
      if (!isRunning()) return {}
      return Object.fromEntries(SYMBOLS.map((d) => [d.uuid, symbolResource(d, version, timestamp)]))
    },
    async getResource(id) {
      const d = isRunning() ? findSymbol(id) : undefined
      if (!d) throw new Error(`Symbol ${id} not found`)
      return symbolResource(d, version, timestamp)
    },
    setResource: readOnly('Symbols'),
    deleteResource: readOnly('Symbols')
  }
}

export const PANEL_URL = '/signalk-dive-sites/panel.html'

const PANEL_ID = 'divesite-panel'
export const ACTION_ADD = 'divesite-add'
export const ACTION_EDIT = 'divesite-edit'
export const ACTION_DELETE = 'divesite-delete'

/** This plugin's unlocked waypoints: the ones Edit and Delete apply to (locked ones are served readOnly). */
const EDITABLE = {
  kind: 'waypoint',
  match: [
    { path: 'type', op: 'in', value: [...TEMPLATE_IDS] },
    { path: 'feature.properties.locked', op: 'ne', value: true }
  ]
}

export function buildManifest(version: string): Record<string, unknown> {
  return {
    name: 'Dive Sites',
    description: 'Add, edit and query dive sites, sub-sites and moorings, and choose which the chart shows.',
    version,
    apiVersion: '1',
    requires: ['buttons', 'panels.iframe'],
    optional: ['display', 'nightMode', 'units', 'panels.state', 'actions', 'actions.handlers', 'map.pick'],
    buttons: [
      {
        id: 'divesite-toggle',
        title: 'Dive sites',
        slot: 'mapToolbar',
        // Our own art (a host draws it once the symbols load); `icon` is the
        // fallback. Freeboard ships a subset of Material Icons: scuba_diving
        // draws nothing there, flag does.
        symbol: BUTTON_SYMBOL,
        icon: 'flag',
        action: { type: 'togglePanel', panel: PANEL_ID }
      }
    ],
    actions: [
      {
        id: ACTION_ADD,
        title: 'Add dive site here',
        symbol: BUTTON_SYMBOL,
        icon: 'flag',
        targets: ['position'],
        action: { type: 'openPanel', panel: PANEL_ID }
      },
      // With actions.handlers these take over the host's own Edit and Delete, so our rules
      // apply; a host without it offers them beside its own controls.
      { id: ACTION_EDIT, title: 'Edit dive site', icon: 'edit', handles: 'edit', targets: [EDITABLE], action: { type: 'openPanel', panel: PANEL_ID } },
      { id: ACTION_DELETE, title: 'Delete dive site', icon: 'delete', handles: 'delete', targets: [EDITABLE], action: { type: 'openPanel', panel: PANEL_ID } }
    ],
    panels: [{ id: PANEL_ID, title: 'Dive sites', type: 'iframe', url: PANEL_URL, lifecycle: 'keepAlive' }]
  }
}

export function manifestProvider(pluginId: string, version: string, isRunning: () => boolean): ProviderMethods {
  return {
    async listResources() {
      return isRunning() ? { [pluginId]: buildManifest(version) } : {}
    },
    async getResource(id) {
      if (!isRunning() || id !== pluginId) throw new Error(`No such plotterExtensions resource: ${id}`)
      return buildManifest(version)
    },
    setResource: readOnly('Manifests'),
    deleteResource: readOnly('Manifests')
  }
}
