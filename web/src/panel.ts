// The plotter-extension panel: what the server serves (Show switches and the
// dive-site query), adding, editing and deleting dive sites, and the guides
// (sources) the repository holds. Changes apply to every device on the server.

import { connectExtension, type ActionInvocation, type ExtensionClient, type MapPickedEvent } from 'signalk-plotterext-bus/extension'

import { formatLat, formatLon, parseCoord } from './coords'
import './theme.css'
import './panel.css'

const API = '/plugins/signalk-dive-sites/api'
const FT = 0.3048

type Kind = 'site' | 'subSite' | 'mooring'
type Activity = 'any' | 'dive' | 'snorkel'

interface Settings {
  show: { sites: boolean; subSites: boolean; moorings: boolean }
  query: { activity: Activity; levels: string[]; kinds: string[]; minDepth: number | null; maxDepth: number | null }
}
interface Choices {
  levels: string[]
  kinds: string[]
  ratings: string[]
  qualities: string[]
  accessModes: string[]
  userGuide: string
  maxDepth: number
}
interface GuideInfo {
  guide: string
  sites: number
  subSites: number
  moorings: number
  locked: number
  images: number
}
interface Status {
  guides: GuideInfo[]
  total: Record<Kind, number>
  served: Record<Kind, number>
  queryActive: boolean
}
/** A stored entry, as the API returns it. */
type Entry = Record<string, unknown> & { id: string; kind: Kind; name: string; guide: string; locked: boolean; position: [number, number] }

type View =
  | { name: 'main' }
  /** `entry` is the stored one when editing; `draft` holds what the form shows. */
  | { name: 'form'; entry?: Entry; draft: Record<string, unknown>; lat: string; lon: string; fromBoat?: boolean }
  | { name: 'deleteSite'; entry: Entry; children: number }
  | { name: 'deleteGuide'; guide: GuideInfo }

const state: {
  settings?: Settings
  defaults?: Settings
  choices?: Choices
  status?: Status
  writable: boolean
  depthUnit: 'm' | 'foot'
  error?: string
  saving: boolean
  view: View
  client?: ExtensionClient
  pickId?: string
} = { writable: false, depthUnit: 'm', saving: false, view: { name: 'main' } }

const root = document.getElementById('root')!

// ---- server ----

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    credentials: 'include',
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }
  })
  const body = (await res.json().catch(() => ({}))) as { message?: string }
  if (!res.ok) throw new Error(body.message ?? `${res.status} ${res.statusText}`)
  return body as T
}

async function canWrite(): Promise<boolean> {
  try {
    const s = (await (await fetch('/skServer/loginStatus', { credentials: 'include' })).json()) as {
      status?: string
      userLevel?: string
      authenticationRequired?: boolean
    }
    if (s.authenticationRequired === false) return true
    return s.status === 'loggedIn' && (s.userLevel === 'admin' || s.userLevel === 'readwrite')
  } catch {
    return false
  }
}

/** The vessel's position, [lon, lat], when the server has one. */
async function vesselPosition(): Promise<[number, number] | undefined> {
  try {
    const r = await fetch('/signalk/v1/api/vessels/self/navigation/position', { credentials: 'include' })
    if (!r.ok) return undefined
    const p = (await r.json()) as { value?: { latitude?: number; longitude?: number } }
    const { latitude, longitude } = p.value ?? {}
    return typeof latitude === 'number' && typeof longitude === 'number' ? [longitude, latitude] : undefined
  } catch {
    return undefined
  }
}

async function load(): Promise<void> {
  try {
    const r = await call<{ settings: Settings; defaults: Settings; choices: Choices }>('/settings')
    state.settings = r.settings
    state.defaults = r.defaults
    state.choices = r.choices
    state.status = await call<Status>('/status')
    state.error = undefined
  } catch (e) {
    state.error = (e as Error).message
  }
  render()
}

/** Runs a write, shows its error if it fails, and reloads the status. */
async function write(fn: () => Promise<void>): Promise<boolean> {
  state.saving = true
  render()
  try {
    await fn()
    state.error = undefined
    state.status = await call<Status>('/status')
    return true
  } catch (e) {
    state.error = (e as Error).message
    return false
  } finally {
    state.saving = false
    render()
  }
}

