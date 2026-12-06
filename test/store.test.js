// Tests run against the compiled plugin/ (npm test builds it first).
const test = require('node:test')
const assert = require('node:assert/strict')
const { existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

const { Store, ConflictError, NotFoundError, ValidationError, guideKey } = require('../plugin/store')
const { validateEntry, USER_GUIDE } = require('../plugin/model')
const { UUID_RE, newId } = require('../plugin/ids')
const { ID, GUIDE, ENTRIES, JPEG, tmp } = require('./fixture')

const noErrors = (m) => assert.fail(`unexpected error: ${m}`)
const loaded = () => {
  const s = new Store(tmp(), noErrors)
  s.submitGuide(GUIDE, structuredClone(ENTRIES))
  return s
}

test('an entry: locked defaults to false, a missing id is made, unknown keys are dropped', () => {
  const e = validateEntry({ guide: 'G', name: 'x', position: [-81, 24.5], extra: 1 }, newId)
  assert.equal(e.locked, false)
  assert.equal(e.kind, 'site')
  assert.match(e.id, UUID_RE)
  assert.ok(!('extra' in e))
  const up = validateEntry({ id: ID.alpha.toUpperCase(), guide: 'G', name: 'x', position: [0, 0] }, newId)
  assert.equal(up.id, ID.alpha, 'ids are stored lower case')
  for (const bad of [
    { name: 'x', position: [0, 0] },
    { guide: 'G', position: [0, 0] },
    { guide: 'G', name: 'x', position: [200, 0] },
    { guide: 'G', name: 'x', position: [0, 0], id: 'not-a-uuid' },
    { guide: 'G', name: 'x', position: [0, 0], id: '11111111-1111-1111-8111-111111111111' },
    { guide: 'G', name: 'x', position: [0, 0], locked: 'yes' },
    { guide: 'G', name: 'x', position: [0, 0], level: 'Expert' },
    { guide: 'G', name: 'x', position: [0, 0], bottomDepth: -1 },
    { guide: 'G', name: 'x', position: [0, 0], kind: 'mooring' },
    { guide: 'G', name: 'x', position: [0, 0], parentId: ID.alpha },
    { guide: ' G', name: 'x', position: [0, 0] },
    { guide: 'G', name: 'x', position: [0, 0], images: ['../x.jpg'] }
  ])
    assert.throws(() => validateEntry(bad, newId), ValidationError, JSON.stringify(bad))
})

test('a submitted guide is stored, reloads from disk, and is listed', () => {
  const dir = tmp()
  const s = new Store(dir, noErrors)
  assert.equal(s.submitGuide(GUIDE, structuredClone(ENTRIES)).length, ENTRIES.length)
  assert.ok(existsSync(join(dir, guideKey(GUIDE), 'entries.json')))
  const again = new Store(dir, noErrors)
  assert.deepEqual(again.all().map((e) => e.id).sort(), ENTRIES.map((e) => e.id).sort())
  assert.deepEqual(again.listGuides(), [
    { guide: GUIDE, key: guideKey(GUIDE), sites: 3, subSites: 1, moorings: 4, locked: 8, images: 0 }
  ])
  assert.equal(again.get(ID.deep.toUpperCase()).name, 'alpha deep')
})

test('a guide submission is all or nothing', () => {
  const s = loaded()
  assert.throws(() => s.submitGuide(GUIDE, []), ConflictError, 'an existing guide must be deleted first')
  assert.throws(() => s.submitGuide('Other', [{ ...ENTRIES[0] }]), ConflictError, 'an id another guide uses')
  const dup = [ENTRIES[0], { ...ENTRIES[0], name: 'again' }].map((e) => ({ ...e, id: '99999999-9999-4999-8999-999999999999' }))
  assert.throws(() => new Store(tmp(), noErrors).submitGuide('X', dup), ConflictError)
  const orphan = [{ ...ENTRIES[1], id: newId(), parentId: newId() }]
  assert.throws(() => new Store(tmp(), noErrors).submitGuide('X', orphan), ValidationError)
  const wrongParent = [ENTRIES[4], { ...ENTRIES[1], parentId: ID.a1 }]
  assert.throws(() => new Store(tmp(), noErrors).submitGuide('X', wrongParent), ValidationError, 'a mooring is no sub-site parent')
  assert.throws(() => new Store(tmp(), noErrors).submitGuide('X', [{ ...ENTRIES[0], guide: 'Y' }]), ValidationError)
  assert.throws(() => new Store(tmp(), noErrors).submitGuide('X', { not: 'a list' }), ValidationError)
  assert.equal(s.listGuides().length, 1)
})

test('locked entries refuse single edits and deletes; deleting the guide removes them', () => {
  const s = loaded()
  assert.throws(() => s.update(ID.wreck, { name: 'x' }), ConflictError)
  assert.throws(() => s.delete(ID.w1), ConflictError)
  assert.equal(s.deleteGuide(GUIDE).length, ENTRIES.length)
  assert.equal(s.all().length, 0)
  assert.throws(() => s.deleteGuide(GUIDE), NotFoundError)
})

test('user entries: create, update, delete, with parent rules', () => {
  const s = new Store(tmp(), noErrors)
  const a = s.create({ guide: USER_GUIDE, name: 'My reef', position: [-81, 24.5], bottomDepth: 9 })
  assert.equal(a.locked, false)
  const m = s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'M1', parentId: a.id, position: [-81, 24.5] })
  assert.throws(() => s.create({ ...m }), ConflictError, 'the id is taken')
  assert.throws(
    () => s.create({ guide: 'Elsewhere', kind: 'mooring', name: 'M2', parentId: a.id, position: [0, 0] }),
    ValidationError,
    'a parent is in the same guide'
  )
  const u = s.update(a.id, { name: 'My reef 2', position: [-81.1, 24.6] })
  assert.equal(u.guide, USER_GUIDE, 'a missing guide keeps the entry’s own')
  assert.equal(u.bottomDepth, undefined, 'an update replaces the entry')
  assert.throws(() => s.update(a.id, { name: 'x', position: [0, 0], guide: 'Other' }), ConflictError)
  assert.throws(() => s.update(a.id, { name: 'x', position: [0, 0], kind: 'mooring', parentId: m.id }), ValidationError)
  assert.throws(() => s.delete(a.id), ConflictError, 'children first')
  s.delete(m.id)
  s.delete(a.id)
  assert.equal(s.listGuides().length, 0, 'an empty guide goes')
  assert.throws(() => s.delete(a.id), NotFoundError)
  // a user can lock an entry
  const b = s.create({ guide: USER_GUIDE, name: 'Keep', position: [0, 0] })
  s.update(b.id, { name: 'Keep', position: [0, 0], locked: true })
  assert.throws(() => s.delete(b.id), ConflictError)
})

