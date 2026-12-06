// The dive-site repository on disk: one folder per guide (source) under the
// plugin's data directory, holding entries.json and images/. Everything is
// held in memory too: a guide is a few hundred entries.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { newId } from './ids'
import { checkGuideName, IMAGE_NAME_RE, MAX_GUIDE_ENTRIES, validateEntry, ValidationError, type Entry } from './model'

export { ValidationError }

/** A request the store refuses because of what is stored (HTTP 409). */
export class ConflictError extends Error {}
/** A request for something that isn't stored (HTTP 404). */
export class NotFoundError extends Error {}

export const ENTRIES_FILE = 'entries.json'
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024

interface GuideFile {
  format: 1
  guide: string
  entries: Entry[]
}

export interface GuideInfo {
  guide: string
  /** The guide's folder name; image URLs use it. */
  key: string
  sites: number
  subSites: number
  moorings: number
  locked: number
  images: number
}

interface Guide {
  name: string
  key: string
  entries: Map<string, Entry>
  images: Set<string>
}

/** A folder name for a guide: readable, and unique because of the hash. */
export function guideKey(guide: string): string {
  const slug = guide
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  const hash = createHash('sha256').update(guide).digest('hex').slice(0, 8)
  return slug ? `${slug}-${hash}` : hash
}

export class Store {
  private readonly guides = new Map<string, Guide>()
  private readonly byId = new Map<string, Entry>()

  /** Loads every guide under `root`. A guide that fails to load is reported and skipped. */
  constructor(
    readonly root: string,
    error: (m: string) => void
  ) {
    mkdirSync(root, { recursive: true })
    for (const d of readdirSync(root, { withFileTypes: true })) {
      if (!d.isDirectory() || !existsSync(join(root, d.name, ENTRIES_FILE))) continue
      try {
        this.loadGuide(d.name)
      } catch (e) {
        error(`guide folder ${d.name} not loaded: ${(e as Error).message}`)
      }
    }
  }

  private loadGuide(key: string): void {
    const f = JSON.parse(readFileSync(join(this.root, key, ENTRIES_FILE), 'utf8')) as GuideFile
    if (f.format !== 1) throw new Error(`unsupported format ${String(f.format)}`)
    const name = checkGuideName(f.guide)
    if (key !== guideKey(name)) throw new Error(`folder is not named for guide "${name}"`)
    if (!Array.isArray(f.entries)) throw new Error('entries must be a list')
    const entries = f.entries.map((e, i) => validateEntry(e, () => fail(`entry ${i} has no id`), `entry ${i}: `))
    this.checkGuide(name, entries)
    const imgDir = join(this.root, key, 'images')
    const images = new Set(existsSync(imgDir) ? readdirSync(imgDir).filter((f) => IMAGE_NAME_RE.test(f)) : [])
    this.addGuide({ name, key, entries: new Map(entries.map((e) => [e.id, e])), images })
  }

  private addGuide(g: Guide): void {
    this.guides.set(g.name, g)
    for (const e of g.entries.values()) this.byId.set(e.id, e)
  }

  /** Every rule that spans entries: unique ids, guide names, parents. */
  private checkGuide(name: string, entries: Entry[]): void {
    const ids = new Map<string, Entry>()
    for (const e of entries) {
      if (e.guide !== name) throw new ValidationError(`${e.name}: guide is "${e.guide}", not "${name}"`)
      if (ids.has(e.id) || (this.byId.has(e.id) && this.byId.get(e.id)!.guide !== name))
        throw new ConflictError(`${e.name}: id ${e.id} is already used`)
      ids.set(e.id, e)
    }
    for (const e of entries) checkParent(e, e.parentId ? ids.get(e.parentId) : undefined)
  }

  // ---- reads ----

  all(): Entry[] {
    return [...this.byId.values()]
  }

  get(id: string): Entry | undefined {
    return this.byId.get(id.toLowerCase())
  }

  guideOf(e: Entry): GuideInfo {
    return this.info(this.guides.get(e.guide)!)
  }

  hasImage(guide: string, file: string): boolean {
    return !!this.guides.get(guide)?.images.has(file)
  }

  /** The folder of a guide's images, by its key, or undefined. */
  imageDir(key: string): string | undefined {
    for (const g of this.guides.values()) if (g.key === key) return join(this.root, key, 'images')
    return undefined
  }

  listGuides(): GuideInfo[] {
    return [...this.guides.values()].map((g) => this.info(g)).sort((a, b) => a.guide.localeCompare(b.guide))
  }

  private info(g: Guide): GuideInfo {
    const c = { sites: 0, subSites: 0, moorings: 0, locked: 0 }
    for (const e of g.entries.values()) {
      if (e.kind === 'site') c.sites++
      else if (e.kind === 'subSite') c.subSites++
      else c.moorings++
      if (e.locked) c.locked++
    }
    return { guide: g.name, key: g.key, ...c, images: g.images.size }
  }

  // ---- single entries ----

  /** Adds one entry; its guide is created if it is new. */
  create(input: unknown): Entry {
    const e = validateEntry(input, newId)
    if (this.byId.has(e.id)) throw new ConflictError(`id ${e.id} is already used`)
    checkParent(e, e.parentId ? this.inGuide(e.guide, e.parentId) : undefined)
    const g = this.guides.get(e.guide) ?? { name: e.guide, key: guideKey(e.guide), entries: new Map(), images: new Set() }
    g.entries.set(e.id, e)
    try {
      this.save(g)
    } catch (err) {
      g.entries.delete(e.id)
      throw err
    }
    if (!this.guides.has(g.name)) this.guides.set(g.name, g)
    this.byId.set(e.id, e)
    return e
  }