async function save(next: Settings): Promise<void> {
  const prev = state.settings
  state.settings = next
  const ok = await write(async () => {
    const r = await call<{ settings: Settings }>('/settings', { method: 'PUT', body: JSON.stringify(next) })
    state.settings = r.settings
  })
  if (!ok) {
    state.settings = prev
    render()
  }
}

const update = (fn: (s: Settings) => void) => {
  if (!state.settings) return
  const next = structuredClone(state.settings)
  fn(next)
  void save(next)
}

// ---- depth units ----

const unitLabel = () => (state.depthUnit === 'foot' ? 'ft' : 'm')
const toDisplay = (m: number | null | undefined) =>
  m === null || m === undefined ? '' : state.depthUnit === 'foot' ? String(Math.round(m / FT)) : String(Math.round(m * 10) / 10)
function toMetres(text: string): number | null | undefined {
  const t = text.trim()
  if (!t) return null
  const n = Number(t)
  if (!Number.isFinite(n) || n < 0) return undefined
  return state.depthUnit === 'foot' ? Math.round(n * FT * 1000) / 1000 : n
}

// ---- views ----

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const SHOW: [key: keyof Settings['show'], kind: Kind, label: string][] = [
  ['sites', 'site', 'Dive sites'],
  ['moorings', 'mooring', 'Dive moorings'],
  ['subSites', 'subSite', 'Sub-sites']
]
const KIND_LABEL: Record<Kind, string> = { site: 'dive site', subSite: 'sub-site', mooring: 'mooring' }

function chips(group: string, values: string[], selected: string[], anyLabel = 'Any'): string {
  const dis = state.writable ? '' : ' disabled'
  return (
    `<div class="chips" role="group">` +
    `<button data-group="${group}" data-value="" aria-pressed="${selected.length === 0}"${dis}>${anyLabel}</button>` +
    values
      .map((v) => `<button data-group="${group}" data-value="${esc(v)}" aria-pressed="${selected.includes(v)}"${dis}>${esc(v)}</button>`)
      .join('') +
    `</div>`
  )
}

const entries = (n: number) => `${n} ${n === 1 ? 'entry' : 'entries'}`

const errorLine = () => (state.error ? `<div class="error small">${esc(state.error)}</div>` : '')

function render(): void {
  const s = state.settings
  const st = state.status
  if (!s || !st || !state.choices) {
    root.innerHTML = state.error ? errorLine() : '<span class="muted">Loading…</span>'
    return
  }
  const v = state.view
  if (v.name === 'form') return renderForm(v, state.choices)
  if (v.name === 'deleteSite') return renderDeleteSite(v)
  if (v.name === 'deleteGuide') return renderDeleteGuide(v)
  renderMain(s, st, state.choices)
}