test('images: JPEG only, safe names, stored under the guide', () => {
  const dir = tmp()
  const s = new Store(dir, noErrors)
  s.submitGuide(GUIDE, structuredClone(ENTRIES))
  s.putImage(GUIDE, 'alpha-image1.jpg', JPEG)
  assert.ok(s.hasImage(GUIDE, 'alpha-image1.jpg'))
  assert.deepEqual(readFileSync(join(s.imageDir(guideKey(GUIDE)), 'alpha-image1.jpg')), JPEG)
  assert.throws(() => s.putImage(GUIDE, '../x.jpg', JPEG), ValidationError)
  assert.throws(() => s.putImage(GUIDE, 'x.png', JPEG), ValidationError)
  assert.throws(() => s.putImage(GUIDE, 'x.jpg', Buffer.from('GIF89a')), ValidationError)
  assert.throws(() => s.putImage('Nope', 'x.jpg', JPEG), NotFoundError)
  assert.equal(s.imageDir('../..'), undefined)
  assert.ok(new Store(dir, noErrors).hasImage(GUIDE, 'alpha-image1.jpg'), 'images reload')
})

test('a damaged guide file is reported and skipped', () => {
  const dir = tmp()
  new Store(dir, noErrors).submitGuide(GUIDE, structuredClone(ENTRIES))
  const f = join(dir, guideKey(GUIDE), 'entries.json')
  require('node:fs').writeFileSync(f, '{"format":1,"guide":"Test Guide","entries":[{"name":"x"}]}')
  const errors = []
  const s = new Store(dir, (m) => errors.push(m))
  assert.equal(s.all().length, 0)
  assert.equal(errors.length, 1)
})
