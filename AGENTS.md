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
and serves them as read-only structured waypoints, with three templates, four
symbols, the entries' images, a plotter-extension panel with context-menu
actions, and a REST API (the resources API for single entries, the plugin's
own API for whole guides). The package ships no data.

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
web/            The panel (plain TypeScript + Vite): panel.html, index.html
                (the same page for the Webapps list) → public/.
assets/symbols/ Symbol SVGs (32×32): three chart markers and the button's flag.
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
