import assert from 'node:assert/strict'
import { checkLinks } from './workers/link-check.mjs'
const scope = {
  site: { origin: 'https://example.org', build: 'test' },
  prefix: '/news',
  paths: ['/news/a', '/news/b'],
  remaining: 2,
}
let calls = 0
const probe = async () => {
  calls++
  return 429
}
const { digest } = await checkLinks('link-preview', scope, probe)
for (const changes of [
  { remaining: 1 },
  { prefix: '/' },
  { paths: ['/newsroom'] },
  { paths: ['//other.org'] },
  { paths: ['/news/a?identity=1'] },
])
  await assert.rejects(
    checkLinks('link-check', { ...scope, approval: digest, ...changes }, probe),
  )
assert.equal(calls, 0)
const result = await checkLinks(
  'link-check',
  { ...scope, approval: digest },
  probe,
)
assert.equal(calls, 1)
assert.equal(result.unchecked, 1)
assert.equal(result.results[0].outcome, 'unverified')
assert.equal(result.rendered, false)
