// The OpenAPI definition of the plugin's own API (api.ts). The server lists it
// on its OpenApi page, linked from the Admin UI menu.
//
// Values and limits come from the code that enforces them, and the
// `Record<keyof …>` types fail the build when a field is added without being
// described here. The tests check the routes and the real responses.

import { UUID_RE } from './ids'
import {
  ACCESS_MODES,
  IMAGE_NAME_RE,
  KINDS,
  MAX_ACCESS_DISTANCE_M,
  MAX_BOTTOM_DEPTH_M,
  MAX_GUIDE_ENTRIES,
  MAX_MARKDOWN,
  MAX_TEXT,
  USER_GUIDE,
  type Entry
} from './model'
import type { Status } from './service'
import { ACTIVITIES, DEFAULT_SETTINGS, MAX_DEPTH_M, type Settings } from './settings'
import { guideKey, MAX_IMAGE_BYTES, type GuideInfo } from './store'
import { LEVELS, QUALITIES3, RATINGS3, SITE_KINDS } from './templates'

type Schema = Record<string, unknown>

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
const json = (schema: Schema, example?: unknown) => ({
  'application/json': example === undefined ? { schema } : { schema, example }
})
const object = (properties: Record<string, Schema>, required = Object.keys(properties)): Schema => ({
  type: 'object',
  ...(required.length ? { required } : {}),
  properties
})
const list = (items: Schema, description?: string): Schema => ({ type: 'array', items, ...(description ? { description } : {}) })
const text = (description: string, maxLength = MAX_TEXT): Schema => ({ type: 'string', maxLength, description })
const choice = (values: readonly string[], description: string): Schema => ({ type: 'string', enum: [...values], description })
const flag = (description: string): Schema => ({ type: 'boolean', description })
const count = (description: string): Schema => ({ type: 'integer', minimum: 0, description })
const metres = (maximum: number, description: string): Schema => ({ type: 'number', minimum: 0, maximum, description: `${description}, in metres.` })

// OpenAPI patterns have no flags, so the case-insensitive UUID_RE is spelled out.
const uuid = (description: string): Schema => ({
  type: 'string',
  pattern: UUID_RE.source.replaceAll('a-f', 'a-fA-F').replace('[89ab]', '[89abAB]'),
  description
})

const position: Schema = {
  type: 'array',
  items: { type: 'number', minimum: -180, maximum: 180 },
  minItems: 2,
  maxItems: 2,
  description: '`[longitude, latitude]` in decimal degrees: longitude −180 to 180 first, then latitude −90 to 90.',
  example: [-81.4085, 24.5462]
}

// What checkGuideName takes: no leading or trailing spaces.
const GUIDE_NAME = { minLength: 1, pattern: '^\\S([\\s\\S]*\\S)?$' }

const SITE_ONLY = 'Ignored on a mooring.'

const ENTRY: Record<keyof Entry, Schema> = {
  id: uuid('A version 4 UUID, stored in lower case. It is also the waypoint id, so it must never change.'),
  kind: {
    ...choice(KINDS, 'A dive site, a named part of one (`subSite`), or a mooring buoy.'),
    default: 'site'
  },
  parentId: uuid(
    'The entry this one belongs to, in any guide. Required for a `subSite` (its parent is a `site`) and a `mooring` (a `site` or `subSite`). Not allowed on a `site`.'
  ),
  guide: { ...text('The data set the entry belongs to. No leading or trailing spaces.'), ...GUIDE_NAME },
  locked: {
    ...flag('A locked entry can no longer be replaced, unlocked or deleted on its own: only deleting its whole guide removes it.'),
    default: false
  },
  name: { ...text('The name. A mooring’s is its label. Not blank.'), minLength: 1, pattern: '\\S' },
  position,
  description: text('A short summary, as Markdown.', MAX_MARKDOWN),
  siteKind: choice(SITE_KINDS, SITE_ONLY),
  snorkeling: flag(`Suitable for snorkeling. ${SITE_ONLY}`),
  scuba: flag(`Suitable for scuba diving. ${SITE_ONLY}`),
  level: choice(LEVELS, `The certification level it suits. ${SITE_ONLY}`),
  bottomDepth: metres(MAX_BOTTOM_DEPTH_M, `${SITE_ONLY} Depth of the bottom`),
  area: text(`The area, such as the nearest town or island. ${SITE_ONLY}`),
  siteType: text(`Free text, such as "Shallow reef". ${SITE_ONLY}`),
  difficulty: choice(RATINGS3, SITE_ONLY),
  current: choice(RATINGS3, `How hard the current makes the dive. ${SITE_ONLY}`),
  depthRating: choice(RATINGS3, `How hard the depth makes the dive. ${SITE_ONLY}`),
  reef: choice(QUALITIES3, `Quality of the reef. ${SITE_ONLY}`),
  fauna: choice(QUALITIES3, `Quality of the marine life. ${SITE_ONLY}`),
  accessMode: choice(ACCESS_MODES, `How divers reach it. ${SITE_ONLY}`),
  accessFrom: text(`Where the trip starts, such as a harbour. ${SITE_ONLY}`),
  accessDistance: metres(MAX_ACCESS_DISTANCE_M, `${SITE_ONLY} Distance from \`accessFrom\``),
  reference: text(`Shown in the site’s facts table: a page number, or the source’s attribution. ${SITE_ONLY}`),
  guideText: text(`The long description, as Markdown. ${SITE_ONLY}`, MAX_MARKDOWN),
  images: list(
    { type: 'string', pattern: IMAGE_NAME_RE.source },
    `File names of the guide’s images, in display order. The chart shows the first two, once uploaded. ${SITE_ONLY}`
  )
}

