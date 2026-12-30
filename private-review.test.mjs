import { test } from 'node:test'
import assert from 'node:assert/strict'
import { protectedReview } from './workers/protected-review.mjs'
import { previewScope, openQuality } from './workers/quality.mjs'
test('scope separates deferred prerequisites and refuses unready opens', () => {
  const s = {
    privateProduction: true,
    build: 'abc',
    brief: 'Test access only',
    depth: 'quick',
    areas: { functional: ['Check access'] },
  }
  assert.throws(() => previewScope(s), /readiness/)
  s.prerequisites = [
    {
      area: 'functional',
      unit: 'Check access',
      needs: ['role'],
      state: 'unknown',
    },
  ]
  assert.equal(previewScope(s).runnable, 0)
  assert.throws(() => openQuality(null, null, s), /prerequisites/)
  s.prerequisites[0].state = 'ready'
  assert.equal(previewScope(s).runnable, 1)
  s.prerequisites[0].unit = 'Other unit'
  assert.throws(() => previewScope(s))
})
test('independent private checks block wrong role, helpers, redirects and writes and return counts only', async () => {
  let handler,
    closed = false,
    redirect = false
  const paths = []
  const frame = {}
  const origin = 'https://example.test'
  const req = async (path, type = 'fetch', method = 'GET') =>
    handler({
      request: () => ({
        url: () => origin + path,
        resourceType: () => type,
        method: () => method,
        frame: () => frame,
      }),
      abort: async () => null,
      fetch: async ({ maxRedirects }) => {
        assert.equal(maxRedirects, 0)
        paths.push(path)
        return { status: () => (redirect ? 302 : 200) }
      },
      fulfill: async () => {},
    })
  const page = {
    mainFrame: () => frame,
    url: () => origin + '/reports',
    locator: () => ({
      isVisible: async () => true,
      waitFor: async () => {},
      count: async () => 2,
      innerText: () => {
        throw Error('Private record')
      },
    }),
    goto: async () => {
      await req('/reports', 'document')
      await req('/people/map')
      await req('/reports', 'document', 'POST')
      await req('/reports?name=private', 'document')
      return { ok: () => true }
    },
  }
  const browser = {
    newContext: async () => ({
      routeWebSocket: async () => {},
      route: async (_, h) => (handler = h),
      newPage: async () => page,
      close: async () => (closed = true),
    }),
  }
  const scope = {
    origin,
    role: 'admin',
    pages: ['/reports'],
    checks: { rows: 'li' },
    identity: '.admin',
  }
  const session = { role: 'admin', storageState: {} }
  const run = (path, role = 'admin') =>
    protectedReview(browser, scope, { ...session, role }, [
      { page: path, checks: ['rows'] },
    ])
  await assert.rejects(run('/people/map'))
  await assert.rejects(run('/reports', 'other'))
  assert.deepEqual(await run('/reports'), { counts: [[2]], blocked: 3 })
  assert.deepEqual(paths, ['/reports'])
  assert.ok(closed)
  redirect = true
  await assert.rejects(run('/reports'), /Protected check stopped/)
})
