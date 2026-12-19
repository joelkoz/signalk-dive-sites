// The plugin's own API under /plugins/signalk-dive-sites/api/: the panel's
// settings, single dive sites, and whole guides (bulk submit and delete).
//
// Reads are open to read-only users and writes to read-write users on servers
// with `router.access()` (2.31+); older servers keep the default admin gate.

import { MAX_IMAGE_BYTES, ConflictError, NotFoundError, ValidationError } from './store'
import { ACCESS_MODES, USER_GUIDE } from './model'
import { DEFAULT_SETTINGS, MAX_DEPTH_M, validateSettings } from './settings'
import type { Service } from './service'
import { LEVELS, QUALITIES3, RATINGS3, SITE_KINDS } from './templates'

export interface Req {
  body?: unknown
  params: Record<string, string>
  headers: Record<string, string | string[] | undefined>
  on(event: 'data', cb: (chunk: Buffer) => void): unknown
  on(event: 'end' | 'error', cb: (e?: Error) => void): unknown
}
export interface Res {
  status(code: number): Res
  json(body: unknown): void
}
type Handler = (req: Req, res: Res) => void
interface Registrar {
  get(path: string, h: Handler): unknown
  put(path: string, h: Handler): unknown
  post(path: string, h: Handler): unknown
  delete(path: string, h: Handler): unknown
}
export interface RouterLike extends Registrar {
  access?: (level: 'readonly' | 'readwrite') => Registrar
}

function fail(res: Res, code: number, message: string): void {
  res.status(code).json({ state: 'FAILED', statusCode: code, message })
}

const statusOf = (e: unknown): number =>
  e instanceof ValidationError ? 400 : e instanceof NotFoundError ? 404 : e instanceof ConflictError ? 409 : 500

/**
 * The raw request body, up to `max` bytes. A larger one is read to its end and
 * dropped: closing the connection early would lose the error response.
 */
function readBody(req: Req, max: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size <= max) chunks.push(c)
      else chunks.length = 0
    })
    req.on('end', () => {
      if (size > max) reject(new ValidationError(`the upload is larger than ${max} bytes`))
      else resolve(Buffer.concat(chunks))
    })
    req.on('error', (e) => reject(e ?? new Error('upload failed')))
  })
}

export function registerApi(router: RouterLike, get: () => Service | undefined, error: (m: string) => void): void {
  const ro: Registrar = typeof router.access === 'function' ? router.access('readonly') : router
  const rw: Registrar = typeof router.access === 'function' ? router.access('readwrite') : router

  const withService =
    (fn: (svc: Service, req: Req, res: Res) => void | Promise<void>): Handler =>
    async (req, res) => {
      const svc = get()
      if (!svc) return fail(res, 503, 'The dive-site repository is not running')
      try {
        await fn(svc, req, res)
      } catch (e) {
        const code = statusOf(e)
        if (code === 500) error(`api: ${(e as Error).message}`)
        fail(res, code, (e as Error).message)
      }
    }

  ro.get('/api/status', withService((svc, _req, res) => res.json(svc.status())))

  ro.get(
    '/api/settings',
    withService((svc, _req, res) =>
      res.json({
        settings: svc.getSettings(),
        defaults: DEFAULT_SETTINGS,
        choices: {
          levels: LEVELS,
          kinds: SITE_KINDS,
          ratings: RATINGS3,
          qualities: QUALITIES3,
          accessModes: ACCESS_MODES,
          userGuide: USER_GUIDE,
          maxDepth: MAX_DEPTH_M
        }
      })
    )
  )

  rw.put(
    '/api/settings',
    withService((svc, req, res) => {
      const v = validateSettings(req.body)
      if (!v.ok) return fail(res, 400, v.error)
      const changed = svc.updateSettings(v.value)
      res.json({ settings: svc.getSettings(), changed, status: svc.status() })
    })
  )

  // ---- single dive sites ----

  // Every stored entry in brief: what a parent picker lists.
  ro.get(
    '/api/sites',
    withService((svc, _req, res) =>
      res.json({
        sites: svc.store.all().map((e) => ({ id: e.id, kind: e.kind, name: e.name, guide: e.guide, position: e.position }))
      })
    )
  )

  ro.get(
    '/api/sites/:id',
    withService((svc, req, res) => {
      const e = svc.store.get(req.params.id)
      if (!e) return fail(res, 404, `no dive site ${req.params.id}`)
      res.json({ entry: e, children: svc.store.childrenOf(e.id).length })
    })
  )

  rw.post(
    '/api/sites',
    withService((svc, req, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>
      res.status(201).json({ entry: svc.createEntry({ guide: USER_GUIDE, ...body }) })
    })
  )

  rw.put('/api/sites/:id', withService((svc, req, res) => res.json({ entry: svc.updateEntry(req.params.id, req.body) })))

  rw.delete('/api/sites/:id', withService((svc, req, res) => res.json({ entry: svc.deleteEntry(req.params.id) })))

  // ---- whole guides ----

  ro.get('/api/guides', withService((svc, _req, res) => res.json({ guides: svc.store.listGuides() })))

  rw.put(
    '/api/guides/:guide',
    withService((svc, req, res) => {
      const entries = svc.submitGuide(req.params.guide, req.body)
      res.status(201).json({ guide: req.params.guide, entries: entries.length })
    })
  )

  rw.delete(
    '/api/guides/:guide',
    withService((svc, req, res) => res.json({ guide: req.params.guide, entries: svc.deleteGuide(req.params.guide).length }))
  )

  rw.put(
    '/api/guides/:guide/images/:file',
    withService(async (svc, req, res) => {
      const type = String(req.headers['content-type'] ?? '')
      if (!/^image\/jpeg\b/i.test(type)) return fail(res, 415, 'send the image as Content-Type: image/jpeg')
      const data = await readBody(req, MAX_IMAGE_BYTES)
      svc.putImage(req.params.guide, req.params.file, data)
      res.json({ guide: req.params.guide, file: req.params.file, bytes: data.length })
    })
  )
}
