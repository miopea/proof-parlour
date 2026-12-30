import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { organization, policy, requireDelivery } from './workers/policy.mjs'
import { deliver } from './workers/staff.mjs'
import { destinations } from './workers/destinations.mjs'
import { swarm } from './workers/swarm.mjs'
import { linkedSites } from './workers/staff-profiles.mjs'
import { reporting } from './workers/reporting.mjs'

const origin = 'https://www.example.org'
const example = {
  version: 1,
  id: 'example',
  reportingTool: { key: 'team-reports', name: 'Example Reports' },
  hosts: ['example.org'],
  destinations: ['team-reports'],
  apps: {
    site: {
      sites: [{ origin, prefix: '', target: 'example-site' }],
      paths: ['/'],
      exact: ['/shop/help'],
    },
    shop: {
      sites: [
        {
          origin,
          prefix: '/shop',
          target: 'example-shop',
          languages: ['fr'],
        },
      ],
      paths: ['/shop'],
      plain: true,
    },
  },
  instructions: 'Keep each app separate.',
}
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'pp-org-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'projects/work')
  mkdirSync(join(dir, 'private'), { recursive: true })
  const source = join(root, 'source.json')
  writeFileSync(source, JSON.stringify(example))
  return {
    root,
    source,
    dir,
    db: join(dir, 'proof.sqlite'),
    file: join(root, 'organization.json'),
    lock: join(root, 'organization.lock'),
  }
}
const elsewhere = ['local', 'swarm', 'jira', 'custom']

