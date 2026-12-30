// Issue Reporting and Task Management as an operator sets them, with made-up projects.
// Every receiver is a stand-in, and any other request fails the test.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = mkdtempSync(join(tmpdir(), 'pp-connections-'))
process.on('exit', () => rmSync(root, { recursive: true, force: true }))
const file = (key, name = 'proof.sqlite') => join(root, 'projects', key, name)
const keep = (path, value) =>
  writeFileSync(
    path,
    typeof value === 'string' ? value : JSON.stringify(value),
    { mode: 0o600 },
  )
const [alphaId, betaId] = [randomUUID(), randomUUID()]
const sites = {
  alpha: 'https://alpha.example.org',
  beta: 'https://beta.example.net',
}
for (const key of ['studio', 'alpha', 'alpha-fresh', 'beta', 'plain'])
  mkdirSync(file(key, 'private'), { recursive: true, mode: 0o700 })
const home = file('studio')
process.env.PROOF_DB = home
process.env.PROOF_LOCAL_PROJECT = 'studio'
delete process.env.PROOF_STAFF_ADAPTER
delete process.env.PROOF_STAFF_STUDIO

// An organization with its own reporting tool, as a managed installation has it.
const TOOL = 'example-desk'
const organizationFile = join(root, 'source.json')
keep(organizationFile, {
  version: 1,
  id: 'example',
  reportingTool: { key: TOOL, name: 'Example Reports' },
  hosts: ['example.org'],
  destinations: [TOOL],
  apps: {
    site: {
      sites: [{ origin: sites.alpha, prefix: '', target: 'alpha-site' }],
      paths: ['/'],
    },
  },
})
const { execFileSync } = await import('node:child_process')
execFileSync(process.execPath, [
  '--input-type=module',
  '-e',
  "const p = await import('./workers/policy.mjs'); p.organization(process.env.PROOF_DB, ['install', process.argv[1]])",
  organizationFile,
])
const { integrations, inheritLinked } =
  await import('./workers/integration-status.mjs')
const { held, useNames } = await import('./workers/integrations.mjs')
const { destinations } = await import('./workers/destinations.mjs')
const { swarm } = await import('./workers/swarm.mjs')
const { deliver } = await import('./workers/staff.mjs')
const policy = await import('./workers/policy.mjs')

