// The OpenAPI definition against the routes, the code and real responses.
const test = require('node:test')
const assert = require('node:assert/strict')
const Ajv = require('ajv').default

const plugin = require('../plugin/index')
const { validateEntry } = require('../plugin/model')
const { ID, GUIDE, ENTRIES, JPEG, site, tmp } = require('./fixture')

/** The plugin on a fake server: each registered route with its access level, called like Express would. */
function running() {
  const errors = []
  const p = plugin({
    debug() {},
    error: (m) => errors.push(m),
    getDataDirPath: () => tmp(),
    handleMessage() {},
    registerResourceProvider() {}
  })
  const routes = {}
  const registrar = (access) =>
    Object.fromEntries(
      ['get', 'put', 'post', 'delete'].map((m) => [m, (path, h) => (routes[`${m} ${path.replace(/:(\w+)/g, '{$1}')}`] = { access, h })])
    )
  p.registerWithRouter({ ...registrar('admin'), access: registrar })
  return { p, routes, errors }
}

async function call(routes, key, { params = {}, body, headers = {}, raw } = {}) {
  const res = { code: 200, status: (c) => ((res.code = c), res), json: (b) => (res.body = b) }
  const on = (ev, cb) => {
    if (ev === 'data' && raw) cb(raw)
    if (ev === 'end') setImmediate(cb)
  }
  await routes[key].h({ params, body: structuredClone(body), headers, on }, res)
  return res
}

const operations = (doc) =>
  Object.entries(doc.paths).flatMap(([path, item]) =>
    Object.entries(item)
      .filter(([m]) => m !== 'parameters')
      .map(([m, op]) => ({ key: `${m} ${path}`, op, item }))
  )

/** The definition with every object closed, so a response member it doesn't describe fails. */
function closed(v) {
  if (Array.isArray(v)) return v.map(closed)
  if (!v || typeof v !== 'object') return v
  const out = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, closed(x)]))
  if (v.type === 'object' && v.properties) out.additionalProperties = false
  return out
}

/** Checks a value against a schema of the definition. */
function checker(doc) {
  const ajv = new Ajv({ strict: false, allErrors: true })
  ajv.addSchema({ $id: 'doc', ...closed(doc) })
  return (schema, value, what) => {
    const rebased = JSON.parse(JSON.stringify(closed(schema)).replaceAll('"#/', '"doc#/'))
    const ok = ajv.compile(rebased)
    assert.ok(ok(value), `${what}: ${ajv.errorsText(ok.errors)}`)
  }
}

test('OpenAPI: the definition is valid, and available before the plugin starts', async () => {
  const { Validator } = await import('@seriousme/openapi-schema-validator')
  const { p } = running()
  const doc = p.getOpenApi()
  const r = await new Validator().validate(structuredClone(doc))
  assert.ok(r.valid, JSON.stringify(r.errors))
  assert.equal(doc.info.version, require('../package.json').version)
  assert.deepEqual(doc.servers, [{ url: `/plugins/${p.id}` }])
  const ids = operations(doc).map((o) => o.op.operationId)
  assert.equal(new Set(ids).size, ids.length, 'operation ids are unique')
})