  /** Replaces an unlocked entry. A missing `guide` keeps the entry's own. */
  update(id: string, input: unknown): Entry {
    const old = this.unlocked(id)
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
    const e = validateEntry({ guide: old.guide, ...raw, id: old.id }, newId)
    if (e.guide !== old.guide) throw new ConflictError('an entry stays in its guide: delete it and add it to the other one')
    checkParent(e, e.parentId ? this.inGuide(e.guide, e.parentId) : undefined)
    const children = this.childrenOf(old.id)
    if (children.length) {
      if (e.kind === 'mooring') throw new ConflictError(`${old.name} has sub-sites or moorings, so it can't become a mooring`)
      if (e.kind === 'subSite' && children.some((c) => c.kind === 'subSite'))
        throw new ConflictError(`${old.name} has sub-sites, so it can't become a sub-site`)
    }
    const g = this.guides.get(e.guide)!
    g.entries.set(e.id, e)
    try {
      this.save(g)
    } catch (err) {
      g.entries.set(old.id, old)
      throw err
    }
    this.byId.set(e.id, e)
    return e
  }

  /** Deletes an unlocked entry that no sub-site or mooring names as its parent. */
  delete(id: string): Entry {
    const e = this.unlocked(id)
    const children = this.childrenOf(e.id)
    if (children.length) throw new ConflictError(`${e.name} still has ${children.length} sub-site(s) or mooring(s): delete them first`)
    const g = this.guides.get(e.guide)!
    g.entries.delete(e.id)
    if (g.entries.size === 0 && g.images.size === 0) {
      rmSync(join(this.root, g.key), { recursive: true, force: true })
      this.guides.delete(g.name)
    } else {
      this.save(g)
    }
    this.byId.delete(e.id)
    return e
  }

  // ---- whole guides ----

  /** Stores a new guide's entries, validated as a whole. */
  submitGuide(guide: string, input: unknown): Entry[] {
    const name = checkGuideName(guide)
    if (this.guides.has(name)) throw new ConflictError(`guide "${name}" already exists: delete it first`)
    if (!Array.isArray(input)) throw new ValidationError('the body must be a list of entries')
    if (input.length > MAX_GUIDE_ENTRIES) throw new ValidationError(`a guide holds at most ${MAX_GUIDE_ENTRIES} entries`)
    const entries = input.map((x, i) => {
      const raw = x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : x
      return validateEntry(raw && typeof raw === 'object' ? { ...raw, guide: (raw as { guide?: unknown }).guide ?? name } : raw, newId, `entry ${i}: `)
    })
    this.checkGuide(name, entries)
    const g: Guide = { name, key: guideKey(name), entries: new Map(entries.map((e) => [e.id, e])), images: new Set() }
    rmSync(join(this.root, g.key), { recursive: true, force: true })
    this.save(g)
    this.addGuide(g)
    return entries
  }

  /** Deletes a guide, its entries and its images, locked or not. */
  deleteGuide(guide: string): Entry[] {
    const g = this.guides.get(guide)
    if (!g) throw new NotFoundError(`no guide "${guide}"`)
    rmSync(join(this.root, g.key), { recursive: true, force: true })
    this.guides.delete(guide)
    for (const id of g.entries.keys()) this.byId.delete(id)
    return [...g.entries.values()]
  }

  /** Stores one image of a guide (JPEG only). */
  putImage(guide: string, file: string, data: Buffer): void {
    const g = this.guides.get(guide)
    if (!g) throw new NotFoundError(`no guide "${guide}"`)
    if (!IMAGE_NAME_RE.test(file)) throw new ValidationError('an image name is a-z, 0-9 and -, ending in .jpg')
    if (data.length > MAX_IMAGE_BYTES) throw new ValidationError(`an image is at most ${MAX_IMAGE_BYTES} bytes`)
    if (data.length < 3 || data[0] !== 0xff || data[1] !== 0xd8 || data[2] !== 0xff) throw new ValidationError('the image is not a JPEG')
    const dir = join(this.root, g.key, 'images')
    mkdirSync(dir, { recursive: true })
    writeAtomic(join(dir, file), data)
    g.images.add(file)
  }

  // ---- helpers ----

  private unlocked(id: string): Entry {
    const e = this.get(id)
    if (!e) throw new NotFoundError(`no dive site ${id}`)
    if (e.locked) throw new ConflictError(`${e.name} is locked: only deleting its guide "${e.guide}" removes it`)
    return e
  }

  private inGuide(guide: string, id: string): Entry | undefined {
    const p = this.byId.get(id)
    return p && p.guide === guide ? p : undefined
  }

  childrenOf(id: string): Entry[] {
    return this.all().filter((e) => e.parentId === id)
  }

  private save(g: Guide): void {
    mkdirSync(join(this.root, g.key), { recursive: true })
    const f: GuideFile = { format: 1, guide: g.name, entries: [...g.entries.values()] }
    writeAtomic(join(this.root, g.key, ENTRIES_FILE), JSON.stringify(f, null, 1) + '\n')
  }
}

function checkParent(e: Entry, parent: Entry | undefined): void {
  if (!e.parentId) return
  if (!parent) throw new ValidationError(`${e.name}: parent ${e.parentId} is not an entry of guide "${e.guide}"`)
  if (e.kind === 'subSite' && parent.kind !== 'site') throw new ValidationError(`${e.name}: a sub-site's parent must be a site`)
  if (e.kind === 'mooring' && parent.kind === 'mooring') throw new ValidationError(`${e.name}: a mooring's parent must be a site or sub-site`)
}

function writeAtomic(path: string, data: string | Buffer): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, data)
  renameSync(tmp, path)
}

function fail(msg: string): never {
  throw new ValidationError(msg)
}