test('without an organization every destination stays available', (t) => {
  const { db } = setup(t)
  assert.deepEqual(organization(db), { state: 'none' })
  for (const d of ['team-reports', ...elsewhere])
    assert.ok(policy(db).allows(origin, d))
  assert.equal(policy(db).matchesProfile({ app: 'site' }), false)
  assert.equal(policy(db).accepts('site', '/'), false)
})
test('installed settings route pages and limit only their own sites', (t) => {
  const { db, source } = setup(t)
  const status = organization(db, ['install', source])
  assert.equal(status.state, 'ready')
  assert.deepEqual(status.reportingTool, {
    key: 'team-reports',
    name: 'Example Reports',
  })
  const p = policy(db)
  for (const site of [origin, 'https://example.org', 'example-shop']) {
    assert.ok(p.allows(site, 'team-reports'))
    for (const d of elsewhere) assert.equal(p.allows(site, d), false)
  }
  for (const site of ['https://notexample.org', 'http://127.0.0.1:3', 'other'])
    for (const d of elsewhere) assert.ok(p.allows(site, d))
  for (const [app, route] of [
    ['site', '/'],
    ['site', '/shop/help'],
    ['site', '/shopping'],
    ['shop', '/shop/cart'],
  ])
    assert.deepEqual(
      ['site', 'shop'].filter((a) => p.accepts(a, route)),
      [app],
    )
  for (const route of ['/fr/shop', '/Shop', '//x', '/../x', '/x?q=1', '/%2F'])
    for (const a of ['site', 'shop']) assert.equal(p.accepts(a, route), false)
  const shop = { app: 'shop', origin, prefix: '/shop', target: 'example-shop' }
  assert.ok(p.matchesProfile(shop))
  assert.equal(p.matchesProfile({ ...shop, target: 'example-site' }), false)
  assert.deepEqual(p.resolvePage(shop, '/fr/shop/cart'), {
    origin,
    route: '/shop/cart',
    language: 'fr',
  })
  assert.equal(p.resolvePage(shop, '/de/shop/cart'), undefined)
})
test('a missing, changed, loose or unreadable file refuses its sites only', (t) => {
  const s = setup(t)
  organization(s.db, ['install', s.source])
  const good = readFileSync(s.file, 'utf8')
  const refuses = (site = origin) => {
    for (const d of ['team-reports', ...elsewhere])
      assert.equal(policy(s.db).allows(site, d), false)
    assert.throws(
      () => requireDelivery(site, 'team-reports', s.db),
      /Nothing sent/,
    )
    assert.equal(organization(s.db).state, 'refusing')
  }
  const others = () =>
    assert.ok(policy(s.db).allows('https://other.net', 'swarm'))
  rmSync(s.file)
  refuses()
  refuses('example-shop')
  others()
  writeFileSync(s.file, good.replace('team-reports', 'swarm'), { mode: 0o600 })
  refuses()
  others()
  writeFileSync(s.file, '{')
  refuses()
  others()
  writeFileSync(s.file, good)
  chmodSync(s.file, 0o644)
  refuses()
  others()
  chmodSync(s.file, 0o600)
  assert.equal(organization(s.db).state, 'ready')
  // Losing only the lock refuses too: nothing then proves the file is the installed one.
  rmSync(s.lock)
  refuses()
  // With an unreadable lock nobody knows which sites are covered.
  writeFileSync(s.lock, 'x', { mode: 0o600 })
  refuses('https://other.net')
})
test('named apps refuse before the settings are first installed', (t) => {
  const s = setup(t)
  writeFileSync(join(s.root, 'catalog-home'), 'work\n')
  const id = randomUUID()
  const site = {
    app: 'shop',
    origin,
    prefix: '/shop',
    target: 'example-shop',
    language: 'en',
  }
  writeFileSync(
    join(s.dir, 'private/staff-apps.json'),
    JSON.stringify({ [id]: site }),
    { mode: 0o600 },
  )
  const db = new DatabaseSync(s.db)
  db.exec('CREATE TABLE studio_catalog(singleton INTEGER,data TEXT)')
  db.prepare('INSERT INTO studio_catalog VALUES(1,?)').run(
    JSON.stringify({ projects: [{ id, sources: [{ key: 'work' }] }] }),
  )
  db.close()
  assert.equal(policy(s.db).allows(origin, 'custom'), false)
  assert.throws(() => linkedSites(s.db, ['work']))
  organization(s.db, ['install', s.source])
  assert.equal(linkedSites(s.db, ['work']).get('work').site.app, 'shop')
})
test('installing checks the file, keeps the name and protects both files', (t) => {
  const s = setup(t)
  assert.throws(() => organization(s.db, ['install', 'source.json']))
  const write = (o) => writeFileSync(s.source, JSON.stringify(o))
  write({ ...example, hosts: ['other.net'] })
  assert.throws(() => organization(s.db, ['install', s.source]), /every site/)
  write({ ...example, extra: 1 })
  assert.throws(() => organization(s.db, ['install', s.source]))
  assert.deepEqual(organization(s.db), { state: 'none' })
  write(example)
  organization(s.db, ['install', s.source])
  write({ ...example, id: 'another' })
  assert.throws(() => organization(s.db, ['install', s.source]), /Another/)
  assert.equal(organization(s.db).id, 'example')
})
test('the installed name and key reach every command, even with the file lost', (t) => {
  const s = setup(t)
  const own = { key: 'example-desk', name: 'Example Reports' }
  writeFileSync(
    s.source,
    JSON.stringify({ ...example, reportingTool: own, destinations: [own.key] }),
  )
  const read = () =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "const p = await import('./workers/policy.mjs'); console.log(JSON.stringify({ key: p.TOOL, name: p.TOOL_NAME }))",
        ],
        { env: { ...process.env, PROOF_DB: s.db }, encoding: 'utf8' },
      ),
    )
  assert.deepEqual(read(), { key: 'team-reports', name: 'Issue Reporting' })
  organization(s.db, ['install', s.source])
  assert.deepEqual(read(), own)
  rmSync(s.file)
  assert.deepEqual(read(), own)
})
test('every way out refuses when the settings are missing', async (t) => {
  const s = setup(t)
  organization(s.db, ['install', s.source])
  const a = randomUUID()
  const db = new DatabaseSync(s.db)
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE proof_members(group_id,investigation); CREATE TABLE proof_assignments(id,phase,mode);CREATE TABLE proof_requirements(assignment,destination);CREATE TABLE visitor_findings(id,key,seq,body,reference);CREATE TABLE investigations(id,scope,demo,state);CREATE TABLE observations(id,seq,route,language,viewport);CREATE TABLE report_reviews(id,key,version,snapshot)',
  )
  const add = (table, ...v) =>
    db
      .prepare(`INSERT INTO ${table} VALUES(${v.map(() => '?').join(',')})`)
      .run(...v)
  add('proof_assignments', a, 'finished', 'review')
  add('proof_requirements', a, 'local')
  const sites = { covered: origin, other: 'https://other.net' }
  for (const [id, site] of Object.entries(sites)) {
    add('proof_members', a, id)
    add(
      'investigations',
      id,
      JSON.stringify({
        site: { origin: site, build: 'b1' },
        persona: 'visitor',
      }),
      0,
      'closed',
    )
    add('observations', id, 1, '/news', 'en', 'desktop')
    add(
      'visitor_findings',
      id,
      'k-' + id,
      1,
      JSON.stringify({
        title: 'Missing heading on ' + id,
        kind: 'bug',
        confidence: 'high',
        observed: 'No heading',
        expected: 'Heading',
        severity: 'medium',
        steps: 'Open news',
      }),
      null,
    )
  }
  const secret = (file, value) => writeFileSync(file, value, { mode: 0o600 })
  secret(
    join(s.root, 'swarm.json'),
    JSON.stringify({
      endpoint: 'http://127.0.0.1:9',
      integration: 'i',
      token: 'x'.repeat(32),
      targets: [{ app: 'work', label: 'Work', projects: ['work'] }],
    }),
  )
  secret(
    join(s.dir, 'private/destination.json'),
    JSON.stringify({
      version: 1,
      provider: 'http',
      project: 'work',
      origin,
      assignments: [a],
      endpoint: 'https://issues.other.net/api',
    }),
  )
  const realFetch = globalThis.fetch
  t.after(() => (globalThis.fetch = realFetch))
  const none = () => assert.fail('A request left the machine')
  globalThis.fetch = none
  const adapter = join(s.root, 'adapter')
  writeFileSync(adapter, `#!/bin/sh\ntouch ${join(s.root, 'called')}\n`, {
    mode: 0o700,
  })
  const before = { ...process.env }
  t.after(() => {
    for (const k of ['PROOF_DB', 'PROOF_STAFF_ADAPTER'])
      if (before[k] === undefined) delete process.env[k]
      else process.env[k] = before[k]
  })
  process.env.PROOF_DB = s.db
  process.env.PROOF_STAFF_ADAPTER = adapter
  const packet = (site) => ({
    key: 'k',
    existing: null,
    site: { origin: site, build: 'b1' },
  })
  const plan = deliver(db, packet(origin), ['create'], '')
  assert.equal(plan.sent, false)
  for (const present of [true, false]) {
    if (!present) rmSync(s.file)
    const listed = await swarm(s.db, { action: 'list', assignment: a }, 'cli')
    const at = (id) => listed.items.find((i) => i.title.endsWith(id))
    assert.equal(at('covered').blocked, true)
    assert.equal(at('other').blocked, false)
    for (const action of ['preview', 'send'])
      await assert.rejects(
        swarm(
          s.db,
          {
            action,
            assignment: a,
            ids: [at('covered').id],
            approval: randomUUID(),
          },
          'cli',
        ),
        /does not send/,
      )
    const out = await destinations(
      s.db,
      { action: 'list', assignments: [a] },
      none,
    )
    const report = out.items.find((i) => i.report.title.endsWith('covered'))
    assert.match(report.blocked, /does not send/)
    await assert.rejects(
      destinations(
        s.db,
        { action: 'preview', assignments: [a], ids: [report.report.id] },
        none,
      ),
    )
  }
  for (const site of [origin, 'example-shop', undefined])
    assert.throws(
      () => deliver(db, packet(site), ['create', plan.approval], ''),
      /Install them again/,
    )
  assert.ok(deliver(db, packet(sites.other), ['create'], '').approval)
  assert.throws(() => readFileSync(join(s.root, 'called')))
})