test('OpenAPI: describes every route and no other, reads open to read-only users', () => {
  const { p, routes } = running()
  const ops = operations(p.getOpenApi())
  assert.deepEqual(ops.map((o) => o.key).sort(), Object.keys(routes).sort())
  for (const { key, item } of ops) {
    assert.equal(routes[key].access, key.startsWith('get ') ? 'readonly' : 'readwrite', key)
    const named = [...key.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
    assert.deepEqual((item.parameters ?? []).map((x) => x.name), named, `${key} parameters`)
  }
})

test('OpenAPI: the entry schema and the validator agree', () => {
  const { p } = running()
  const doc = p.getOpenApi()
  const check = checker(doc)
  const { EntryInput, Entry } = doc.components.schemas
  const full = site(ID.alpha, 'full', { guide: GUIDE, parentId: ID.wreck, kind: 'subSite' })
  assert.deepEqual(Object.keys(full).sort(), Object.keys(Entry.properties).sort(), 'the sample sets every field')
  check(Entry, validateEntry(full, () => ID.deep), 'a full entry')

  const base = { name: 'x', position: [0, 0], guide: GUIDE }
  const valid = (v) => {
    try {
      return !!validateEntry(v, () => ID.deep)
    } catch {
      return false
    }
  }
  const matches = (v) => {
    try {
      check(EntryInput, v, '')
      return true
    } catch {
      return false
    }
  }
  const agree = (v, ok, what) => {
    assert.equal(valid(v), ok, `${what} in the validator`)
    assert.equal(matches(v), ok, `${what} in the schema`)
  }

  // every documented limit and allowed value: the last one taken, the first one refused
  let checked = 0
  for (const [field, s] of Object.entries(EntryInput.properties)) {
    const cases = []
    if (s.maxLength) cases.push(['x'.repeat(s.maxLength), true], ['x'.repeat(s.maxLength + 1), false])
    if (s.maximum) cases.push([0, true], [-0.1, false], [s.maximum, true], [s.maximum + 0.1, false])
    // a kind other than `site` needs a parent, which the schema only describes
    if (s.enum) cases.push(...(field === 'kind' ? ['site'] : s.enum).map((v) => [v, true]), ['nope', false])
    if (s.type === 'boolean') cases.push([true, true], [false, true], ['no', false])
    for (const [v, ok] of cases) agree({ ...base, [field]: v }, ok, `${field} = ${JSON.stringify(v).slice(0, 40)}`)
    if (cases.length) checked++
  }
  assert.equal(checked, Object.keys(EntryInput.properties).length - 4, 'all but id, parentId, position and images')
  for (const [field, good, bad] of [
    ['name', ' x ', '  '],
    ['guide', 'a b', ' a'],
    ['guide', 'a', 'a '],
    ['id', ID.alpha.toUpperCase(), '11111111-1111-1111-8111-111111111111'],
    ['images', ['a-1.jpg'], ['../a.jpg']],
    ['position', [-180, 90], [-180.1, 0]],
    ['position', [180, -90], [0]]
  ]) {
    agree({ ...base, [field]: good }, true, `${field} = ${JSON.stringify(good)}`)
    agree({ ...base, [field]: bad }, false, `${field} = ${JSON.stringify(bad)}`)
  }

  // required members and defaults
  // (the API fills in a missing guide, so the schema doesn't require it)
  assert.ok(!EntryInput.required.includes('guide'))
  for (const k of ['name', 'position']) {
    const { [k]: _, ...rest } = base
    agree(rest, false, `no ${k}`)
  }
  const least = validateEntry(base, () => ID.deep)
  assert.deepEqual(Object.keys(least).sort(), [...Entry.required].sort(), 'a stored entry always has these')
  for (const k of ['kind', 'locked']) assert.equal(least[k], EntryInput.properties[k].default, `${k} default`)
})

test('OpenAPI: every operation, its example and its errors behave as described', async () => {
  const { p, routes, errors } = running()
  const doc = p.getOpenApi()
  const check = checker(doc)
  const ops = Object.fromEntries(operations(doc).map((o) => [o.key, o.op]))
  const seen = new Set()
  const codes = new Set()
  const example = (key) => ops[key].requestBody.content['application/json'].example
  /** Calls a route, expects the code, and checks the body against what that code documents. */
  const run = async (key, code, req) => {
    const res = await call(routes, key, req)
    assert.equal(res.code, code, `${key}: ${JSON.stringify(res.body)}`)
    let r = ops[key].responses[code]
    assert.ok(r, `${key} documents ${code}`)
    if (r.$ref) r = doc.components.responses[r.$ref.split('/').pop()]
    check(r.content['application/json'].schema, res.body, `${key} ${code}`)
    codes.add(`${key} ${code}`)
    if (code < 300) seen.add(key)
    return res.body
  }

  for (const key of Object.keys(routes)) await run(key, 503)
  p.start({})

  // the guide example, with the image it names
  const G = '/api/guides/{guide}'
  const guide = { guide: 'Example Guide' }
  const [imageType] = Object.keys(ops[`put ${G}/images/{file}`].requestBody.content)
  const jpeg = { headers: { 'content-type': imageType }, raw: JPEG }
  for (const e of example(`put ${G}`)) check(doc.components.schemas.EntryInput, e, 'the guide example')
  await run(`put ${G}`, 201, { params: guide, body: example(`put ${G}`) })
  await run(`put ${G}`, 409, { params: guide, body: [] })
  await run(`put ${G}`, 400, { params: { guide: 'Other' }, body: [{}] })
  const file = example(`put ${G}`)[0].images[0]
  await run(`put ${G}/images/{file}`, 200, { params: { ...guide, file }, ...jpeg })
  await run(`put ${G}/images/{file}`, 400, { params: { ...guide, file: 'A.png' }, ...jpeg })
  await run(`put ${G}/images/{file}`, 404, { params: { guide: 'Nowhere', file }, ...jpeg })
  await run(`put ${G}/images/{file}`, 415, { params: { ...guide, file } })
  await call(routes, `put ${G}`, { params: { guide: GUIDE }, body: ENTRIES })
  const guides = await run('get /api/guides', 200)
  assert.equal(guides.guides.length, 2)

  for (const name of ['Entry', 'EntryBrief', 'Guide']) check(doc.components.schemas[name], doc.components.schemas[name].example, `the ${name} example`)

  // single entries
  const S = '/api/sites/{id}'
  // (the mooring's parent is in the guide example, stored above)
  for (const { summary, value } of Object.values(ops['post /api/sites'].requestBody.content['application/json'].examples)) {
    check(doc.components.schemas.EntryInput, value, summary)
    const { entry: added } = await run('post /api/sites', 201, { body: value })
    assert.equal(added.guide, value.guide)
    await call(routes, `delete ${S}`, { params: { id: added.id } })
  }
  const { entry } = await run('post /api/sites', 201, { body: { name: 'My reef', position: [0, 0] } })
  assert.equal(entry.guide, 'User supplied')
  await run('post /api/sites', 400, { body: {} })
  await run('post /api/sites', 409, { body: entry })
  await run('get /api/sites', 200)
  const params = { id: entry.id }
  await run(`get ${S}`, 200, { params })
  await run(`get ${S}`, 404, { params: { id: ID.alpha.replace('1', '2') } })
  check(doc.components.schemas.EntryInput, example(`put ${S}`), 'the replace example')
  const { entry: replaced } = await run(`put ${S}`, 200, { params, body: example(`put ${S}`) })
  assert.equal(replaced.id, entry.id, 'the id comes from the URL')
  const { entry: shorter } = await run(`put ${S}`, 200, { params, body: { name: 'Short', position: [0, 0] } })
  assert.deepEqual(Object.keys(shorter).sort(), ['guide', 'id', 'kind', 'locked', 'name', 'position'], 'a field left out is removed')
  await run(`put ${S}`, 400, { params, body: {} })
  await run(`put ${S}`, 409, { params: { id: ID.alpha }, body: entry })
  await run(`put ${S}`, 404, { params: { id: 'nope' }, body: entry })
  await run(`delete ${S}`, 409, { params: { id: ID.alpha } })
  await run(`delete ${S}`, 200, { params })
  await run(`delete ${S}`, 404, { params })

  // the panel's
  await run('get /api/status', 200)
  await run('get /api/settings', 200)
  check(doc.components.schemas.Settings, example('put /api/settings'), 'the settings example')
  await run('put /api/settings', 200, { body: example('put /api/settings') })
  await run('put /api/settings', 200, { body: { query: { levels: ['Open Water'], minDepth: 3 } } })
  await run('put /api/settings', 400, { body: { query: { activity: 'swim' } } })

  await run(`delete ${G}`, 200, { params: guide })
  await run(`delete ${G}`, 404, { params: guide })
  assert.deepEqual([...seen].sort(), Object.keys(routes).sort(), 'every route succeeded once')
  // 401 and 413 are the server's, and 500 is for what shouldn't happen
  const documented = operations(doc).flatMap(({ key, op }) => Object.keys(op.responses).map((c) => `${key} ${c}`))
  assert.deepEqual([...codes].sort(), documented.filter((k) => !/ (401|413|500)$/.test(k)).sort(), 'every documented code was returned, and no other')
  assert.deepEqual(errors, [])
})