keep(join(root, 'catalog-home'), 'studio\n')
keep(file('studio', 'private/monitors.txt'), 'alpha\nalpha-fresh\nbeta\nplain\n')
keep(file('studio', 'private/staff-apps.json'), {
  [alphaId]: {
    app: 'site',
    origin: sites.alpha,
    prefix: '',
    target: 'alpha-site',
    language: 'en',
  },
})
const calls = join(root, 'adapter-calls')
writeFileSync(
  file('studio', 'private/staff-site.mjs'),
  `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs'
const x = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(${JSON.stringify(calls)}, JSON.stringify(x) + '\\n')
const filed = x.operation === 'create'
console.log(JSON.stringify({ destination: x.destination, key: x.key, reference: filed ? '41' : null, acknowledged: filed }))
`,
  { mode: 0o700 },
)
const adapterCalls = () =>
  existsSync(calls)
    ? readFileSync(calls, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : []
{
  const db = new DatabaseSync(home)
  db.exec('CREATE TABLE studio_catalog(singleton INTEGER,data TEXT)')
  const project = (id, ...keys) => ({
    id,
    sources: keys.map((key) => ({ key, name: key })),
  })
  db.prepare('INSERT INTO studio_catalog VALUES(1,?)').run(
    JSON.stringify({
      projects: [
        project(alphaId, 'alpha', 'alpha-fresh'),
        project(betaId, 'beta'),
      ],
    }),
  )
  db.close()
}
new DatabaseSync(file('alpha-fresh')).close()
// Two finished findings in each project.
const proofs = {}
for (const key of ['alpha', 'beta', 'plain']) {
  const db = new DatabaseSync(file(key)),
    a = (proofs[key] = randomUUID())
  db.exec(
    'CREATE TABLE proof_members(group_id,investigation); CREATE TABLE proof_assignments(id,phase,mode);CREATE TABLE proof_requirements(assignment,destination);CREATE TABLE visitor_findings(id,key,seq,body,reference);CREATE TABLE investigations(id,scope,demo,state);CREATE TABLE observations(id,seq,route,language,viewport);CREATE TABLE report_reviews(id,key,version,snapshot);CREATE TABLE staff_events(event TEXT PRIMARY KEY,key TEXT,operation TEXT,state TEXT,reference TEXT,at INTEGER)',
  )
  const add = (table, ...v) =>
    db
      .prepare(`INSERT INTO ${table} VALUES(${v.map(() => '?').join(',')})`)
      .run(...v)
  add('proof_assignments', a, 'finished', 'review')
  add('proof_requirements', a, 'local')
  add('proof_members', a, 'm')
  add(
    'investigations',
    'm',
    JSON.stringify({
      site: { origin: sites[key] || sites.beta, build: 'b1' },
      persona: 'visitor',
    }),
    0,
    'closed',
  )
  for (const [i, title] of ['Missing heading', 'Broken help link'].entries()) {
    add('observations', 'm', i + 1, '/news', 'en', 'desktop')
    add(
      'visitor_findings',
      'm',
      'k' + i,
      i + 1,
      JSON.stringify({
        title,
        kind: 'defect',
        confidence: 'high',
        severity: 'medium',
        observed: 'Seen',
        expected: 'Expected',
        steps: 'Open news',
      }),
      null,
    )
  }
  db.close()
}
// The connections an operator set up before this version, in the old format.
const token = 'made-up-token-'.repeat(3)
keep(join(root, 'swarm.json'), {
  endpoint: 'https://tasks.example.net/mcp',
  integration: 'proofs',
  token,
  targets: [{ app: 'beta', label: 'Beta board', projects: ['beta'] }],
})
keep(file('beta', 'private/destination.json'), {
  version: 1,
  provider: 'github',
  project: 'beta',
  origin: sites.beta,
  assignments: [proofs.beta],
  repository: 'example/beta',
})
keep(file('beta', 'private/destination.token'), token)

const requests = []
let answer = () => assert.fail('A request left the machine')
globalThis.fetch = async (url, options) => {
  const body = options.body && JSON.parse(options.body)
  requests.push({ url, method: options.method, body, headers: options.headers })
  return answer(url, options, body)
}
const structured = (value) =>
  Response.json({ result: { structuredContent: { ok: true, ...value } } })
const call = (request) => integrations(home, request)
const status = (storage) => call({ action: 'status', storage })
const set = (project, kind, provider, more = {}) =>
  call({ action: 'set', project, kind, provider, enabled: true, ...more })
const tickets = (action, more = {}) =>
  swarm(
    file('beta'),
    { action, assignment: proofs.beta, ...more },
    'cli',
  )
const exports = (action, more = {}) =>
  destinations(file('beta'), { action, assignments: [proofs.beta], ...more })
function privateFiles() {
  const out = {}
  const walk = (dir) => {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, f.name)
      if (f.isDirectory()) walk(path)
      else if (/\.(json|token|mjs|lock|txt)$/.test(f.name))
        out[path] = readFileSync(path, 'utf8')
    }
  }
  walk(root)
  return out
}
const steady = (list) =>
  JSON.stringify(list, (k, v) => (k === 'approval' ? undefined : v))

