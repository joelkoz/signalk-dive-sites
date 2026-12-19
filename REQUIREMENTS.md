# Requirements: signalk-dive-sites

The authoritative implementation spec and test plan. Where this file and the
code disagree, one of them is a bug.

## 1. Purpose and scope

A **dive-site repository** for a Signal K server. It stores dive sites, their
named sub-sites and their mooring buoys, and serves them as
**structured waypoints** (Structured Resources RFC, SignalK/signalk-server#3407;
waypoint profile, SignalK/signalk-server#3077), with custom chart symbols and
the entries' images.

Entries are added, edited and deleted:

- through the plugin's panel and the chart's context menu (a plotter
  extension);
- through the Signal K resources API, for single entries;
- through the plugin's own API, which also takes whole data sets ("guides")
  in bulk.

The package ships no data. Out of scope: per-device display filters (what is
served is server-wide, §7), and sharing between servers.

## 2. Data model

### 2.1 Entries

One **entry** per waypoint (`src/model.ts`). Positions are `[lon, lat]`;
depths and distances are metres.

| Field | Notes |
| --- | --- |
| `id` | A version 4 UUID. Optional on create (one is made); stored lower case. |
| `kind` | `site` (default), `subSite` or `mooring`. |
| `parentId` | Required for a sub-site (its parent is a site) and a mooring (a site or sub-site); never on a site. The parent may be in any guide, so a user's mooring can belong to a site of a loaded data set. |
| `guide` | The source: the name of the data set. Required. Sites a user adds get `User supplied`. |
| `locked` | Optional; `false` when omitted. |
| `name`, `position` | Required. |
| `description` | Markdown; the waypoint's own description. |
| `siteKind`, `snorkeling`, `scuba`, `level`, `bottomDepth` | The query fields. Optional. Ignored on a mooring, which takes its parent's. |
| `area`, `siteType`, `difficulty`, `current`, `depthRating`, `reef`, `fauna`, `accessMode`, `accessFrom`, `accessDistance`, `reference`, `guideText`, `images` | Sites and sub-sites; optional. `reference` is free text such as "page 42". `images` lists file names of the guide's images, in display order. |

Validation rejects an entry with a wrong type, an enum value outside its list,
a depth outside 0–1000 m, a position out of range, text over 200 characters
(Markdown over 20,000), a guide name with leading or trailing spaces, or an
image name that isn't `[a-z0-9-]+.jpg`. Unknown members are dropped.

### 2.2 Guides and locking

- **G1** A guide is every entry with one `guide` value. It is stored as one
  folder under the plugin's data directory, `guides/<key>/`, holding
  `entries.json` (`{ format: 1, guide, entries }`) and `images/`. The key is a
  slug of the name plus 8 hex digits of its SHA-256, so names that slug alike
  don't collide. Writes are atomic (temporary file, then rename).
- **G2** Ids are unique across the repository.
- **G3** A **locked** entry refuses a single update or delete, from the panel
  and from both APIs. Only deleting its whole guide removes it. Locking is a
  guard against mistakes, not security: writes need the server's read/write
  access, and anyone with it can delete a guide.
- **G4** Re-importing a data set is: delete its guide, then submit it again
  with the same ids. Saved routes, notes and destinations keep resolving.
- **G5** A submission is validated as a whole (ids, guide names, parents) and
  stored all or nothing. Submitting a guide that exists is refused. A parent
  is in the submission or in another stored guide.
- **G6** An update replaces the entry. It may not move the entry to another
  guide, make a site with children a mooring, or make a site with sub-sites a
  sub-site, or make an entry its own parent. Deleting an entry that is still
  a parent is refused.
- **G7** A guide folder that fails to load is logged and skipped. Adding an
  entry to a guide that is on disk but didn't load is refused, so it is never
  overwritten. Loading checks only parents within the guide's own entries.
- **G8** Deleting a guide is never refused because entries of other guides
  name its entries as parents. Those entries keep the parent's id and are
  served without the parent (no `site`/`siteId`, no `parentSite`/
  `parentSiteId`) until a guide holding that id is submitted again (G4), which
  links them again. A guide re-submitted with that id as a kind that doesn't
  fit (a mooring under a mooring) is accepted, and the entry stays unlinked.
  Such an entry can still be updated with the same `parentId` and kind;
  changing either requires a stored parent that fits. A guide whose parent is
  missing still loads. `GET /status` counts these entries per guide as
  `dependents`.

## 3. Waypoints

- **W1** One waypoint per entry; its id is the entry's id.
- **W2** `type` = the template id for the kind; `feature.properties.skIcon` =
  the same id, which is also the symbol's alias; `readOnly` = the entry's
  `locked`. An unlocked waypoint is edited and deleted through this plugin's
  handlers (P5); a host keeps Move and saves it through the resources API
  (S2), which keeps the fields it doesn't change.
- **W3** Every waypoint carries `guide` and `locked` (always, `true` or
  `false`) and the query fields it has. A site or sub-site also carries its own
  fields, `moorings` (the count of moorings whose parent it is, when any), and
  `image1`/`image2`: URLs of the first two of its images that are stored. A
  sub-site carries `parentSite` and `parentSiteId`. A mooring's `name` is its
  label, and it carries `mooring`, `site` and `siteId` and its parent's query
  fields.
- **W4** Only fields with a value are set.
- **W5** A waypoint written through the resources API maps back to an entry:
  the kind from `type`, the parent from `parentSiteId` or `siteId`, the fields
  from the properties; derived fields are ignored and the stored images kept.
  A new id with no `guide` goes to `User supplied`.

## 4. Templates

Three templates: `divesite:site`, `divesite:subSite`, `divesite:mooring`.
Every field `readOnly: true`, so a host's own waypoint editor, where one still
opens (a host without `actions.handlers`), can't change them; edits go through
this plugin's form, and the provider enforces its rules on any write (S2).
`userCreatable: false` (hosts don't create them from their own dialog); `includeDescription: true`; never `additionalProperties: false`;
no reserved names; `x-sk-category` only on numbers, in metres.

| Field | Type | Templates |
| --- | --- | --- |
| guide | string | all |
| locked | boolean | all |
| siteKind | enum Reef, Wreck, Reef and wreck, Other | all |
| snorkeling, scuba | boolean | all |
| level | enum Snorkel only, Open Water, Advanced, Technical | all |
| bottomDepth | number, `x-sk-category: depth` | all |
| area, siteType, accessFrom, reference | string | site, sub-site |
| difficulty, current, depthRating | enum Easy, Moderate, Challenging | site, sub-site |
| reef, fauna | enum Fair, Good, Excellent | site, sub-site |
| accessMode | enum boat, shore | site, sub-site |
| accessDistance | number, `x-sk-category: distance` | site, sub-site |
| moorings | integer | site, sub-site |
| image1, image2 | string (server-relative URL) | site, sub-site |
| guideText | string (Markdown) | site, sub-site |
| parentSite, parentSiteId | string | sub-site |
| mooring, site, siteId | string | mooring |

**Views** (RFC §1.7): `detail` and `summary` on each. Site detail: the
description, a facts table, image 1, the long description and image 2. The table's last
row is "Reference: <guide>, <reference>". Sub-site detail starts with "Part of
**<parent>**". Mooring detail names the buoy and its site, with "Reference:
<guide>" in its table. Every newline in view text starts
content. Views validate with `signalk-template-views` with no errors or
warnings.

## 5. Symbols

A read-only `symbols` provider, UUIDs fixed forever (`src/symbols.ts`), served
as SVG from a public route. Three chart markers, each aliased to its template
id, role `waypoint`:

| Symbol | Art | scale | anchor |
| --- | --- | --- | --- |
| dive-site | diver-down flag on a staff | 1 | staff foot |
| dive-sub-site | the same | 0.7 | staff foot |
| dive-mooring | flag with an anchor | 0.65 | centre |

And the button's art, `divesite:diveFlag`: a square diver-down flag with
explicit colours, no roles (kept out of marker pickers), no `scale` or
`anchor`.

## 6. Serving

- **S1** `waypoints` provider: an unaddressed list → every served point;
  `bbox` (west > east crosses the antimeridian), `position` + `distance`,
  `limit` (nearest first with a position). Invalid parameters reject.
  `getResource` resolves every stored entry, served or not.
- **S2** `setResource` creates or replaces an entry (W5); `deleteResource`
  deletes one. The server sends these here for an id this provider holds, or
  with `?provider=signalk-dive-sites`. Locked entries and the rules of G6
  reject.
- **S3** `templates` provider: the three templates, keyed `waypoints:<id>`;
  another `resourceType` gets none.
- **S4** Public routes outside `/plugins` (chart users load them signed in or
  not): `/signalk/divesite/symbols/<id>.svg` and
  `/signalk/divesite/images/<key>/<file>.jpg`. Only known symbols, stored
  guide keys and `[a-z0-9-]+.jpg` names are served; anything else is 404.
  Routes outlive a plugin stop, so handlers check that the plugin runs.
- **S5** Status line: per guide, its counts; "No dive sites yet" when empty.
- **S6** Live updates: every change (settings, an entry, a guide, an image)
  sends v2 deltas on `resources.waypoints.<id>` for each served waypoint it
  added, altered or removed (null when removed), in batches of 50. Moorings
  that show a renamed parent are altered too.

## 7. What is served, and the panel

**Server-wide.** The Show switches and the query decide what the server
serves, for every device and client. They persist across restarts.

- **P1 Settings** in `settings.json` in the plugin data directory:
  `show { sites, subSites, moorings }` and `query { activity: any|dive|snorkel,
  levels[], kinds[], minDepth, maxDepth }` (metres, null = open; an empty list
  = any). Defaults: sites and moorings on, sub-sites off, no query. `dive` = the
  point's `scuba` is true, `snorkel` = its `snorkeling` is true.
- **P2 Validation** drops unknown keys and fills missing members from the
  defaults; a wrong value type rejects the whole object. Lists are stored in
  canonical order. Depths 0–200 m, min ≤ max. A file that fails falls back to
  the defaults, with an error logged.
- **P3 Served** = the Show switch for the kind and every query condition. A
  mooring is tested on its parent's fields. With a depth range set, a point
  with no depth is not served. Depths compare with 1 cm of slack.
- **P4 API** under `/plugins/signalk-dive-sites/api/`. Reads for read-only
  users, writes for read-write users, on servers with `router.access()`.
  Errors: 400 invalid, 404 not found, 409 conflict (locked, exists, still a
  parent), 415 wrong image type, 503 not running.

  | Method and path | Does |
  | --- | --- |
  | `GET /status` | Guides, total and served counts per kind, whether a query is on. |
  | `GET`/`PUT /settings` | Settings, defaults and choices / replace the settings. |
  | `GET /sites` | `{ sites }`: every entry in brief (`id`, `kind`, `name`, `guide`, `position`), for a parent picker. |
  | `GET /sites/:id` | `{ entry, children }`. |
  | `POST /sites` | Create an entry; `guide` defaults to `User supplied`. 201. |
  | `PUT /sites/:id` | Replace an unlocked entry. |
  | `DELETE /sites/:id` | Delete an unlocked entry with no children. |
  | `GET /guides` | The guides with their counts. |
  | `PUT /guides/:guide` | Submit a new guide: a JSON list of entries (`guide` may be left out). 201. |
  | `DELETE /guides/:guide` | Delete a guide, its entries and images, locked or not. |
  | `PUT /guides/:guide/images/:file` | Store one image: `Content-Type: image/jpeg`, at most 5 MB, JPEG data. |

  `getOpenApi()` returns an OpenAPI 3.0 definition of these routes
  (`src/openapi.ts`), which the server lists on its OpenApi page, whether or
  not the plugin runs. Its values and limits come from the code that
  enforces them. `/status` and `/settings` are marked internal.

- **P5 Manifest** (`plotterExtensions` provider): a `mapToolbar` button "Dive
  sites" drawn with `symbol: divesite:diveFlag`, falling back to the Material
  icon `flag`, toggling a `keepAlive` iframe panel at
  `/signalk-dive-sites/panel.html`. Requires `buttons`, `panels.iframe`;
  optional `display`, `nightMode`, `units`, `panels.state`, `actions`,
  `map.pick`, `actions.handlers`. Three actions, each opening the panel:
  - `divesite-add` "Add dive site here", on a `position`;
  - `divesite-edit` "Edit dive site" and `divesite-delete` "Delete dive
    site", on a `waypoint` whose `type` is one of the three templates and whose
    `feature.properties.locked` is not true. They carry `handles: "edit"` and
    `handles: "delete"`: a host with `actions.handlers` runs them from its own
    Edit and Delete controls (popover, info panel, lists) instead of its
    editor and delete, and doesn't offer them separately. A host without it
    offers them in the context menu, and its own Edit and Delete stay enabled
    on unlocked entries, through its own editor and delete; the provider's
    rules (S2) still apply to what they write.
- **P6 Panel, main view:** served counts; an **Add dive site** button; the
  three Show switches with "served of total"; Activity, Level and Kind chips; a
  bottom-depth range in the host's depth unit; Reset to defaults; and the
  **Sources** list (guides with entry counts, "locked" when any are), each with
  Delete behind a confirmation. The confirmation says how many entries of
  other sources have their parent in it (G8). Read-only users see it
  disabled.
- **P7 Panel, form:** name; latitude and longitude, entered as degrees,
  degrees and decimal minutes, or degrees, minutes and seconds, with a
  hemisphere letter or a sign, and shown as degrees and decimal minutes; a new
  site starts at the vessel's position (`navigation.position`), or empty
  without one; **Pick on chart** (`map.pick`) where the host has it. Under it,
  **Site type**: Main (a site), Mooring or Sub site. A mooring or sub site
  also shows **Parent**: the entries it may belong to (a sub site: main sites;
  a mooring: main sites and sub sites) from any source, nearest the form's
  position first, each with its distance and, when not the user's own, its
  source; and **Pick parent on chart** (`map.pick` with a `waypoint` target
  matching the allowed templates). A parent not in the list shows as "Current
  parent (not in the list)" and is kept; the server checks it. Changing the
  type redraws the form and keeps what was typed; a listed parent the new type
  can't have is cleared. Changing the position re-sorts the list. Sites and
  sub-sites also show kind, level, bottom depth (host unit), access, scuba,
  snorkeling, difficulty, current, reef, fauna and area; every entry shows the
  description. Editing keeps the fields the form doesn't show. Save and
  Cancel; errors stay in the form with what was typed.
- **P8 Panel, actions:** the panel handles an invocation from its handshake
  (`context.invocation`) and from `action.invoked`: Add opens the form at the
  chosen position, Edit opens the form for the entry, Delete asks for
  confirmation (or says the entry still has children). Edit and Delete need
  only the target's `id`: chosen away from the chart, a target has no
  `position`.
- **P9** The panel follows the host's colour scheme, panel opacity and night
  mode, and reloads its counts when shown.
- **P10** The package is a `signalk-webapp`, so `public/index.html`, the same
  page, opens from the server's Webapps list.

## 8. Test plan

`npm test` (builds, type-checks the panel, runs `node --test`):

- entry validation: defaults (`locked`, `kind`, a made id), lower-case ids,
  every rejection in §2.1, parent rules
- store: submit, reload from disk, list; all-or-nothing submission (exists,
  id in use, duplicate, missing or wrong parent, wrong guide, not a list);
  locked refuses, guide delete removes; user create, update (replaces, keeps
  guide, no guide move), delete (children first, an empty guide goes);
  parents in another guide (create, submit, `dependents`, not its own parent),
  that guide deleted and re-submitted (the child kept, editable, linked again;
  no kind change while its parent is gone), re-submitted with the parent's
  kind changed (the child unlinked but still editable with the same kind and
  parent, every guide reloads), a guide whose
  parent's guide is gone still loads, a guide that failed to load is not
  overwritten; images
  (JPEG check, names, reload); a damaged file is skipped and reported
- projection: kinds, fields, parent links, mooring counts and inherited query
  fields, images only once stored, every property declared by its template;
  a waypoint written back keeps the parent and images
- queries: unaddressed, limit, bbox, position + distance, invalid parameters
- templates: RFC rules; views validate and render (image, Yes/No, reference,
  sub-site line, mooring summary, a bare user site)
- the plugin against a fake server: empty start, guide submit through the API
  (and 409 again), image upload (and 415), served set and deltas, image routes
  with path traversal, locked refusals through both APIs, guide delete with
  null deltas, stop; user sites through the plugin API and the resources API
  (create with a new id, replace, mooring parent from `siteId`, delete order);
  `GET /sites`; a user mooring under a guide's site through a re-import of the
  guide (deltas without, then with, the site); a host's Move of a full site and
  a sub-site (Freeboard's PUT shape) keeps every field but the position
- OpenAPI: a valid definition; the same routes as the code, with reads open to
  read-only users; the entry schema and the validator agree on every limit,
  allowed value, default and required field (the schema can't express the
  parent rules or the latitude range, so it describes them); each operation's
  real responses, errors and examples match it, with no undescribed member or
  error
- an image over the limit gets its 400 over a real connection
- manifest: button symbol, optional capabilities, the three actions, their
  match and `handles`; templates and symbols served; the package ships no data
  and has no runtime dependencies
- settings: defaults, tolerant validation, bad file falls back; each query
  condition; settings deltas in batches; an edit's deltas reach its moorings
- coordinates: every entry form, rejections, formatting round trip

Manual, in Freeboard on a dev instance: the button opens the panel; Add, Edit
and Delete from the panel and the context menu; Pick on chart; Site type and
Parent (the list, Pick parent on chart, a user mooring under a guide's site);
switches and queries update the chart live; Freeboard's own Edit and Delete
(popover and info panel) open the panel's form and delete confirmation, and
its Move saves the new position; on a locked entry they are disabled.