const GUIDE: Record<keyof GuideInfo, Schema> = {
  guide: { type: 'string', description: 'The guide’s name.' },
  key: { type: 'string', description: 'Its folder name, used in image URLs.' },
  sites: count('Sites in it.'),
  subSites: count('Sub-sites in it.'),
  moorings: count('Moorings in it.'),
  locked: count('Locked entries in it.'),
  images: count('Images stored for it.'),
  dependents: count('Entries of other guides whose parent is in this one, such as moorings a user added. Deleting the guide unlinks them until it is submitted again with the same ids.')
}

const KIND_COUNTS = object({ site: count('Sites.'), subSite: count('Sub-sites.'), mooring: count('Moorings.') })

const STATUS: Record<keyof Status, Schema> = {
  guides: list(ref('Guide')),
  total: { ...KIND_COUNTS, description: 'Every stored entry.' },
  served: { ...KIND_COUNTS, description: 'The entries the settings let onto the chart.' },
  queryActive: flag('Whether the query narrows what is served.')
}

const depthLimit = (description: string): Schema => ({ ...metres(MAX_DEPTH_M, description), nullable: true })
const SHOW: Record<keyof Settings['show'], Schema> = {
  sites: flag('Serve sites.'),
  subSites: flag('Serve sub-sites.'),
  moorings: flag('Serve moorings.')
}
const QUERY: Record<keyof Settings['query'], Schema> = {
  activity: choice(ACTIVITIES, '`dive` = marked for scuba; `snorkel` = marked for snorkeling.'),
  levels: list({ type: 'string', enum: [...LEVELS] }, 'Empty = any level.'),
  kinds: list({ type: 'string', enum: [...SITE_KINDS] }, 'Empty = any kind.'),
  minDepth: depthLimit('Shallowest bottom depth, or null for no limit'),
  maxDepth: depthLimit('Deepest bottom depth, or null for no limit')
}
const SETTINGS: Record<keyof Settings, Schema> = { show: object(SHOW, []), query: object(QUERY, []) }

const ID = { site: '5b0c2b8e-8d0a-4b7e-9a51-0b6f3c2d9e11', mooring: 'c1f7a3d2-64be-4c09-8f3a-2d9b7e5a1c40' }
const SITE_EXAMPLE = {
  id: ID.site,
  kind: 'site',
  name: 'Coral Garden',
  position: [-81.4085, 24.5462],
  siteKind: 'Reef',
  level: 'Open Water',
  scuba: true,
  snorkeling: true,
  bottomDepth: 9,
  description: 'A shallow spur-and-groove reef.',
  area: 'Big Pine Key',
  siteType: 'Shallow reef',
  difficulty: 'Easy',
  current: 'Moderate',
  depthRating: 'Easy',
  reef: 'Good',
  fauna: 'Excellent',
  accessMode: 'boat',
  accessFrom: 'Big Pine Key',
  accessDistance: 9000,
  guideText: 'Enter on the **north** side and follow the sand channels.',
  reference: 'page 42'
}
const GUIDE_EXAMPLE = [
  { ...SITE_EXAMPLE, locked: true, images: ['coral-garden-map.jpg'] },
  { id: ID.mooring, kind: 'mooring', name: 'CG1', parentId: ID.site, position: [-81.4083, 24.546], locked: true }
]

