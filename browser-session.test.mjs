import test from 'node:test'
import assert from 'node:assert/strict'
import { publicResource, openBrowser } from './workers/visitor.mjs'
for (const engine of ['chromium', 'firefox', 'webkit'])
  test('Managed practice in ' + engine, async () => {
    const session = await openBrowser(
      {
        site: { origin: 'https://library.test', build: 'practice-1' },
        engine,
        persona: 'visitor',
        viewport: 'desktop',
        interactive: true,
        paths: ['/', '/hours'],
        staticPrefixes: [],
        assets: [],
        apiPrefixes: [],
      },
      true,
      () => true,
    )
    try {
      const home = await session.act('open', ['/'])
      assert.equal(home.engine, engine)
      assert.equal(home.contentWithheld, false)
      assert.ok((await session.act('read', [])).text.length)
      assert.ok((await session.act('shot', [])).png.length)
    } finally {
      await session.close()
    }
  })

import { captureCheck } from './workers/capture-check.mjs'
test('Layout-only never returns private verification pixels', async () => {
  const bytes = Buffer.from('private synthetic bulletin')
  const page = {
    url: () => 'https://library.test/',
    viewportSize: () => ({ width: 400, height: 800 }),
    locator: () => null,
    getByText: () => null,
    screenshot: async () => bytes,
    context: () => ({ browser: () => null }),
  }
  const check = {
    origin: 'https://library.test',
    role: 'member',
    attempt: 'test',
    build: '1',
    viewport: 'phone',
    language: 'en',
  }
  const result = await captureCheck(page, check, '1', 'phone', 'en', {
    layoutOnly: true,
    publicPage: true,
  })
  assert.ok(result.evidence.digest)
  assert.equal(result.bytes, undefined)
  assert.ok(bytes.every((n) => n === 0))
})

test('Next assets, flight and selected JSON are restricted to the approved public site', () => {
  const origin = 'https://sample.test'
  const scope = {
    site: { origin },
    staticPrefixes: ['/_next/static/'],
    assets: ['/photos/a.jpg'],
    paths: ['/news'],
    interactive: true,
    publicStatic: true,
    publicData: ['/data.json'],
  }
  const check = (path, type = 'image') =>
    publicResource(scope, origin + path, type, { rsc: '1' })
  assert.equal(
    check('/_next/static/chunks/app/%5Bslug%5D/a.js?v=v1', 'script'),
    'script',
  )
  assert.equal(check('/news?_rsc=abc', 'fetch'), 'flight')
  assert.equal(check('/other?_rsc=abc', 'fetch'), undefined)
  assert.equal(check('/data.json', 'xhr'), 'json')
  assert.equal(check('/other.json', 'xhr'), undefined)
  assert.equal(check('/_next/image?url=%2Fphotos%2Fa.jpg&w=400&q=70'), 'image')
  for (const url of ['//remote.test/a.jpg', '/other.jpg', '/photos/../a.jpg'])
    assert.equal(
      check('/_next/image?url=' + encodeURIComponent(url) + '&w=400&q=70'),
      undefined,
    )
  scope.publicStatic = false
  assert.equal(check('/news?_rsc=abc', 'fetch'), undefined)
})
