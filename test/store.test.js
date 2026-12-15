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
    { guide: GUIDE, key: guideKey(GUIDE), sites: 3, subSites: 1, moorings: 4, locked: 8, images: 0, dependents: 0 }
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
    () => s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'M2', parentId: newId(), position: [0, 0] }),
    ValidationError,
    'a parent must be stored'
  )
  assert.throws(
    () => s.create({ guide: USER_GUIDE, kind: 'subSite', name: 'S', parentId: m.id, position: [0, 0] }),
    ValidationError,
    'a sub-site’s parent is a site'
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

test('a parent may be in another guide; deleting that guide leaves the child waiting for it', () => {
  const s = loaded()
  // a user mooring and sub-site under the locked guide's sites
  const m = s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'New buoy', parentId: ID.alpha, position: [-81, 24.5] })
  const sub = s.create({ guide: USER_GUIDE, kind: 'subSite', name: 'East end', parentId: ID.alpha, position: [-81, 24.5] })
  const m2 = s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'Sub buoy', parentId: ID.deep, position: [-81, 24.5] })
  assert.ok(m.id && sub.id && m2.id)
  assert.equal(s.listGuides().find((g) => g.guide === GUIDE).dependents, 3)
  assert.equal(s.listGuides().find((g) => g.guide === USER_GUIDE).dependents, 0)
  assert.throws(() => s.update(sub.id, { name: 'x', position: [0, 0], kind: 'subSite', parentId: sub.id }), ValidationError, 'not its own parent')

  // re-importing the guide: delete, then submit with the same ids
  s.deleteGuide(GUIDE)
  assert.equal(s.get(m.id).parentId, ID.alpha, 'the child keeps its parent id')
  const edited = s.update(m.id, { kind: 'mooring', name: 'New buoy 2', parentId: ID.alpha, position: [-81, 24.5] })
  assert.equal(edited.name, 'New buoy 2', 'a child whose parent is gone can still be edited')
  assert.throws(
    () => s.update(m.id, { kind: 'mooring', name: 'x', parentId: newId(), position: [0, 0] }),
    ValidationError,
    'but not moved to a parent that is not stored'
  )
  s.submitGuide(GUIDE, structuredClone(ENTRIES))
  assert.equal(s.listGuides().find((g) => g.guide === GUIDE).dependents, 3, 'the link comes back')

  // a submission may name a parent in another stored guide
  const other = s.submitGuide('Other', [{ id: newId(), kind: 'mooring', name: 'Theirs', parentId: ID.alpha, position: [0, 0] }])
  assert.equal(other[0].parentId, ID.alpha)
  assert.throws(() => s.delete(ID.alpha), ConflictError, 'still locked and a parent')
})

test('a guide re-submitted with a parent of another kind: the child is unlinked, everything reloads, nothing is overwritten', () => {
  const { projectAll } = require('../plugin/project')
  const dir = tmp()
  const s = new Store(dir, noErrors)
  s.submitGuide(GUIDE, structuredClone(ENTRIES))
  const m = s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'My buoy', parentId: ID.alpha, position: [-81, 24.5] })
  const sub = s.create({ guide: USER_GUIDE, kind: 'subSite', name: 'My part', parentId: ID.alpha, position: [-81, 24.5] })

  // while the guide is gone, the kind can't change on an unchanged parent id (it can't be checked)
  s.deleteGuide(GUIDE)
  assert.throws(() => s.update(m.id, { kind: 'subSite', name: 'x', parentId: ID.alpha, position: [0, 0] }), ValidationError)

  // the guide comes back with alpha as a mooring (under its own sub-site)
  const changed = structuredClone(ENTRIES).map((e) => (e.id === ID.alpha ? { ...e, kind: 'mooring', parentId: ID.deep } : e))
  for (const e of changed) if (e.parentId === ID.alpha) e.parentId = ID.wreck
  changed.find((e) => e.id === ID.deep).parentId = ID.wreck
  s.submitGuide(GUIDE, changed)
  const src = { all: () => s.all(), get: (id) => s.get(id), hasImage: () => false, imageUrl: () => '' }
  const byId = Object.fromEntries(projectAll(src).map((p) => [p.id, p.waypoint.feature.properties]))
  assert.equal(byId[m.id].siteId, undefined, 'a mooring under a mooring is not linked')
  assert.equal(byId[sub.id].parentSiteId, undefined, 'a sub-site under a mooring is not linked')
  // G8: the unlinked children stay editable with the same kind and parent (a host's Move, say)
  assert.deepEqual(s.update(m.id, { ...m, position: [1, 1] }).position, [1, 1])
  assert.deepEqual(s.update(sub.id, { ...sub, name: 'Renamed part' }).name, 'Renamed part')
  assert.throws(() => s.update(m.id, { ...m, kind: 'subSite' }), ValidationError, 'a kind change is still checked (alpha is now a mooring)')

  // a restart loads every guide, whatever the folder order, and a new user site adds to the user guide
  const errors = []
  const again = new Store(dir, (e) => errors.push(e))
  assert.deepEqual(errors, [])
  assert.equal(again.all().length, ENTRIES.length + 2)
  again.create({ guide: USER_GUIDE, name: 'New one', position: [0, 0] })
  assert.equal(new Store(dir, noErrors).all().filter((e) => e.guide === USER_GUIDE).length, 3)
})

test('a guide on disk that failed to load is never overwritten by a new entry', () => {
  const dir = tmp()
  const s = new Store(dir, noErrors)
  s.create({ guide: USER_GUIDE, name: 'Mine', position: [0, 0] })
  const f = join(dir, guideKey(USER_GUIDE), 'entries.json')
  require('node:fs').writeFileSync(f, '{"format":1,"guide":"User supplied","entries":[{"name":"broken"}]}')
  const broken = new Store(dir, () => undefined)
  assert.throws(() => broken.create({ guide: USER_GUIDE, name: 'New', position: [0, 0] }), ConflictError)
  assert.match(readFileSync(f, 'utf8'), /broken/)
})

test('a guide whose parents are in a guide that is gone still loads', () => {
  const dir = tmp()
  const s = new Store(dir, noErrors)
  s.submitGuide(GUIDE, structuredClone(ENTRIES))
  s.create({ guide: USER_GUIDE, kind: 'mooring', name: 'New buoy', parentId: ID.alpha, position: [-81, 24.5] })
  s.deleteGuide(GUIDE)
  const again = new Store(dir, noErrors)
  assert.equal(again.all().length, 1)
  assert.equal(again.all()[0].parentId, ID.alpha)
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