// What responses show: without these, a viewer makes up random text.
const ENTRY_EXAMPLE = { ...SITE_EXAMPLE, guide: 'My dive sites', locked: false }
const BRIEF_EXAMPLE = { id: ID.site, kind: 'site', name: SITE_EXAMPLE.name, guide: 'My dive sites', position: SITE_EXAMPLE.position }
const GUIDE_INFO_EXAMPLE = { guide: 'My dive sites', key: guideKey('My dive sites'), sites: 1, subSites: 0, moorings: 1, locked: 0, images: 0, dependents: 0 }

// No `id`, so trying one twice adds two entries instead of failing.
const { id: _id, ...NEW_SITE } = SITE_EXAMPLE
const NEW_ENTRY_EXAMPLES = {
  site: { summary: 'A dive site', value: { guide: 'My dive sites', ...NEW_SITE } },
  mooring: {
    summary: 'A mooring (set parentId to the id of your site)',
    value: { guide: 'My dive sites', kind: 'mooring', name: 'CG1', parentId: ID.site, position: [-81.4083, 24.546] }
  }
}

const ERRORS = {
  400: ['Invalid', 'The request breaks a rule. The message names the field, and the entry in a list. Nothing was stored. (A body that isn’t valid JSON is refused by the server itself, also with 400 but as an HTML page.)'],
  404: ['NotFound', 'Nothing is stored under that id or name.'],
  409: ['Conflict', 'It clashes with what is stored, or repeats an id. The message says why.'],
  413: ['TooLarge', 'The body is larger than the server accepts (10 MB unless `FILEUPLOADSIZELIMIT` says otherwise). The server refuses it itself, with an HTML page.'],
  415: ['WrongType', 'The body isn’t `Content-Type: image/jpeg`.']
} as const

const errorResponse = (description: string) => ({ description, content: json(ref('Error')) })
const responseRef = (name: string) => ({ $ref: `#/components/responses/${name}` })

interface Op {
  tag: string
  id: string
  summary: string
  description?: string
  body?: unknown
  ok: [code: number, description: string, schema: Schema]
  errors?: (keyof typeof ERRORS)[]
}

const operation = (o: Op) => ({
  tags: [o.tag],
  operationId: o.id,
  summary: o.summary,
  ...(o.description ? { description: o.description } : {}),
  ...(o.body ? { requestBody: { required: true, content: o.body } } : {}),
  responses: {
    [o.ok[0]]: { description: o.ok[1], content: json(o.ok[2]) },
    ...Object.fromEntries((o.errors ?? []).map((c) => [c, responseRef(ERRORS[c][0])])),
    401: responseRef('Unauthorized'),
    500: responseRef('Failed'),
    503: responseRef('NotRunning')
  }
})

const pathParam = (name: string, schema: Schema, description: string) => ({ name, in: 'path', required: true, schema, description })
const guideParam = pathParam('guide', { type: 'string', maxLength: MAX_TEXT, ...GUIDE_NAME }, 'The guide’s name, URL-encoded. No leading or trailing spaces.')

const DESCRIPTION = `Dive sites, sub-sites and mooring buoys, stored in named **guides** (data sets) and served on the chart as waypoints.

**Signing in.** Reading needs a read-only login (none, if the server allows read-only access without one) and writing a read/write one. Send a token from \`/signalk/v1/auth/login\` as \`Authorization: Bearer <token>\`. A server with security off needs none, and a server older than 2.31 needs an admin login for everything.

**Loading a data set.**

1. \`DELETE /api/guides/{guide}\`, if it was loaded before. A 404 is fine.
2. \`PUT /api/guides/{guide}\` with every entry.
3. \`PUT /api/guides/{guide}/images/{file}\` for each image the entries list.

**Ids must be stable.** Routes, notes and destinations refer to a site by its id, so submit the same ids every time you refresh a guide. Derive each id from your source's own key for the site: never make random ones on each run.

**Only load data you have the right to use**, and credit the source in \`reference\` where its licence asks.

Single entries can also be read and written as waypoints through the server's own resources API, \`/signalk/v2/api/resources/waypoints\`.`

