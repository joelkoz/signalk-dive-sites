// signalk-dive-sites: a dive-site repository served as structured waypoints.
// The only module that touches the Signal K `app` object.

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { registerApi, type RouterLike } from './api'
import { openApi } from './openapi'
import { manifestProvider, symbolsProvider, templatesProvider, waypointsProvider } from './providers'
import { IMAGE_ROUTE, SYMBOL_ROUTE } from './routes'
import { Service } from './service'
import { loadSettings } from './settings'
import { Store } from './store'
import { symbolForFile, symbolsDir } from './symbols'
import { IMAGE_NAME_RE } from './model'

const PLUGIN_ID = 'signalk-dive-sites'
const CACHE_SECONDS = 24 * 3600

interface Request {
  params: Record<string, string>
}
interface Response {
  set(h: Record<string, string>): Response
  sendStatus(code: number): void
  send(body: string): void
  sendFile(path: string, options: { root: string; maxAge?: number }, cb?: (err?: Error) => void): void
}
type Handler = (req: Request, res: Response) => void

interface App {
  debug(msg: string): void
  error(msg: string): void
  getDataDirPath(): string
  handleMessage(id: string, msg: unknown, skVersion?: string): void
  get?(path: string, handler: Handler): void
  registerResourceProvider?(p: { type: string; methods: unknown }): void
  setPluginStatus?(msg: string): void
  setPluginError?(msg: string): void
}

function packageVersion(): string {
  try {
    return (JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8')) as { version: string }).version
  } catch {
    return '0.0.0'
  }
}

export = function diveSitesPlugin(app: App) {
  const version = packageVersion()
  const startedAt = new Date().toISOString()
  let svc: Service | undefined
  let providersRegistered = false
  let routesRegistered = false

  const running = () => !!svc

  const registerProviders = () => {
    if (providersRegistered) return
    if (typeof app.registerResourceProvider !== 'function') {
      app.error('this server has no resource provider API; nothing will be served')
      return
    }
    app.registerResourceProvider({ type: 'waypoints', methods: waypointsProvider(() => svc, app.error) })
    app.registerResourceProvider({ type: 'templates', methods: templatesProvider(running) })
    app.registerResourceProvider({ type: 'symbols', methods: symbolsProvider(running, version, startedAt) })
    app.registerResourceProvider({ type: 'plotterExtensions', methods: manifestProvider(PLUGIN_ID, version, running) })
    providersRegistered = true
  }

  // app.get routes outlive a plugin stop, so the handlers check `running()`.
  const registerRoutes = () => {
    if (routesRegistered || typeof app.get !== 'function') return
    routesRegistered = true
    app.get(`${SYMBOL_ROUTE}/:file`, (req, res) => {
      const def = running() ? symbolForFile(String(req.params.file)) : undefined
      if (!def) return void res.sendStatus(404)
      res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': `public, max-age=${CACHE_SECONDS}` })
      res.send(readFileSync(join(symbolsDir(), `${def.id}.svg`), 'utf8'))
    })
    app.get(`${IMAGE_ROUTE}/:guide/:file`, (req, res) => {
      const file = String(req.params.file)
      const root = svc && IMAGE_NAME_RE.test(file) ? svc.store.imageDir(String(req.params.guide)) : undefined
      if (!root || !existsSync(join(root, file))) return void res.sendStatus(404)
      res.sendFile(file, { root, maxAge: CACHE_SECONDS * 1000 }, (err) => {
        if (err) app.debug(`image ${req.params.guide}/${file}: ${err.message}`)
      })
    })
  }

  const showStatus = () => {
    if (!svc) return
    const gs = svc.status().guides
    app.setPluginStatus?.(
      gs.length
        ? gs.map((g) => `${g.guide}: ${g.sites} sites, ${g.subSites} sub-sites, ${g.moorings} moorings`).join(' · ')
        : 'No dive sites yet'
    )
  }

  return {
    id: PLUGIN_ID,
    name: 'Dive Sites',
    description: 'A dive-site repository: dive sites, sub-sites and moorings as structured waypoints.',

    schema: () => ({ type: 'object', properties: {} }),

    start() {
      const dir = app.getDataDirPath()
      const store = new Store(join(dir, 'guides'), app.error)
      const settingsPath = join(dir, 'settings.json')
      svc = new Service(store, loadSettings(settingsPath, app.error), {
        settingsPath,
        sendDelta: (values) => {
          app.handleMessage(PLUGIN_ID, { updates: [{ values }] }, 'v2')
          showStatus()
        },
        debug: app.debug
      })
      registerProviders()
      registerRoutes()
      showStatus()
      app.debug(`${store.all().length} entries, ${svc.servedPoints().length} served`)
    },

    stop() {
      svc = undefined
    },

    registerWithRouter(router: RouterLike) {
      registerApi(router, () => svc, app.error)
    },

    getOpenApi: () => openApi(version)
  }
}
