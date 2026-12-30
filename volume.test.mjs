import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, related } from './workers/triage.mjs'
import { sensitive } from './workers/reporting.mjs'
test('protect credentials without rejecting prose', () => {
  assert.equal(sensitive.test('a talebearer reveals secrets'), false)
  for (const t of [
    'Bearer abc',
    'bearer\tvalue',
    'cookie=value',
    'token = abc',
    'secret: value',
    'password',
    'api_key=value',
  ])
    assert.ok(sensitive.test(t))
})
test('compare one-second discrepancies across languages without conflating layout', () => {
  const a = describe(
    {
      title: 'Video shows two lengths',
      observed: '0:00 / 1:38:12 | 1:38:13',
      expected: 'Match',
    },
    '/nl/watch/a',
  )
  const b = describe(
    {
      title: 'Audio player and page show different durations',
      observed: '1:18:41 against 1:18:42',
      expected: 'Match',
    },
    '/fr/watch/b',
  )
  const c = describe(
    {
      title: 'Duration badge covers a face',
      observed: 'Badge on thumbnail',
      expected: 'Move',
    },
    '/watch/c',
  )
  assert.ok(related(a, b))
  assert.equal(related(a, c), undefined)
})
