// The three waypoint templates (RFC SignalK/signalk-server#3407), shared by
// every guide, and their views (§1.7: Mustache rendered as GFM Markdown).
//
// Template rules: every field readOnly; never additionalProperties: false;
// no reserved names (^sk[A-Z], readOnly, coordinatesMeta); x-sk-category only
// on numbers, in the category's base unit (metres).

export const NAMESPACE = 'divesite'
export const TEMPLATE_SOURCE = 'signalk-dive-sites'

export const SITE_TEMPLATE = `${NAMESPACE}:site`
export const SUB_SITE_TEMPLATE = `${NAMESPACE}:subSite`
export const MOORING_TEMPLATE = `${NAMESPACE}:mooring`
export const TEMPLATE_IDS = [SITE_TEMPLATE, SUB_SITE_TEMPLATE, MOORING_TEMPLATE] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

export const SITE_KINDS = ['Reef', 'Wreck', 'Reef and wreck', 'Other'] as const
export const LEVELS = ['Snorkel only', 'Open Water', 'Advanced', 'Technical'] as const
export const RATINGS3 = ['Easy', 'Moderate', 'Challenging'] as const
export const QUALITIES3 = ['Fair', 'Good', 'Excellent'] as const

type Schema = Record<string, unknown>
const ro = { readOnly: true }
const str = (title: string): Schema => ({ type: 'string', title, ...ro })
const bool = (title: string): Schema => ({ type: 'boolean', title, ...ro })
const int = (title: string): Schema => ({ type: 'integer', minimum: 0, title, ...ro })
const oneOf = (title: string, values: readonly string[]): Schema => ({ type: 'string', enum: [...values], title, ...ro })
const metres = (title: string, category: string): Schema => ({
  type: 'number',
  minimum: 0,
  'x-sk-category': category,
  title,
  ...ro
})

/** Fields every template carries: the source, the lock and the query fields. */
const QUERY_FIELDS: Record<string, Schema> = {
  guide: str('Source'),
  locked: bool('Locked'),
  siteKind: oneOf('Site kind', SITE_KINDS),
  snorkeling: bool('Snorkeling'),
  scuba: bool('Scuba'),
  level: oneOf('Level', LEVELS),
  bottomDepth: metres('Bottom depth', 'depth')
}

/** Fields of a site and a sub-site. */
const SITE_FIELDS: Record<string, Schema> = {
  ...QUERY_FIELDS,
  area: str('Area'),
  siteType: str('Site type'),
  difficulty: oneOf('Difficulty', RATINGS3),
  current: oneOf('Current', RATINGS3),
  depthRating: oneOf('Depth rating', RATINGS3),
  reef: oneOf('Reef', QUALITIES3),
  fauna: oneOf('Fauna', QUALITIES3),
  accessMode: oneOf('Access', ['boat', 'shore']),
  accessFrom: str('Access from'),
  accessDistance: metres('Access distance', 'distance'),
  reference: str('Reference'),
  moorings: int('Moorings'),
  image1: str('Image'),
  image2: str('Second image'),
  guideText: str('Long description')
}

const SUB_SITE_FIELDS: Record<string, Schema> = {
  ...SITE_FIELDS,
  parentSite: str('Part of'),
  parentSiteId: str('Parent site waypoint id')
}

const MOORING_FIELDS: Record<string, Schema> = {
  ...QUERY_FIELDS,
  mooring: str('Mooring buoy'),
  site: str('Dive site'),
  siteId: str('Dive site waypoint id')
}

// ---- views ----
// Mustache drops the whitespace, newline included, of a line holding only
// section tags, so every newline here starts a piece of content.

const sec = (cond: string, body: string): string => `{{#${cond}}}${body}{{/${cond}}}`
const inv = (cond: string, body: string): string => `{{^${cond}}}${body}{{/${cond}}}`

