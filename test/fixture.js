// A small repository for the tests: one locked guide with sites, a sub-site
// and moorings.
const { mkdtempSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const ID = {
  alpha: '11111111-1111-4111-8111-111111111111',
  deep: '22222222-2222-4222-8222-222222222222',
  wreck: '33333333-3333-4333-8333-333333333333',
  park: '44444444-4444-4444-8444-444444444444',
  a1: '55555555-5555-4555-8555-555555555555',
  a2: '66666666-6666-4666-8666-666666666666',
  a9: '77777777-7777-4777-8777-777777777777',
  w1: '88888888-8888-4888-8888-888888888888'
}

const site = (id, name, over = {}) => ({
  id,
  kind: 'site',
  name,
  position: [-81.0, 24.5],
  description: 'A short summary.',
  siteKind: 'Reef',
  snorkeling: true,
  scuba: true,
  level: 'Open Water',
  bottomDepth: 6.1,
  area: 'Test Key',
  siteType: 'Shallow reef',
  difficulty: 'Easy',
  current: 'Moderate',
  depthRating: 'Easy',
  reef: 'Good',
  fauna: 'Excellent',
  accessMode: 'boat',
  accessFrom: 'Harbour',
  accessDistance: 9000,
  reference: 'page 12',
  guideText: 'The book says *things*.',
  images: ['alpha-image1.jpg'],
  locked: true,
  ...over
})

const mooring = (id, name, parentId, position) => ({ id, kind: 'mooring', name, parentId, position, locked: true })

/** The guide as a submission: what a pipeline PUTs. */
const GUIDE = 'Test Guide'
const ENTRIES = [
  site(ID.alpha, 'alpha reef'),
  site(ID.deep, 'alpha deep', {
    kind: 'subSite',
    parentId: ID.alpha,
    guideText: undefined,
    images: [],
    bottomDepth: 20,
    position: [-81.01, 24.49]
  }),
  site(ID.wreck, 'deep wreck', { siteKind: 'Wreck', snorkeling: false, level: 'Advanced', bottomDepth: 30, position: [-80.9, 24.6] }),
  site(ID.park, 'park', { siteKind: 'Other', level: 'Snorkel only', scuba: false, bottomDepth: undefined, position: [-80.0, 25.2] }),
  mooring(ID.a1, 'A1', ID.alpha, [-81.001, 24.5]),
  mooring(ID.a2, 'A2', ID.alpha, [-81.0, 24.501]),
  mooring(ID.a9, 'A9', ID.deep, [-81.01, 24.49]),
  mooring(ID.w1, 'W1', ID.wreck, [-80.9, 24.6])
].map((e) => JSON.parse(JSON.stringify(e)))

/** A minimal JPEG header: enough for the store's check. */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10])

const tmp = () => mkdtempSync(join(tmpdir(), 'dive-sites-'))

module.exports = { ID, GUIDE, ENTRIES, JPEG, site, mooring, tmp }
