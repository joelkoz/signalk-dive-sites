# Agent Instructions

Before changing or debugging this repository, read in this order:

1. `README.md`: what the user sees. Keep it user-facing.
2. `REQUIREMENTS.md`: the authoritative spec and test plan.
3. The contracts this plugin implements, at their public homes:
   - Structured Resources RFC (templates, `type`, typed properties, views):
     SignalK/signalk-server#3407; waypoint profile: SignalK/signalk-server#3077.
   - Resource provider plugins and the v2 resources API: the Signal K server
     developer docs.
   - Plotter Extensions API (buttons, panels, actions, `map.pick`): the
     `docs/api/` folder of SignalK/freeboard-sk, and the
     `signalk-plotterext-bus` npm package.
   - Template view rendering and validation: the `signalk-template-views` npm
     package.

## What this plugin is

A Signal K server plugin that stores dive sites, sub-sites and mooring buoys
and serves them as structured waypoints, with three templates, four symbols,
the entries' images, a plotter-extension panel with context-menu actions that
also handle the host's Edit and Delete, and a REST API (the resources API for
single entries, the plugin's own API for whole guides). The package ships no
data.

## Repository layout

```
src/
  index.ts      Plugin entry: lifecycle, providers, public routes.
                The only module that touches the Signal K `app` object.
  model.ts      The entry type and its validation.
  store.ts      Guides on disk (data dir: guides/<key>/entries.json, images/);
                the cross-entry rules (ids, parents, locking).
  project.ts    Entries → waypoints, and a written waypoint → an entry.
  service.ts    Served set, every change and its live deltas, status.
  settings.ts   Show switches + query: validation, load/save, isServed().
  templates.ts  The three templates and their views.
  symbols.ts    Symbol definitions and resources.
  ids.ts        The v4 UUID pattern; new ids.
  query.ts      position/distance, bbox, limit.
  providers.ts  waypoints (writable), templates, symbols, the manifest.
  routes.ts     Public URL paths.
  api.ts        /plugins/signalk-dive-sites/api/*.
  openapi.ts    The OpenAPI definition of those routes.
web/            The panel (plain TypeScript + Vite): panel.html, index.html
                (the same page for the Webapps list) → public/.
assets/symbols/ Symbol SVGs (32×32): three chart markers and the button's flag.
assets/icon.png The App Store and Webapps icon, drawn from dive-flag.svg; the
                build copies it to public/assets/.
docs/screenshots/ App Store and README pictures. Sample sites only, never
                content from a published guide.
test/           node --test suites against plugin/ (coords against web/src).
plugin/, public/  Build output (gitignored, rebuilt by `prepare`).
```

## Build / test / run

```sh
npm install
npm run build      # tsc → plugin/, vite → public/
npm test           # build server, type-check web/, node --test
npm run dev        # vite dev server for web/ (proxies to a server on :3000)
```

Test against a dedicated Signal K dev server instance with a current
Freeboard-SK, never a production server.

## Loading data (writing a loader)

The plugin ships no data and has no importer for any outside source. Data
sets reach it through its API, from a loader script that runs outside the
plugin. When a user asks for help loading their own sites (a GPX file, a
spreadsheet, a guide they own), write that script against these endpoints.
Don't add a source-specific importer to the plugin.

**Sign in.** Writes need a read/write user. Get a token, then send it as
`Authorization: Bearer <token>`:

```sh
curl -s -X POST http://<server>:3000/signalk/v1/auth/login \
  -H 'Content-Type: application/json' -d '{"username":"…","password":"…"}'
# → {"token":"…"}
```

On a server with security off, no token is needed.

**Load or refresh a data set** (a "guide"). Under
`/plugins/signalk-dive-sites/api/`, with `<guide>` URL-encoded:

1. `DELETE /guides/<guide>`. A 404 on the first run is fine.
2. `PUT /guides/<guide>` with a JSON array of entries
   (`Content-Type: application/json`) → 201. The array is validated as a whole
   and stored all or nothing. A guide that exists is refused (409), so delete
   it first.
3. For each image the entries list: `PUT /guides/<guide>/images/<file>.jpg`
   with the raw JPEG body and `Content-Type: image/jpeg`. The guide must exist
   first. An image shows on its waypoints once it's stored.