test('a workspace with nothing set up is local, with generic names', async () => {
  const s = await status('plain')
  assert.deepEqual(
    [s.issues, s.tasks].map((k) => [k.name, k.enabled, k.provider]),
    [
      ['Issue Reporting', false, ''],
      ['Task Management', false, ''],
    ],
  )
  for (const kind of ['issues', 'tasks']) {
    const r = await call({ action: 'check', kind, storage: 'plain' })
    assert.equal(r.ok, false)
  }
  assert.equal(existsSync(file('plain', 'integrations.json')), false)
  assert.equal(requests.length, 0)
})
test('existing connections keep working with nothing to enter again', async () => {
  const before = privateFiles()
  const beta = await status('beta')
  assert.deepEqual(
    [beta.issues, beta.tasks].map((k) => [
      k.automatic,
      k.enabled,
      k.connected,
      k.provider,
    ]),
    [
      [true, true, true, 'github'],
      [true, true, true, 'swarm'],
    ],
  )
  assert.equal(beta.issues.destination, 'GitHub Issues · example/beta')
  assert.equal(beta.tasks.destination, 'Beta board · tasks.example.net')
  const alpha = await status('alpha')
  assert.equal(alpha.issues.provider, TOOL)
  assert.equal(alpha.issues.name, 'Example Reports')
  assert.equal(alpha.issues.connected, true)
  assert.equal(alpha.tasks.enabled, false)
  assert.ok((await tickets('list')).items.every((i) => !i.blocked))
  assert.ok((await exports('list')).items.every((i) => !i.blocked))
  assert.deepEqual(privateFiles(), before)
  assert.ok(!JSON.stringify([alpha, beta]).includes(token))
  assert.equal(requests.length, 0)
})
test('a connection check reads and never sends', async () => {
  answer = (url, options, body) =>
    body
      ? Response.json({
          result: {
            tools: [
              { name: 'ops_submit_ticket' },
              { name: 'ops_ticket_progress' },
            ],
          },
        })
      : Response.json({ has_issues: true })
  const check = (kind, storage) => call({ action: 'check', kind, storage })
  assert.equal((await check('issues', 'beta')).ok, true)
  assert.equal((await check('tasks', 'beta')).ok, true)
  assert.deepEqual(
    requests.map((r) => [r.method, r.url, r.body?.method]),
    [
      ['GET', 'https://api.github.com/repos/example/beta', undefined],
      ['POST', 'https://tasks.example.net/mcp', 'tools/list'],
    ],
  )
  const adapter = await check('issues', 'alpha')
  assert.deepEqual([adapter.ok, adapter.sent], [true, false])
  assert.deepEqual(
    adapterCalls().map((c) => [c.operation, c.destination, c.candidate]),
    [['lookup', TOOL, undefined]],
  )
  answer = () => new Response('', { status: 401 })
  assert.match((await check('issues', 'beta')).message, /refused/)
  assert.match((await check('tasks', 'beta')).message, /refused/)
  answer = () => {
    throw Error('offline')
  }
  assert.match((await check('tasks', 'beta')).message, /No usable answer/)
  requests.length = 0
  answer = () => assert.fail('A request left the machine')
})
test('each kind and each project is set on its own', async () => {
  const before = privateFiles()
  const listed = steady([await tickets('list'), await exports('list')])
  await set(betaId, 'issues', 'github', { enabled: false })
  let beta = await status('beta')
  assert.equal(beta.issues.enabled, false)
  assert.deepEqual([beta.tasks.automatic, beta.tasks.connected], [true, true])
  assert.match((await exports('list')).items[0].blocked, /turned off/)
  assert.ok((await tickets('list')).items.every((i) => !i.blocked))
  // Another project notices nothing.
  assert.equal((await status('alpha')).issues.automatic, true)
  await set(betaId, 'tasks', 'swarm', { name: 'Work queue' })
  beta = await status('beta')
  assert.deepEqual(
    [beta.tasks.name, beta.tasks.provider, beta.issues.enabled],
    ['Work queue', 'swarm', false],
  )
  // A choice never holds an address or a token, and never edits the operator's files.
  const own = file('beta', 'integrations.json')
  assert.ok(!/https?:|token/.test(readFileSync(own, 'utf8')))
  const { [own]: _, ...rest } = privateFiles()
  assert.deepEqual(rest, before)
  // Going back leaves nothing behind.
  for (const kind of ['issues', 'tasks'])
    await call({ action: 'reset', kind, project: betaId })
  assert.deepEqual(privateFiles(), before)
  assert.equal(steady([await tickets('list'), await exports('list')]), listed)
  assert.equal(requests.length, 0)
})
test('another provider or an unreadable file holds everything', async () => {
  await set(betaId, 'issues', 'http')
  const s = await status('beta')
  assert.equal(s.issues.connected, false)
  assert.match(s.issues.problem, /is for GitHub Issues/)
  const { items } = await exports('list')
  assert.match(items[0].blocked, /another provider/)
  await assert.rejects(
    exports('preview', { ids: [items[0].report.id] }),
    /another provider/,
  )
  const own = file('beta', 'integrations.json')
  for (const spoil of [
    () => chmodSync(own, 0o644),
    () => (chmodSync(own, 0o600), keep(own, '{')),
    () => keep(own, { version: 2 }),
  ]) {
    spoil()
    assert.match(held(file('beta'), 'swarm'), /cannot|can be read/)
    assert.equal((await status('beta')).tasks.connected, false)
    assert.ok((await tickets('list')).items.every((i) => i.blocked))
    await assert.rejects(call({ action: 'reset', kind: 'issues', project: betaId }))
  }
  rmSync(own)
  assert.equal((await status('beta')).issues.connected, true)
  await assert.rejects(set(betaId, 'issues', 'swarm'), /Choose a provider/)
  await assert.rejects(set(betaId, 'tasks', 'jira', { name: 'x\nhttps://a.b' }))
  assert.equal(requests.length, 0)
})
test('an interrupted task delivery survives switching off, on and a new name', async () => {
  const filed = new Map()
  let lose = true
  answer = (url, options, { params }) => {
    const { request_id: id } = params.arguments
    if (params.name === 'ops_ticket_progress')
      return structured({
        progress: {
          task_id: filed.get(id),
          state: 'open',
          deployments: { truncated: false, records: [] },
        },
      })
    if (!filed.has(id)) filed.set(id, 'T-' + (filed.size + 1))
    if (lose) throw Error('lost response')
    return structured({ ticket: { task_id: filed.get(id) } })
  }
  const [first] = (await tickets('list')).items
  const send = async (id) => {
    const { approval, host } = await tickets('preview', { ids: [id] })
    assert.equal(host, 'tasks.example.net')
    return tickets('send', { ids: [id], approval })
  }
  assert.deepEqual((await send(first.id)).failed, [first.id])
  assert.equal(requests.length, 1)
  const { approval } = await tickets('preview', { ids: [first.id] })
  await set(betaId, 'tasks', 'swarm', { enabled: false })
  for (const [action, more] of [
    ['preview', {}],
    ['send', { approval }],
    ['sync', {}],
  ])
    await assert.rejects(tickets(action, { ids: [first.id], ...more }), /off/)
  assert.equal((await tickets('list')).items[0].retry, false)
  assert.equal(requests.length, 1)
  lose = false
  await set(betaId, 'tasks', 'swarm', { name: 'Work queue' })
  assert.equal((await tickets('list')).items[0].retry, true)
  const { receipts } = await send(first.id)
  assert.equal(receipts[0].task, 'T-1')
  // The same request identity went out both times, so the receiver has one ticket.
  assert.equal(requests[0].body.params.arguments.request_id, first.k)
  assert.deepEqual(requests[0].body, requests[1].body)
  assert.equal(filed.size, 1)
  assert.deepEqual((await tickets('sync', { ids: [first.id] })).failed, [])
  // Off again: the receipt and its last status stay readable.
  await set(betaId, 'tasks', 'swarm', { enabled: false })
  const seen = (await tickets('list')).items[0]
  assert.deepEqual([seen.task, seen.status.state], ['T-1', 'open'])
  await call({ action: 'reset', kind: 'tasks', project: betaId })
  assert.equal((await tickets('list')).items[0].task, 'T-1')
  requests.length = 0
})
test('issue receipts survive a new name, and a token can live elsewhere', async () => {
  answer = () => Response.json({ number: 32 })
  await set(betaId, 'issues', 'github', { name: 'Site problems' })
  const [first] = (await exports('list')).items
  const send = async (id) => {
    const { approval, label } = await exports('preview', { ids: [id] })
    assert.equal(label, 'GitHub Issues · example/beta')
    return exports('send', { ids: [id], approval, confirmed: true })
  }
  // The credential is a reference. A missing one stops before anything is reserved.
  const at = file('beta', 'private/destination.json')
  const old = readFileSync(at, 'utf8')
  keep(at, { ...JSON.parse(old), credential: { env: 'PP_TEST_TOKEN' } })
  assert.equal((await status('beta')).issues.credential, 'Token missing')
  await assert.rejects(send(first.report.id), /token/)
  assert.equal(requests.length, 0)
  process.env.PP_TEST_TOKEN = 'another-made-up-token'
  assert.equal((await send(first.report.id)).results[0].reference, '32')
  assert.equal(requests[0].headers.Authorization, 'Bearer another-made-up-token')
  delete process.env.PP_TEST_TOKEN
  keep(at, old)
  await call({ action: 'reset', kind: 'issues', project: betaId })
  const again = (await exports('list')).items[0]
  assert.deepEqual([again.blocked, again.filed], ['Filed #32', true])
  await assert.rejects(exports('preview', { ids: [first.report.id] }))
  assert.equal(requests.length, 1)
  requests.length = 0
  answer = () => assert.fail('A request left the machine')
})
test('the reporting tool keeps its key, holds and receipts under a new name', async (t) => {
  const db = new DatabaseSync(file('alpha'))
  t.after(() => {
    db.close()
    process.env.PROOF_DB = home
    delete process.env.PROOF_STAFF_ADAPTER
  })
  process.env.PROOF_DB = file('alpha')
  process.env.PROOF_STAFF_ADAPTER = file('studio', 'private/staff-site.mjs')
  const packet = {
    key: 'k0',
    existing: null,
    site: { origin: sites.alpha, build: 'b1' },
  }
  const plan = deliver(db, packet, ['create'], '')
  const before = adapterCalls().length
  process.env.PROOF_DB = home
  await set(alphaId, 'issues', TOOL, { enabled: false, name: 'Helpdesk' })
  process.env.PROOF_DB = file('alpha')
  for (const options of [{}, { lookupOnly: true }, { receiptOnly: true }])
    assert.throws(
      () => deliver(db, packet, ['create', plan.approval], '', options),
      /turned off/,
    )
  assert.equal(adapterCalls().length, before)
  assert.equal(
    db.prepare('SELECT count(*) n FROM staff_events').get().n,
    0,
  )
  process.env.PROOF_DB = home
  await set(alphaId, 'issues', TOOL, { name: 'Helpdesk' })
  process.env.PROOF_DB = file('alpha')
  useNames(process.env.PROOF_DB)
  assert.deepEqual([policy.TOOL, policy.TOOL_NAME], [TOOL, 'Helpdesk'])
  // The approval made before the change still names the same report and destination.
  const sent = deliver(db, packet, ['create', plan.approval], '')
  assert.deepEqual([sent.reference, sent.destination], ['41', TOOL])
  assert.equal(adapterCalls().at(-1).destination, TOOL)
  useNames(home)
  assert.equal(policy.TOOL_NAME, 'Example Reports')
  // The organization still decides where its site may go.
  await assert.rejects(async () => {
    keep(file('alpha', 'private/destination.json'), {
      version: 1,
      provider: 'http',
      project: 'alpha',
      origin: sites.alpha,
      assignments: [proofs.alpha],
      endpoint: 'https://elsewhere.example.net/api',
    })
    keep(file('alpha', 'private/destination.token'), token)
    process.env.PROOF_DB = home
    await set(alphaId, 'issues', 'http')
    assert.match((await status('alpha')).issues.problem, /organization/)
    const request = { action: 'list', assignments: [proofs.alpha] }
    const { items } = await destinations(file('alpha'), request)
    await destinations(file('alpha'), {
      ...request,
      action: 'preview',
      ids: [items[0].report.id],
    })
  }, /Refresh the selected/)
  rmSync(file('alpha', 'private/destination.json'))
})
test('every workspace of a project follows its choice, Fresh proofs included', async () => {
  const reset = () => call({ action: 'reset', kind: 'issues', project: alphaId })
  await reset()
  const { revision } = await status('alpha')
  await set(alphaId, 'issues', TOOL, { enabled: false, revision })
  for (const key of ['alpha', 'alpha-fresh'])
    assert.equal((await status(key)).issues.enabled, false)
  await assert.rejects(
    set(alphaId, 'issues', TOOL, { revision }),
    /settings changed/,
  )
  // Linking a new workspace copies the choice and never replaces one it already has.
  inheritLinked(home, 'alpha', 'alpha-next')
  assert.match(held(file('alpha-next'), TOOL), /turned off/)
  await call({
    action: 'set',
    kind: 'tasks',
    provider: 'jira',
    enabled: true,
    storage: 'beta',
  })
  inheritLinked(home, 'alpha', 'beta')
  assert.equal((await status('beta')).issues.enabled, true)
  await reset()
  assert.equal((await status('alpha-fresh')).issues.connected, true)
  assert.equal(requests.length, 0)
})