function renderMain(s: Settings, st: Status, choices: Choices): void {
  const q = s.query
  const dis = state.writable ? '' : ' disabled'
  const shown = `Showing ${st.served.site} sites, ${st.served.mooring} moorings, ${st.served.subSite} sub-sites`
  root.innerHTML = `
    <div class="summary">${shown}</div>
    <div class="muted small">For every screen on this server.
      ${state.writable ? '' : 'Read/write access is needed to change these.'}</div>
    ${errorLine()}
    <div class="actions"><button class="primary" data-add${dis}>Add dive site</button></div>

    <h3>Show on the chart</h3>
    <ul class="rows">
      ${SHOW.map(
        ([key, kind, label]) => `<li>
          <span class="name">${label}</span>
          <span class="muted small count">${st.served[kind]} of ${st.total[kind]}</span>
          <label class="switch"><input type="checkbox" data-show="${key}" aria-label="${label}"
            ${s.show[key] ? 'checked' : ''}${dis}><span></span></label>
        </li>`
      ).join('')}
    </ul>

    <h3>Dive-site query</h3>
    <div class="muted small">Narrows sites, sub-sites and their moorings alike.</div>
    <div class="label">Activity</div>
    <div class="chips" role="group">
      ${(['any', 'dive', 'snorkel'] as const)
        .map((a) => `<button data-activity="${a}" aria-pressed="${q.activity === a}"${dis}>${{ any: 'Any', dive: 'Dive sites', snorkel: 'Snorkel sites' }[a]}</button>`)
        .join('')}
    </div>
    <div class="label">Level</div>
    ${chips('levels', choices.levels, q.levels)}
    <div class="label">Kind</div>
    ${chips('kinds', choices.kinds, q.kinds)}
    <div class="label">Bottom depth (${unitLabel()})</div>
    <div class="depth">
      <input type="number" min="0" inputmode="decimal" placeholder="min" data-depth="minDepth" value="${toDisplay(q.minDepth)}"${dis}>
      <span>to</span>
      <input type="number" min="0" inputmode="decimal" placeholder="max" data-depth="maxDepth" value="${toDisplay(q.maxDepth)}"${dis}>
    </div>
    ${q.minDepth !== null || q.maxDepth !== null ? '<div class="muted small">Sites with no depth are hidden while a depth is set.</div>' : ''}

    <div class="footer">
      <span class="muted small">${state.saving ? 'Saving…' : st.queryActive ? 'Query on' : ''}</span>
      <button data-reset${dis}>Reset to defaults</button>
    </div>

    <h3>Sources</h3>
    ${
      st.guides.length
        ? `<ul class="rows">${st.guides
            .map(
              (g, i) => `<li>
          <span class="name">${esc(g.guide)}</span>
          <span class="muted small count">${entries(g.sites + g.subSites + g.moorings)}${g.locked ? ' · locked' : ''}</span>
          <button class="small" data-delete-guide="${i}"${dis}>Delete</button>
        </li>`
            )
            .join('')}</ul>`
        : '<div class="muted small">No dive sites yet. Add one, or load a data set through the API.</div>'
    }`
}

function select(name: string, values: string[], current: unknown, none = '—'): string {
  return `<select name="${name}"><option value="">${none}</option>${values
    .map((x) => `<option value="${esc(x)}"${x === current ? ' selected' : ''}>${esc(x)}</option>`)
    .join('')}</select>`
}

function renderForm(v: Extract<View, { name: 'form' }>, c: Choices): void {
  const e = v.draft
  const kind = (e.kind ?? 'site') as Kind
  const val = (k: string) => (e[k] === undefined ? '' : esc(String(e[k])))
  const canPick = !!state.client?.hasCapability('map.pick')
  const siteFields =
    kind === 'mooring'
      ? ''
      : `
    <div class="grid">
      <label>Kind ${select('siteKind', c.kinds, e?.siteKind)}</label>
      <label>Level ${select('level', c.levels, e?.level)}</label>
      <label>Bottom depth (${unitLabel()})
        <input name="bottomDepth" type="number" min="0" inputmode="decimal" value="${toDisplay(e?.bottomDepth as number | undefined)}"></label>
      <label>Access ${select('accessMode', c.accessModes, e?.accessMode)}</label>
    </div>
    <div class="checks">
      <label><input type="checkbox" name="scuba"${e?.scuba ? ' checked' : ''}> Scuba</label>
      <label><input type="checkbox" name="snorkeling"${e?.snorkeling ? ' checked' : ''}> Snorkeling</label>
    </div>
    <div class="grid">
      <label>Difficulty ${select('difficulty', c.ratings, e?.difficulty)}</label>
      <label>Current ${select('current', c.ratings, e?.current)}</label>
      <label>Reef ${select('reef', c.qualities, e?.reef)}</label>
      <label>Fauna ${select('fauna', c.qualities, e?.fauna)}</label>
    </div>
    <label class="wide">Area <input name="area" value="${val('area')}" maxlength="200"></label>`
  root.innerHTML = `
    <h3>${v.entry ? `Edit ${KIND_LABEL[kind]}` : 'Add dive site'}</h3>
    ${v.entry && v.entry.guide !== c.userGuide ? `<div class="muted small">From ${esc(v.entry.guide)}.</div>` : ''}
    ${errorLine()}
    <form data-form novalidate>
      <label class="wide">Name <input name="name" value="${val('name')}" maxlength="200" required></label>
      <div class="grid">
        <label>Latitude <input name="lat" value="${esc(v.lat)}" placeholder="24° 32.123′ N" required></label>
        <label>Longitude <input name="lon" value="${esc(v.lon)}" placeholder="81° 24.567′ W" required></label>
      </div>
      <div class="muted small">Degrees, degrees and minutes, or degrees, minutes and seconds.${v.fromBoat ? ' Starts at the boat’s position.' : ''}</div>
      ${canPick ? '<div class="actions"><button type="button" data-pick>Pick on chart</button></div>' : ''}
      ${siteFields}
      <label class="wide">Description <textarea name="description" rows="4">${val('description')}</textarea></label>
      <div class="footer">
        <button type="button" data-cancel>Cancel</button>
        <button type="submit" class="primary"${state.saving || !state.writable ? ' disabled' : ''}>${state.saving ? 'Saving…' : 'Save'}</button>
      </div>
    </form>`
}

