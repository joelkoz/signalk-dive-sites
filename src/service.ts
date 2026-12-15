// Glue between the store, the settings and the clients: which points are
// served, the changes to them, and the live deltas that tell clients.

import { USER_GUIDE, type Entry, type Kind } from './model'
import { entryFromWaypoint, projectAll, type Point } from './project'
import { imageUrl } from './routes'
import { isServed, queryActive, saveSettings, type Settings } from './settings'
import { guideKey, type GuideInfo, type Store } from './store'

/** Values per delta message, as the server's own resources API batches them. */
export const DELTA_BATCH = 50

export type DeltaSend = (values: { path: string; value: unknown }[]) => void

export interface Status {
  guides: GuideInfo[]
  total: Record<Kind, number>
  served: Record<Kind, number>
  /** Whether the query narrows what is served. */
  queryActive: boolean
}

export class Service {
  private settings: Settings
  private points = new Map<string, Point>()
  private served: Point[] = []

  constructor(
    readonly store: Store,
    settings: Settings,
    private readonly d: { settingsPath: string; sendDelta: DeltaSend; debug: (m: string) => void }
  ) {
    this.settings = settings
    this.recompute()
  }

  /** The points the waypoints provider lists. */
  servedPoints(): readonly Point[] {
    return this.served
  }

  /** Any stored point, served or not. */
  point(id: string): Point | undefined {
    return this.points.get(id.toLowerCase())
  }

  getSettings(): Settings {
    return structuredClone(this.settings)
  }

  updateSettings(next: Settings): { added: number; removed: number } {
    saveSettings(this.d.settingsPath, next)
    return this.change(() => {
      this.settings = structuredClone(next)
    }, 'settings changed')
  }

  // ---- repository changes (each sends the deltas it causes) ----

  createEntry(input: unknown): Entry {
    let e!: Entry
    this.change(() => (e = this.store.create(input)), 'entry added')
    return e
  }

  updateEntry(id: string, input: unknown): Entry {
    let e!: Entry
    this.change(() => (e = this.store.update(id, input)), 'entry changed')
    return e
  }

  deleteEntry(id: string): Entry {
    let e!: Entry
    this.change(() => (e = this.store.delete(id)), 'entry deleted')
    return e
  }

  submitGuide(guide: string, entries: unknown): Entry[] {
    let out: Entry[] = []
    this.change(() => (out = this.store.submitGuide(guide, entries)), `guide "${guide}" submitted`)
    return out
  }

  deleteGuide(guide: string): Entry[] {
    let out: Entry[] = []
    this.change(() => (out = this.store.deleteGuide(guide)), `guide "${guide}" deleted`)
    return out
  }

  putImage(guide: string, file: string, data: Buffer): void {
    this.change(() => this.store.putImage(guide, file, data), `image ${file} stored`)
  }

  /** A waypoint written through the resources API: create or replace. */
  putWaypoint(id: string, wp: Record<string, unknown>): Entry {
    const old = this.store.get(id)
    const input = entryFromWaypoint(id, wp, old)
    if (old) return this.updateEntry(id, input)
    return this.createEntry({ guide: USER_GUIDE, ...input })
  }

  status(): Status {
    const count = (ps: Iterable<Point>) => {
      const c: Record<Kind, number> = { site: 0, subSite: 0, mooring: 0 }
      for (const p of ps) c[p.kind]++
      return c
    }
    return {
      guides: this.store.listGuides(),
      total: count(this.points.values()),
      served: count(this.served),
      queryActive: queryActive(this.settings)
    }
  }

  // ---- internals ----

  private recompute(): void {
    const points = projectAll({
      all: () => this.store.all(),
      get: (id) => this.store.get(id),
      hasImage: (g, f) => this.store.hasImage(g, f),
      imageUrl: (e, f) => imageUrl(guideKey(e.guide), f)
    })
    this.points = new Map(points.map((p) => [p.id, p]))
    this.served = points.filter((p) => isServed(p, this.settings))
  }

  /**
   * Runs a change, then sends a delta for every served waypoint it added,
   * altered or removed: the waypoint, or null when it goes.
   */
  private change(fn: () => void, what: string): { added: number; removed: number } {
    const before = new Map(this.served.map((p) => [p.id, JSON.stringify(p.waypoint)]))
    fn()
    this.recompute()
    const values: { path: string; value: unknown }[] = []
    let added = 0
    for (const p of this.served) {
      const was = before.get(p.id)
      before.delete(p.id)
      if (was === undefined) added++
      if (was !== JSON.stringify(p.waypoint)) values.push({ path: `resources.waypoints.${p.id}`, value: p.waypoint })
    }
    for (const id of before.keys()) values.push({ path: `resources.waypoints.${id}`, value: null })
    for (let i = 0; i < values.length; i += DELTA_BATCH) this.d.sendDelta(values.slice(i, i + DELTA_BATCH))
    this.d.debug(`${what}: ${values.length} waypoint delta(s), ${added} shown, ${before.size} hidden`)
    return { added, removed: before.size }
  }
}
