# Dive Sites

A Signal K server plugin that keeps your dive sites and puts them on your chart
plotter as **structured waypoints**. Each dive site, the named parts of larger
sites, and each mooring buoy gets its own marker, with typed fields: site
kind, level, bottom depth, scuba and snorkeling, ratings and access.

Add your own sites from the chart, or load whole collections of sites through
the plugin's API. The plugin comes with no dive sites of its own.

![Dive sites on the chart in Freeboard-SK, with one site's details open](https://raw.githubusercontent.com/joelkoz/signalk-dive-sites/main/docs/screenshots/1_dive_sites.jpg)

## What you see

- **Dive Site**: a diver-down flag on a staff. Use it as your navigation
  target.
- **Dive Sub-Site**: a smaller flag on a named part of a larger site.
- **Dive Mooring**: a diver-down flag with an anchor, on each mooring buoy, so
  dive moorings can't be mistaken for navigation buoys.

Open a marker to see its details: a table of the site's facts, its pictures and
its description. A mooring's details name its site.

## Adding and editing dive sites

- **Add dive site** in the panel opens a form. The position starts at your
  boat's position. Type another position, or tap **Pick on chart**.
- **Site type** is Main, Mooring or Sub site. A mooring or sub site belongs to
  a parent site: choose it from the list, nearest first, or tap **Pick parent
  on chart**. The parent can be one of your sites or one from a loaded data
  set, so you can add a buoy you found to a guide's site.
- Right-click (or long-press) the chart and choose **Add dive site here**.
- Select a dive site and use the chart plotter's own **Edit** or **Delete**:
  they open this plugin's form and checks. **Move** works as usual.
- On a chart plotter without plotter-extension Edit and Delete support, use
  **Edit dive site** and **Delete dive site** on the right-click menu. The
  plotter's own Edit opens its generic waypoint editor instead of this plugin's
  form; the plugin still refuses a change that breaks its rules.

Positions can be typed as degrees (`24.5`), degrees and minutes
(`24° 30.000′ N`) or degrees, minutes and seconds (`24 30 0 N`).

Sites in a **locked** collection can't be edited or deleted one at a time:
delete the whole collection under **Sources** in the panel.

## Choosing what's shown

The **Dive sites** button (a diver-down flag) on Freeboard's toolbar opens the
panel. You can also make it Freeboard's Action Button (Settings → Display →
Action Button). The panel has:

- **Show on the chart:** dive sites and moorings are on, sub-sites are off.
  Switch sub-sites on when you arrive at a site.
- **Dive-site query:** dive sites or snorkel sites, level, kind (reef,
  wreck…) and a bottom depth range, in your depth unit. A site marked for both
  diving and snorkeling shows under either. Moorings follow their site.
- **Reset to defaults** puts everything back.
- **Sources:** the collections of sites on the server, each of which can be
  deleted.

These choices apply to every screen and chart plotter on the server, and they
stay set across restarts. Changing anything needs read/write access. The same
page opens from the server's **Webapps** list.

## Loading collections of sites

A collection (a "guide") is a list of entries submitted in one request. Each
entry names its `guide`; entries can be `locked` so they're only ever replaced
as a whole. To refresh a collection, delete it and submit it again with the
same ids. Routes and destinations that use its sites keep working.

All under `/plugins/signalk-dive-sites/api/`, with a read/write login. To
see every request documented, with examples you can try, choose **OpenApi** in
the server's Admin UI menu, then the definition `plugins/signalk-dive-sites`.
Trying a request there runs it on your own dive sites.

| Request | Does |
| --- | --- |
| `PUT /guides/<name>` | Submit a collection: a JSON list of entries |
| `PUT /guides/<name>/images/<file>.jpg` | Upload one of its pictures (`Content-Type: image/jpeg`) |
| `DELETE /guides/<name>` | Delete a collection with its pictures |
| `GET /guides` | List the collections |
| `POST /sites`, `PUT /sites/<id>`, `DELETE /sites/<id>` | Add, replace or delete one site |

Single sites can also be read and written through the standard Signal K
resources API, `/signalk/v2/api/resources/waypoints/<id>`. To create one
there, add `?provider=signalk-dive-sites`.

An entry looks like this. Only `name` and `position` (`[longitude, latitude]`)
are required. Depths and distances are in metres, and ids are version 4 UUIDs.

```json
{
  "id": "5b0c2b8e-8d0a-4b7e-9a51-0b6f3c2d9e11",
  "kind": "site",
  "name": "Coral Garden",
  "position": [-81.4085, 24.5462],
  "locked": true,
  "siteKind": "Reef",
  "level": "Open Water",
  "scuba": true,
  "snorkeling": true,
  "bottomDepth": 9,
  "description": "A shallow spur-and-groove reef.",
  "images": ["coral-garden-map.jpg"]
}
```

A sub-site (`"kind": "subSite"`) or mooring (`"kind": "mooring"`) names its
site in `parentId`. Sites you added by hand can have a parent in your data
set; deleting it and loading it again with the same ids keeps those links.
The full list of fields is in [REQUIREMENTS.md](https://github.com/joelkoz/signalk-dive-sites/blob/main/REQUIREMENTS.md).

## Requirements

- Signal K server 2.x with resource providers
- A chart plotter that supports structured waypoints and plugin symbols, such
  as Freeboard-SK 3.6 or later. Adding sites from the chart, **Pick on chart**
  and the plotter's own Edit and Delete need its plotter-extension actions, map
  picks and action handlers. Freeboard-SK 3.6 has them all.
- Node.js 24 or later

## License

Apache-2.0