function renderDeleteSite(v: Extract<View, { name: 'deleteSite' }>): void {
  const e = v.entry
  root.innerHTML = `
    <h3>Delete ${KIND_LABEL[e.kind]}</h3>
    ${errorLine()}
    ${
      v.children
        ? `<p><b>${esc(e.name)}</b> still has ${v.children} sub-site(s) or mooring(s). Delete those first.</p>
           <div class="footer"><span></span><button data-cancel>Close</button></div>`
        : `<p>Delete <b>${esc(e.name)}</b>? This can't be undone.</p>
           <div class="footer"><button data-cancel>Cancel</button>
             <button class="danger" data-confirm-site${state.writable ? '' : ' disabled'}>Delete</button></div>`
    }`
}

function renderDeleteGuide(v: Extract<View, { name: 'deleteGuide' }>): void {
  const g = v.guide
  const n = g.sites + g.subSites + g.moorings
  root.innerHTML = `
    <h3>Delete a source</h3>
    ${errorLine()}
    <p>Delete <b>${esc(g.guide)}</b>: ${n === 1 ? 'its one entry' : `all ${n} of its entries`}${g.images ? ` and ${g.images} image(s)` : ''}${g.locked ? ', locked ones included' : ''}? This can't be undone.</p>
    <div class="footer"><button data-cancel>Cancel</button>
      <button class="danger" data-confirm-guide${state.writable ? '' : ' disabled'}>Delete</button></div>`
}

// ---- opening views ----

function go(view: View): void {
  state.view = view
  state.error = undefined
  render()
  root.scrollTop = 0
}

async function openAdd(at?: [number, number]): Promise<void> {
  const pos = at ?? (await vesselPosition())
  go({ name: 'form', draft: { kind: 'site' }, lat: pos ? formatLat(pos[1]) : '', lon: pos ? formatLon(pos[0]) : '', fromBoat: !at && !!pos })
}

async function fetchEntry(id: string): Promise<{ entry: Entry; children: number } | undefined> {
  try {
    return await call<{ entry: Entry; children: number }>(`/sites/${encodeURIComponent(id)}`)
  } catch (e) {
    go({ name: 'main' })
    state.error = (e as Error).message
    render()
    return undefined
  }
}

async function openEdit(id: string): Promise<void> {
  const r = await fetchEntry(id)
  if (r) go({ name: 'form', entry: r.entry, draft: { ...r.entry }, lat: formatLat(r.entry.position[1]), lon: formatLon(r.entry.position[0]) })
}

async function openDelete(id: string): Promise<void> {
  const r = await fetchEntry(id)
  if (r) go({ name: 'deleteSite', entry: r.entry, children: r.children })
}

// ---- the form ----

const TEXT_FIELDS = ['siteKind', 'level', 'accessMode', 'difficulty', 'current', 'reef', 'fauna', 'area', 'description'] as const