const ratingsTable = [
  '\n\n| | |\n|---|---|',
  sec('siteKind', '\n| Kind | {{siteKind}} |'),
  sec('siteType', '\n| Type | {{siteType}} |'),
  sec('level', '\n| Level | {{level}} |'),
  sec('bottomDepth', '\n| Bottom depth | {{bottomDepth}} |'),
  '\n| Snorkeling | ' + sec('snorkeling', 'Yes') + inv('snorkeling', 'No') + ' |',
  sec('difficulty', '\n| Difficulty | {{difficulty}} |'),
  sec('current', '\n| Current | {{current}} |'),
  sec('depthRating', '\n| Depth rating | {{depthRating}} |'),
  sec('reef', '\n| Reef | {{reef}} |'),
  sec('fauna', '\n| Fauna | {{fauna}} |'),
  sec('accessFrom', '\n| Access | ' + sec('accessMode|eq:shore', 'From shore, ') + '{{accessDistance}} from {{accessFrom}} |'),
  inv('accessFrom', sec('accessMode|eq:shore', '\n| Access | From shore |')),
  sec('moorings', '\n| Moorings | {{moorings}} |'),
  sec('area', '\n| Area | {{area}} |'),
  "\n| Reference | {{guide}}" + sec('reference', ', {{reference}}') + ' |'
].join('')

const SITE_DETAIL =
  '{{{@description}}}' +
  ratingsTable +
  sec('image1', '\n\n![Image](<{{image1|raw}}>)') +
  sec('guideText', '\n\n{{{guideText}}}') +
  sec('image2', '\n\n![Second image](<{{image2|raw}}>)')

const SUB_SITE_DETAIL = sec('parentSite', 'Part of **{{parentSite}}**.\n\n') + SITE_DETAIL

const SUMMARY =
  '{{siteKind}}' + sec('level', ' · {{level}}') + sec('bottomDepth', ' · {{bottomDepth}}') + sec('snorkeling', ' · snorkel')

const MOORING_DETAIL =
  'Mooring buoy **{{mooring}}** at **{{site}}**.' +
  '\n\n| | |\n|---|---|' +
  sec('siteKind', '\n| Kind | {{siteKind}} |') +
  sec('level', '\n| Level | {{level}} |') +
  sec('bottomDepth', '\n| Bottom depth | {{bottomDepth}} |') +
  '\n| Snorkeling | ' +
  sec('snorkeling', 'Yes') +
  inv('snorkeling', 'No') +
  ' |' +
  '\n| Reference | {{guide}} |' +
  '\n\nOpen the **{{site}}** waypoint for the site description.'

const MOORING_SUMMARY = '{{mooring}} · {{site}}' + sec('bottomDepth', ' · {{bottomDepth}}')

export interface TemplateResource {
  resourceType: 'waypoints'
  id: string
  name: string
  description: string
  icon: string
  icons: string[]
  schema: { type: 'object'; properties: Record<string, Schema> }
  summary: string[]
  views: { detail: { text: string }; summary: { text: string } }
  includeDescription: true
  userCreatable: false
  $source: string
}

function template(
  id: TemplateId,
  name: string,
  description: string,
  properties: Record<string, Schema>,
  summary: string[],
  detail: string,
  summaryView: string
): TemplateResource {
  return {
    resourceType: 'waypoints',
    id,
    name,
    description,
    icon: id,
    icons: [id],
    schema: { type: 'object', properties },
    summary,
    views: { detail: { text: detail }, summary: { text: summaryView } },
    includeDescription: true,
    userCreatable: false,
    $source: TEMPLATE_SOURCE
  }
}

export const TEMPLATES: Readonly<Record<TemplateId, TemplateResource>> = {
  [SITE_TEMPLATE]: template(
    SITE_TEMPLATE,
    'Site (Dive Sites)',
    'A dive or snorkel site',
    SITE_FIELDS,
    ['siteKind', 'level', 'bottomDepth'],
    SITE_DETAIL,
    SUMMARY
  ),
  [SUB_SITE_TEMPLATE]: template(
    SUB_SITE_TEMPLATE,
    'Sub-Site (Dive Sites)',
    'A named part of a larger dive site',
    SUB_SITE_FIELDS,
    ['parentSite', 'siteKind', 'bottomDepth'],
    SUB_SITE_DETAIL,
    SUMMARY
  ),
  [MOORING_TEMPLATE]: template(
    MOORING_TEMPLATE,
    'Mooring (Dive Sites)',
    'A mooring buoy at a dive site',
    MOORING_FIELDS,
    ['mooring', 'site', 'bottomDepth'],
    MOORING_DETAIL,
    MOORING_SUMMARY
  )
}

/** Template resource key: `<resourceType>:<id>`. */
export function templateKey(id: TemplateId): string {
  return `waypoints:${id}`
}

export function templateByKey(key: string): TemplateResource | undefined {
  return TEMPLATE_IDS.map((id) => TEMPLATES[id]).find((t) => templateKey(t.id as TemplateId) === key)
}
