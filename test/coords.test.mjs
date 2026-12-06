import test from 'node:test'
import assert from 'node:assert/strict'

import { formatLat, formatLon, parseCoord } from '../web/src/coords.ts'

test('coordinates parse in the forms chart plotters use', () => {
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`)
  near(parseCoord('24.5', 'lat'), 24.5)
  near(parseCoord('-81.25', 'lon'), -81.25)
  near(parseCoord("24° 30.000' N", 'lat'), 24.5)
  near(parseCoord('24 30 S', 'lat'), -24.5)
  near(parseCoord('W 81 15', 'lon'), -81.25)
  near(parseCoord('81°15′0″W', 'lon'), -81.25)
  near(parseCoord('24 30 36 N', 'lat'), 24.51)
  near(parseCoord('24,5', 'lat'), 24.5)
  for (const [t, axis] of [['', 'lat'], ['91', 'lat'], ['24 30 E', 'lat'], ['81 15 N', 'lon'], ['24 61', 'lat'], ['24.5 30', 'lat'], ['-24 N', 'lat'], ['abc', 'lat'], ['1 2 3 4', 'lat']])
    assert.equal(parseCoord(t, axis), undefined, `${t} (${axis})`)
})

test('coordinates show as degrees and decimal minutes, and parse back', () => {
  assert.equal(formatLat(24.5), '24° 30.000′ N')
  assert.equal(formatLon(-81.25), '81° 15.000′ W')
  assert.equal(formatLat(-0.9999999), '1° 0.000′ S')
  for (const v of [24.123456, -81.987654]) assert.ok(Math.abs(parseCoord(formatLat(v), 'lat') - v) < 1e-5)
})