/** The entry the form describes, or an error message. */
function readForm(form: HTMLFormElement, v: Extract<View, { name: 'form' }>): Record<string, unknown> | string {
  const f = new FormData(form)
  const str = (k: string) => String(f.get(k) ?? '').trim()
  const name = str('name')
  if (!name) return 'Enter a name'
  const lat = parseCoord(str('lat'), 'lat')
  const lon = parseCoord(str('lon'), 'lon')
  if (lat === undefined) return 'Enter a latitude, such as 24° 32.123′ N'
  if (lon === undefined) return 'Enter a longitude, such as 81° 24.567′ W'
  // Start from the draft (the stored entry when editing) so fields the form doesn't show are kept.
  const out: Record<string, unknown> = { ...v.draft, name, position: [lon, lat] }
  if (out.kind === 'mooring') {
    out.description = str('description') || undefined
    return out
  }
  for (const k of TEXT_FIELDS) out[k] = str(k) || undefined
  out.scuba = f.get('scuba') === 'on'
  out.snorkeling = f.get('snorkeling') === 'on'
  const d = toMetres(str('bottomDepth'))
  if (d === undefined) return 'Enter a depth of 0 or more, or leave it empty'
  out.bottomDepth = d ?? undefined
  return out
}

async function submitForm(form: HTMLFormElement): Promise<void> {
  const v = state.view
  if (v.name !== 'form') return
  // keep what was typed if the save fails
  v.lat = String(new FormData(form).get('lat') ?? '')
  v.lon = String(new FormData(form).get('lon') ?? '')
  const out = readForm(form, v)
  if (typeof out === 'string') {
    state.error = out
    render()
    return
  }
  const ok = await write(async () => {
    if (v.entry) await call(`/sites/${encodeURIComponent(v.entry.id)}`, { method: 'PUT', body: JSON.stringify(out) })
    else await call('/sites', { method: 'POST', body: JSON.stringify(out) })
  })
  if (ok) go({ name: 'main' })
  else if (state.view === v) {
    v.draft = out
    render()
  }
}

// ---- events ----

root.addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement
  if (t.dataset.show) {
    const key = t.dataset.show as keyof Settings['show']
    update((s) => (s.show[key] = t.checked))
  } else if (t.dataset.depth) {
    const key = t.dataset.depth as 'minDepth' | 'maxDepth'
    const m = toMetres(t.value)
    if (m === undefined) {
      state.error = 'Enter a depth of 0 or more, or leave it empty'
      render()
      return
    }
    update((s) => (s.query[key] = m))
  }
})

root.addEventListener('submit', (e) => {
  e.preventDefault()
  void submitForm(e.target as HTMLFormElement)
})

root.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button')
  if (!b || b.disabled) return
  const d = b.dataset
  if (d.activity) {
    update((s) => (s.query.activity = d.activity as Activity))
  } else if (d.group) {
    const group = d.group as 'levels' | 'kinds'
    const v = d.value ?? ''
    update((s) => {
      const list = s.query[group]
      s.query[group] = v === '' ? [] : list.includes(v) ? list.filter((x) => x !== v) : [...list, v]
    })
  } else if ('reset' in d && state.defaults) {
    void save(structuredClone(state.defaults))
  } else if ('add' in d) {
    void openAdd()
  } else if ('cancel' in d) {
    void cancelPick()
    go({ name: 'main' })
  } else if ('pick' in d) {
    void startPick(b.closest('form'))
  } else if (d.deleteGuide !== undefined && state.status) {
    const g = state.status.guides[Number(d.deleteGuide)]
    if (g) go({ name: 'deleteGuide', guide: g })
  } else if ('confirmSite' in d && state.view.name === 'deleteSite') {
    const id = state.view.entry.id
    void write(() => call(`/sites/${encodeURIComponent(id)}`, { method: 'DELETE' })).then((ok) => ok && go({ name: 'main' }))
  } else if ('confirmGuide' in d && state.view.name === 'deleteGuide') {
    const g = state.view.guide.guide
    void write(() => call(`/guides/${encodeURIComponent(g)}`, { method: 'DELETE' })).then((ok) => ok && go({ name: 'main' }))
  }
})

// ---- picking on the chart ----