`GET /guides` lists the guides with their counts. Single entries use
`POST /sites`, `PUT /sites/<id>` and `DELETE /sites/<id>`, or the Signal K
resources API (`/signalk/v2/api/resources/waypoints/<id>`; add
`?provider=signalk-dive-sites` to create). The full API is
REQUIREMENTS §7 P4. The server's Admin UI shows its OpenAPI definition from
the **OpenApi** menu item (as JSON:
`/skServer/openapi/plugins/signalk-dive-sites`).

**Entries** (REQUIREMENTS §2.1; value lists in `src/templates.ts`):

- `name` and `position` (`[longitude, latitude]`) are required. `kind` is
  `site` (default), `subSite` or `mooring`. A sub-site's or mooring's
  `parentId` names an entry in the same submission or in another stored guide.
  Entries of other guides (a user's moorings) may name yours as their parent:
  deleting and re-submitting your guide with the same ids keeps those links.
  Depths and distances are metres.
- `guide` may be left out (it is the URL's), or must equal it.
- Set `locked: true` on data that is only ever replaced as a whole. Users
  then can't edit or delete its entries one at a time, only the whole guide.
- `reference` is free text shown in the waypoint's facts table: use it for a page
  number or for the source's attribution.
- Unknown fields are dropped. Limits: text 200 characters, Markdown 20,000;
  5,000 entries a guide; images `[a-z0-9-]+.jpg`, JPEG, at most 5 MB.
- Errors: 400 invalid (the message names the entry and field), 409 conflict
  (an id another guide holds, a guide that exists), 415 wrong image type.

**Ids must be version 4 UUIDs and stable.** Saved routes, notes and
destinations refer to a site by id, so a refresh must submit the same ids.
Never generate random ids per run. Derive each from the source's own key for
the site, hashed into v4 shape:

```js
const { createHash } = require('node:crypto')
// NAMESPACE is fixed for the data set: changing it changes every id.
function stableId(NAMESPACE, key) {
  const b = createHash('sha256').update(`${NAMESPACE}:${key}`).digest().subarray(0, 16)
  b[6] = (b[6] & 0x0f) | 0x40 // version 4
  b[8] = (b[8] & 0x3f) | 0x80 // variant 10xx
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
```

**Only load data the user has the right to use.** Respect the source's
licence and terms of use: no scraping against them or against its
robots.txt. Credit it in `reference` where its licence asks. Dive-site
positions are navigation targets, so check them: approximate or guessed
positions can be kilometres off. One rejected source had sites rounded to an
exact half-minute, some of them on land.

## Engineering rules

- **Waypoint ids never change.** An entry's id is stored, never derived; saved
  routes, notes and destinations refer to it. Ids are version 4 UUIDs (Signal
  K accepts only v4 in resource `href`s).
- **Symbol UUIDs never change.** Neither do the template ids
  (`divesite:site`, `divesite:subSite`, `divesite:mooring`) or the action ids.
- **The package ships no data.** No dive sites, images or importers. Data
  arrives through the API.
- **The store is the only writer** of the data directory, and every rule that
  spans entries lives there. Writes are atomic.
- **Every change goes through `Service`,** so its deltas are sent.
- **A waypoint is `readOnly` exactly when its entry is locked.** Don't serve
  unlocked ones read-only to keep a host's editor away: the `handles` actions
  do that, and a host never runs a handler on a read-only resource.
- **A route change is an OpenAPI change:** update `src/openapi.ts` with
  `src/api.ts`. The tests compare them. Take values and limits from the code's
  constants, never retyped.
- **Template rules** (RFC #3407): every field `readOnly: true`; never
  `additionalProperties: false`; no reserved names; `x-sk-category` only on
  numbers, in metres. Every property a waypoint carries is declared by its
  template (a test checks it).
- **Views:** every newline in view text starts content; views validate with
  `signalk-template-views` without warnings (a test checks it).
- **Public routes serve only what they must:** known symbols, stored guide
  keys, `[a-z0-9-]+.jpg` names. Keep the path-traversal tests.
- **Settings are the user's choices:** never drop or reset them. A new key must
  be optional; loading stays tolerant (REQUIREMENTS §7 P2).
- **What is served is server-wide** (REQUIREMENTS §7). Don't add per-device
  display filters without the maintainer's decision.
- **No runtime dependencies.**
- **Logging:** `app.debug` for expected conditions, `app.error` for unexpected
  ones.
- **Docs stay standalone:** cite specs by their public home, never a path on a
  developer's machine.