/** The definition. Paths are relative to /plugins/signalk-dive-sites. */
export function openApi(version: string): object {
  return {
    openapi: '3.0.3',
    info: {
      title: 'Dive Sites API',
      version,
      description: DESCRIPTION,
      license: { name: 'Apache 2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0.html' }
    },
    externalDocs: { url: 'https://github.com/joelkoz/signalk-dive-sites', description: 'The plugin and its documentation.' },
    servers: [{ url: '/plugins/signalk-dive-sites' }],
    security: [{ cookieAuth: [] }, { bearerAuth: [] }],
    tags: [
      { name: 'Guides', description: 'Whole data sets: load, refresh and delete.' },
      { name: 'Sites', description: 'Single dive sites, sub-sites and moorings.' },
      { name: 'Panel', description: 'What the plugin’s own panel uses. **Internal:** it may change in any release.' }
    ],
    paths: {
      '/api/guides': {
        get: operation({
          tag: 'Guides',
          id: 'listGuides',
          summary: 'List the guides',
          ok: [200, 'Every guide, by name.', object({ guides: list(ref('Guide')) })]
        })
      },
      '/api/guides/{guide}': {
        parameters: [guideParam],
        put: operation({
          tag: 'Guides',
          id: 'submitGuide',
          summary: 'Submit a new guide',
          description:
            `Stores all of the entries or none. A guide that exists is refused, so delete it first. An entry may leave out \`guide\`; if given, it must be the name in the URL. A parent may be in the same list or in another stored guide.`,
          body: json({ type: 'array', maxItems: MAX_GUIDE_ENTRIES, items: ref('EntryInput') }, GUIDE_EXAMPLE),
          ok: [201, 'Stored.', object({ guide: { type: 'string' }, entries: count('Entries stored.') })],
          errors: [400, 409, 413]
        }),
        delete: operation({
          tag: 'Guides',
          id: 'deleteGuide',
          summary: 'Delete a guide',
          description:
            'Deletes its entries, locked or not, and its images. This can’t be undone. Entries of other guides that belong to one of its sites are kept, and are linked again when the guide is submitted with the same ids.',
          ok: [200, 'Deleted.', object({ guide: { type: 'string' }, entries: count('Entries deleted.') })],
          errors: [404]
        })
      },
      '/api/guides/{guide}/images/{file}': {
        parameters: [
          guideParam,
          pathParam('file', { type: 'string', pattern: IMAGE_NAME_RE.source }, 'The file name an entry lists in `images`: a–z, 0–9 and -, ending in `.jpg`.')
        ],
        put: operation({
          tag: 'Guides',
          id: 'putImage',
          summary: 'Store one image of a guide',
          description: `A JPEG of at most ${MAX_IMAGE_BYTES / 1024 / 1024} MB, sent as the raw body. The guide must exist. An image of the same name is replaced.`,
          body: { 'image/jpeg': { schema: { type: 'string', format: 'binary' } } },
          ok: [200, 'Stored.', object({ guide: { type: 'string' }, file: { type: 'string' }, bytes: count('Size of the image.') })],
          errors: [400, 404, 415]
        })
      },
      '/api/sites': {
        get: operation({
          tag: 'Sites',
          id: 'listSites',
          summary: 'List every entry in brief',
          ok: [200, 'Every stored entry, shown on the chart or not.', object({ sites: list(ref('EntryBrief')) })]
        }),
        post: operation({
          tag: 'Sites',
          id: 'createSite',
          summary: 'Add an entry',
          description: `The entry goes into the guide named in the body’s \`guide\` field, or "${USER_GUIDE}" if you leave it out. A guide that doesn’t exist is created. Think twice before adding to a guide that is loaded as a whole: your entry is lost when that guide is deleted and loaded again.

An \`id\` is made if you leave it out.`,
          body: { 'application/json': { schema: ref('EntryInput'), examples: NEW_ENTRY_EXAMPLES } },
          ok: [201, 'Added.', object({ entry: ref('Entry') })],
          errors: [400, 409]
        })
      },
      '/api/sites/{id}': {
        parameters: [pathParam('id', uuid('A version 4 UUID.'), 'The entry’s id.')],
        get: operation({
          tag: 'Sites',
          id: 'getSite',
          summary: 'Read an entry',
          ok: [200, 'The entry.', object({ entry: ref('Entry'), children: count('Sub-sites and moorings that belong to it.') })],
          errors: [404]
        }),
        put: operation({
          tag: 'Sites',
          id: 'replaceSite',
          summary: 'Replace an unlocked entry',
          description:
            `Send the whole entry: a field you leave out is removed, and \`kind\` and \`locked\` go back to their defaults, so always send \`kind\` and \`parentId\` for a mooring or sub-site. Only \`id\` (taken from the URL) and \`guide\` (an entry can’t change guides) are kept. An entry with moorings or sub-sites can’t become a kind they can’t belong to.`,
          body: json(ref('EntryInput'), SITE_EXAMPLE),
          ok: [200, 'Replaced.', object({ entry: ref('Entry') })],
          errors: [400, 404, 409]
        }),
        delete: operation({
          tag: 'Sites',
          id: 'deleteSite',
          summary: 'Delete an unlocked entry',
          description: 'Refused while a sub-site or mooring belongs to it: delete those first. Can’t be undone.',
          ok: [200, 'Deleted.', object({ entry: ref('Entry') })],
          errors: [404, 409]
        })
      },
      '/api/status': {
        get: operation({ tag: 'Panel', id: 'getStatus', summary: 'Counts of what is stored and served', ok: [200, 'The counts.', ref('Status')] })
      },
      '/api/settings': {
        get: operation({
          tag: 'Panel',
          id: 'getSettings',
          summary: 'What the chart shows, and the values the fields take',
          ok: [
            200,
            'The settings.',
            object({
              settings: ref('Settings'),
              defaults: ref('Settings'),
              choices: object({
                levels: list({ type: 'string' }),
                kinds: list({ type: 'string' }),
                ratings: list({ type: 'string' }),
                qualities: list({ type: 'string' }),
                accessModes: list({ type: 'string' }),
                userGuide: { type: 'string', description: 'The guide of entries added by hand.' },
                maxDepth: { type: 'number', description: 'The deepest depth limit, in metres.' }
              })
            })
          ]
        }),
        put: operation({
          tag: 'Panel',
          id: 'replaceSettings',
          summary: 'Replace the settings, for every chart on the server',
          description: 'A member you leave out takes its default, not its current value. `minDepth` can’t be deeper than `maxDepth`.',
          body: json(ref('Settings'), DEFAULT_SETTINGS),
          ok: [
            200,
            'Replaced.',
            object({
              settings: ref('Settings'),
              changed: object({ added: count('Waypoints now served.'), removed: count('Waypoints no longer served.') }),
              status: ref('Status')
            })
          ],
          errors: [400]
        })
      }
    },
    components: {
      securitySchemes: {
        cookieAuth: { type: 'apiKey', in: 'cookie', name: 'JAUTHENTICATION' },
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
      },
      responses: {
        ...Object.fromEntries(Object.values(ERRORS).map(([name, description]) => [name, name === 'TooLarge' ? { description } : errorResponse(description)])),
        Unauthorized: { description: 'Not signed in, or the login may not do this.' },
        Failed: errorResponse('An unexpected failure, such as a full disk. The server log has it too.'),
        NotRunning: errorResponse('The plugin is stopped.')
      },
      schemas: {
        EntryInput: {
          ...object(ENTRY, ['name', 'position']),
          description: 'An entry to store. Only `name` and `position` are always required. Unknown fields are dropped. An optional field that is null or an empty string counts as left out, except `id`, `kind`, `parentId`, `guide` and `locked`, which must be valid if given.'
        },
        Entry: { ...object(ENTRY, ['id', 'kind', 'guide', 'locked', 'name', 'position']), description: 'A stored entry.', example: ENTRY_EXAMPLE },
        EntryBrief: { ...object({ id: ENTRY.id, kind: ENTRY.kind, name: ENTRY.name, guide: ENTRY.guide, position }), example: BRIEF_EXAMPLE },
        Guide: { ...object(GUIDE), example: GUIDE_INFO_EXAMPLE },
        Status: object(STATUS),
        Settings: object(SETTINGS, []),
        Error: object({
          state: { type: 'string', enum: ['FAILED'] },
          statusCode: { type: 'integer' },
          message: { type: 'string', description: 'What went wrong, in plain words.' }
        })
      }
    }
  }
}