test('a site that moved keeps its reports, their numbers and their checks', (t) => {
  const s = setup(t)
  const old = 'https://old.example.org'
  const moved = structuredClone(example)
  for (const { sites } of Object.values(moved.apps)) sites[0].formerly = [old]
  const write = (o) => writeFileSync(s.source, JSON.stringify(o))
  for (const formerly of [[origin], ['https://old.other.net'], ['old']]) {
    const wrong = structuredClone(moved)
    wrong.apps.site.sites[0].formerly = formerly
    write(wrong)
    assert.throws(() => organization(s.db, ['install', s.source]))
  }
  const split = structuredClone(moved)
  split.apps.shop.sites[0].origin = 'https://shop.example.org'
  write(split)
  assert.throws(() => organization(s.db, ['install', s.source]), /former/)

  const saved = {
    PROOF_DB: s.db,
    PROOF_STAFF_ADAPTER: join(s.root, 'adapter'),
    PROOF_STAFF_STUDIO: JSON.stringify({
      app: 'site',
      origin,
      prefix: '',
      target: 'example-site',
      language: 'en',
    }),
  }
  const before = { ...process.env }
  t.after(() => {
    for (const k of Object.keys(saved))
      if (before[k] === undefined) delete process.env[k]
      else process.env[k] = before[k]
  })
  Object.assign(process.env, saved)
  // Reading, previewing and starting a check must never run the adapter.
  writeFileSync(
    saved.PROOF_STAFF_ADAPTER,
    `#!/bin/sh\ntouch ${s.root}/called\n`,
    {
      mode: 0o700,
    },
  )
  const db = new DatabaseSync(s.db)
  t.after(() => db.close())
  db.exec(
    'CREATE TABLE investigations(id,scope,demo,state);CREATE TABLE observations(id,seq,route,language,viewport,focus,detail);CREATE TABLE visitor_findings(id,key,seq,body,reference);CREATE TABLE report_reviews(id,key,version,snapshot,PRIMARY KEY(id,key));CREATE TABLE report_history(id,key,version,action,source,at,snapshot);CREATE TABLE proof_assignments(id,phase,mode,note,updated);CREATE TABLE proof_members(group_id,investigation);CREATE TABLE verification_members(assignment,id,key,status,version,build);CREATE TABLE staff_events(event TEXT PRIMARY KEY,key TEXT,operation TEXT,state TEXT,reference TEXT,at INTEGER)',
  )
  const add = (table, ...v) =>
    db
      .prepare(`INSERT INTO ${table} VALUES(${v.map(() => '?').join(',')})`)
      .run(...v)
  const [run, repeat, proof, check] = [1, 2, 3, 4].map(() => randomUUID())
  const [filed, draft, again] = ['a', 'b', 'c'].map((c) => c.repeat(64))
  const body = (title) => ({
    title,
    kind: 'defect',
    confidence: 'high',
    severity: 'medium',
    observed: 'Seen',
    expected: 'Expected',
    steps: 'Open news',
  })
  const scope = (site) =>
    JSON.stringify({
      site: { origin: site, build: 'b1' },
      persona: 'visitor',
      destination: 'team-reports',
    })
  add('proof_assignments', proof, 'finished', 'review', '', 0)
  add('proof_assignments', check, 'active', 'review', '', 0)
  const find = (id, seq, key, title, reference, site, more) => {
    add('observations', id, seq, '/news', 'en', 'desktop', '', '{}')
    add(
      'visitor_findings',
      id,
      key,
      seq,
      JSON.stringify(body(title)),
      reference,
    )
    add(
      'report_reviews',
      id,
      key,
      1,
      JSON.stringify({
        draft: body(title),
        note: '',
        page: { origin: site, route: '/news', language: 'en' },
        ...more,
      }),
    )
  }
  for (const [id, site] of [
    [run, old],
    [repeat, origin],
  ]) {
    add('investigations', id, scope(site), 0, 'closed')
    add('proof_members', proof, id)
  }
  find(run, 1, filed, 'Missing heading', '41', old, {
    decision: 'approved',
    checked: Math.floor(Date.now() / 1000),
    remote: {
      reference: '41',
      status: 'live',
      question: null,
      canReportFailure: true,
      deployment: 'b2',
    },
  })
  find(run, 2, draft, 'Broken help link', null, old, { decision: 'approved' })
  find(repeat, 1, again, 'Missing heading', null, origin, {
    decision: 'approved',
  })
  add('verification_members', check, run, filed, 'Ready to retest', 1, null)

  const list = (id) => reporting(db, { action: 'list', id }, 'studio').items
  const at = (id, key) => list(id).find((i) => i.key === key)
  const begin = (address) =>
    reporting(
      db,
      {
        action: 'begin-check',
        id: run,
        key: filed,
        version: 1,
        origin: address,
        role: 'visitor',
        build: 'b2',
        buildSource: 'Version page',
      },
      'cli',
    )
  // Before the settings name the former address, the report is held, not lost.
  write(example)
  organization(s.db, ['install', s.source])
  assert.match(at(run, draft).plan.blocked, /outside site/)
  assert.throws(() => begin(origin), /Wrong environment/)
  const events = db.prepare('SELECT count(*) n FROM staff_events')

  write(moved)
  organization(s.db, ['install', s.source])
  assert.deepEqual(
    [old, origin, 'https://else.example.org'].map(policy(s.db).current),
    [origin, origin, 'https://else.example.org'],
  )
  const open = at(run, draft)
  assert.equal(open.page.origin, origin)
  assert.equal(open.plan.blocked, undefined)
  assert.ok(open.plan.token)
  assert.equal(at(run, filed).reference, '41')
  assert.equal(at(repeat, again).duplicate, '41')
  const queued = reporting(db, { action: 'queue' }, 'cli').items
  assert.deepEqual(
    queued.map((i) => [i.reference, i.page.origin]),
    [['41', origin]],
  )
  assert.throws(() => begin(old), /Wrong environment/)
  assert.equal(begin(origin).check.origin, origin)
  assert.equal(events.get().n, 0)
  assert.throws(() => readFileSync(join(s.root, 'called')))
})
