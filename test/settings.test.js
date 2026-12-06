const test = require('node:test')
const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const { DEFAULT_SETTINGS, validateSettings, loadSettings, isServed, queryActive } = require('../plugin/settings')
const { Service, DELTA_BATCH } = require('../plugin/service')
const { Store } = require('../plugin/store')
const { GUIDE, ENTRIES, tmp } = require('./fixture')

function service(sent = []) {
  const store = new Store(tmp(), (m) => assert.fail(m))
  store.submitGuide(GUIDE, structuredClone(ENTRIES))
  return new Service(store, structuredClone(DEFAULT_SETTINGS), {
    settingsPath: join(tmp(), 'settings.json'),
    sendDelta: (v) => sent.push(v),
    debug() {}
  })
}
const all = [...service().store.all()]
const svc = service()
const points = all.map((e) => svc.point(e.id))
const S = (over) => {
  const v = validateSettings({ ...structuredClone(DEFAULT_SETTINGS), ...over })
  assert.ok(v.ok, v.error)
  return v.value
}
const served = (s) => points.filter((p) => isServed(p, s)).map((p) => p.waypoint.name).sort()

test('defaults: sites and moorings on, sub-sites off, no query', () => {
  assert.deepEqual(DEFAULT_SETTINGS.show, { sites: true, subSites: false, moorings: true })
  assert.equal(queryActive(DEFAULT_SETTINGS), false)
  assert.deepEqual(served(DEFAULT_SETTINGS), ['A1', 'A2', 'A9', 'W1', 'alpha reef', 'deep wreck', 'park'])
})

test('validation is tolerant of missing and unknown keys, strict on values', () => {
  assert.deepEqual(validateSettings({}).value, DEFAULT_SETTINGS)
  assert.deepEqual(validateSettings({ extra: 1, show: { sites: false, other: 2 } }).value.show, { ...DEFAULT_SETTINGS.show, sites: false })
  const v = validateSettings({ query: { levels: ['Advanced', 'Open Water', 'Advanced'] } })
  assert.deepEqual(v.value.query.levels, ['Open Water', 'Advanced'], 'canonical order, no duplicates')
  for (const bad of [
    null, [], { show: { sites: 'yes' } }, { query: { activity: 'swim' } }, { query: { levels: ['Expert'] } },
    { query: { kinds: 'Reef' } }, { query: { minDepth: -1 } }, { query: { maxDepth: 500 } },
    { query: { minDepth: 20, maxDepth: 10 } }
  ]) assert.equal(validateSettings(bad).ok, false, JSON.stringify(bad))
})

test('a bad settings file falls back to the defaults and says so', () => {
  const p = join(tmp(), 'settings.json')
  const errors = []
  assert.deepEqual(loadSettings(p, (m) => errors.push(m)), DEFAULT_SETTINGS)
  writeFileSync(p, '{"show":{"sites":"no"}}')
  assert.deepEqual(loadSettings(p, (m) => errors.push(m)), DEFAULT_SETTINGS)
  writeFileSync(p, 'not json')
  assert.deepEqual(loadSettings(p, (m) => errors.push(m)), DEFAULT_SETTINGS)
  assert.equal(errors.length, 2)
})

test('the query narrows sites and their moorings alike', () => {
  assert.deepEqual(served(S({ query: { activity: 'dive' } })), ['A1', 'A2', 'A9', 'W1', 'alpha reef', 'deep wreck'])
  assert.deepEqual(served(S({ query: { activity: 'snorkel' } })), ['A1', 'A2', 'A9', 'alpha reef', 'park'])
  assert.deepEqual(served(S({ query: { kinds: ['Wreck'] } })), ['W1', 'deep wreck'])
  assert.deepEqual(served(S({ query: { levels: ['Snorkel only'] } })), ['park'])
  assert.deepEqual(served(S({ show: { ...DEFAULT_SETTINGS.show, subSites: true }, query: { minDepth: 15, maxDepth: 25 } })), ['A9', 'alpha deep'])
  // a depth range hides points with no depth
  assert.ok(!served(S({ query: { minDepth: 0 } })).includes('park'))
  // feet converted in the panel round: 30 m entered as 98.425 ft -> 29.99 m still matches
  assert.deepEqual(served(S({ query: { minDepth: 29.995 } })), ['W1', 'deep wreck'])
  assert.deepEqual(served(S({ show: { sites: false, moorings: true, subSites: false } })), ['A1', 'A2', 'A9', 'W1'])
})

test('settings changes send deltas for what appears and goes, in batches', () => {
  const sent = []
  const s = service(sent)
  const r = s.updateSettings(S({ query: { kinds: ['Wreck'] } }))
  assert.deepEqual(r, { added: 0, removed: 5 })
  const values = sent.flat()
  assert.equal(values.length, 5)
  assert.ok(values.every((v) => v.value === null && v.path.startsWith('resources.waypoints.')))
  sent.length = 0
  s.updateSettings(S({ show: { sites: true, subSites: true, moorings: true } }))
  assert.equal(sent.flat().filter((v) => v.value !== null).length, 6)
  assert.ok(sent.every((b) => b.length <= DELTA_BATCH))
})

test('an edit sends one delta, for the changed waypoint and the moorings that show its name', () => {
  const sent = []
  const store = new Store(tmp(), (m) => assert.fail(m))
  const s = new Service(store, structuredClone(DEFAULT_SETTINGS), { settingsPath: join(tmp(), 's.json'), sendDelta: (v) => sent.push(v), debug() {} })
  const site = s.createEntry({ guide: 'User supplied', name: 'Mine', position: [0, 0] })
  const m = s.createEntry({ guide: 'User supplied', kind: 'mooring', parentId: site.id, name: 'M1', position: [0, 0] })
  sent.length = 0
  s.updateEntry(site.id, { name: 'Renamed', position: [0, 0] })
  assert.deepEqual(sent.flat().map((v) => v.path).sort(), [`resources.waypoints.${m.id}`, `resources.waypoints.${site.id}`].sort())
  assert.equal(s.point(m.id).waypoint.feature.properties.site, 'Renamed')
})