async function startPick(form: HTMLFormElement | null): Promise<void> {
  const c = state.client
  const v = state.view
  if (!c || v.name !== 'form') return
  if (form) {
    // keep what was typed while the user picks
    const f = new FormData(form)
    const kept = readForm(form, v)
    if (typeof kept !== 'string') v.draft = kept
    v.lat = String(f.get('lat') ?? '')
    v.lon = String(f.get('lon') ?? '')
  }
  try {
    const r = (await c.call('map.pick', { prompt: 'Tap the dive site' })) as { pickId: string }
    state.pickId = r.pickId
  } catch (e) {
    state.error = (e as Error).message
    render()
  }
}

async function cancelPick(): Promise<void> {
  if (!state.client || !state.pickId) return
  const pickId = state.pickId
  state.pickId = undefined
  await state.client.call('map.cancelPick', { pickId }).catch(() => undefined)
}

function onPicked(p: MapPickedEvent): void {
  if (p.pickId !== state.pickId) return
  state.pickId = undefined
  const v = state.view
  if (p.cancelled || v.name !== 'form') return
  const [lon, lat] = p.target.position
  v.lat = formatLat(lat)
  v.lon = formatLon(lon)
  v.fromBoat = false
  render()
}

// ---- host ----

function onInvocation(inv: ActionInvocation): void {
  const t = inv.target as { kind: string; position: [number, number]; id?: string }
  if (inv.actionId === 'divesite-add') void openAdd(t.position)
  else if (inv.actionId === 'divesite-edit' && t.id) void openEdit(t.id)
  else if (inv.actionId === 'divesite-delete' && t.id) void openDelete(t.id)
}

async function connectHost(timeoutMs = 4000): Promise<ExtensionClient | undefined> {
  if (window.parent === window) return undefined
  try {
    return await Promise.race([
      connectExtension(),
      new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs))
    ])
  } catch {
    return undefined
  }
}

async function followHost(c: ExtensionClient): Promise<void> {
  const html = document.documentElement
  try {
    if (c.hasCapability('display')) {
      const apply = (d: { panelOpacity: number | null; colorScheme: string }) => {
        html.style.colorScheme = d.colorScheme
        if (d.panelOpacity !== null) html.style.setProperty('--card-alpha', `${Math.round(d.panelOpacity * 100)}%`)
      }
      await c.subscribe(['display.changed'], (_n, d) => apply(d as Parameters<typeof apply>[0]))
      apply(await c.display.get())
    }
    if (c.hasCapability('nightMode')) {
      const apply = (n: { enabled: boolean }) => html.classList.toggle('night', n.enabled)
      await c.subscribe(['nightMode.changed'], (_n, n) => apply(n as { enabled: boolean }))
      apply(await c.nightMode.get())
    }
    if (c.hasCapability('units')) {
      const r = (await c.call('units.get')) as { units?: { depth?: string } }
      state.depthUnit = r.units?.depth === 'foot' ? 'foot' : 'm'
    }
    if (c.hasCapability('panels.state')) {
      // Counts change when another screen changes the settings: refresh on open.
      const self = c.context.id
      await c.subscribe(['panel.state'], (_n, p) => {
        const ps = p as { panel: string; visible: boolean }
        if (ps.panel === self && ps.visible && state.view.name === 'main') void load()
      })
    }
  } catch {
    // The host's look and units are niceties; keep our own on failure.
  }
}

async function listenToHost(c: ExtensionClient): Promise<void> {
  try {
    if (c.hasCapability('map.pick')) await c.subscribe(['map.picked'], (_n, p) => onPicked(p as MapPickedEvent))
    if (c.hasCapability('actions')) {
      await c.subscribe(['action.invoked'], (_n, inv) => onInvocation(inv as ActionInvocation))
      if (c.context.invocation) onInvocation(c.context.invocation)
    }
  } catch (e) {
    state.error = (e as Error).message
    render()
  }
}

void (async () => {
  state.writable = await canWrite()
  await load()
  const c = await connectHost()
  if (c) {
    state.client = c
    await followHost(c)
    render()
    await listenToHost(c)
  }
})()
