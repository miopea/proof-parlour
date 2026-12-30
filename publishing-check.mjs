import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { reporting } from './workers/reporting.mjs'
import { publicationGaps, reportedCoverage } from './workers/publishing.mjs'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync('crates/proof/src/schema.sql', 'utf8'))
const assignment = randomUUID(),
  id = randomUUID(),
  build = 'test-1',
  site = { origin: 'https://example.org', build }
const run = (x) => reporting(db, x, 'cli')
const act = (a, opts = {}) =>
  run({ assignment, action: 'publication-' + a, ...opts })
db.prepare(
  "insert into proof_assignments values(?, 'Test', 'review','active','',1)",
).run(assignment)
{
  const test = new DatabaseSync(':memory:')
  test.exec(
    'create table proof_activity(seq integer primary key,assignment text,at integer,kind text,label text)',
  )
  const add = test.prepare(
    'insert into proof_activity(assignment,at,kind,label) values(?,1,?,?)',
  )
  const snapshot = () => reportedCoverage(test, assignment, 60)
  add.run(id, 'milestone', 'Desktop view of all 60 sampled pages inspected.')
  add.run(assignment, 'capture', '120 captures saved locally')
  add.run(
    assignment,
    'milestone',
    'All 60 sampled articles scanned but not read in full.',
  )
  assert.deepEqual(snapshot(), {})
  add.run(
    assignment,
    'milestone',
    'All 22 remaining sampled articles read in full. Full-page captures in progress.',
  )
  add.run(
    assignment,
    'milestone',
    'Desktop view of all 60 sampled pages inspected.',
  )
  add.run(
    assignment,
    'milestone',
    'Phone view inspected for the first 24 pages with no new layout faults.',
  )
  assert.deepEqual(snapshot(), { articles: 22, desktop: 60, phone: 24 })
  for (let i = 0; i < 2; i++)
    add.run(
      assignment,
      'milestone',
      'Coverage [articles=20, desktop=60, phone=41]. Checking more pages.',
    )
  add.run(
    assignment,
    'milestone',
    'Coverage [articles=80, desktop=60, phone=50].',
  )
  assert.deepEqual(snapshot(), { articles: 20, desktop: 60, phone: 41 })
  add.run(assignment, 'milestone', 'All 60 pages inspected at both sizes.')
  assert.deepEqual(snapshot(), { articles: 20, desktop: 60, phone: 60 })
  test.close()
}

const { page,assetOrigins } = run({
  action: 'publication-discover',
  origin: site.origin,
  basePath: '/issue/a',
  source:
    '<title>News</title><img src="https://images.example.org/photo?x=1"><div hidden><img src="https://hidden.example.org/a"></div><article>One <a href="/issue/b">Next</a></article>',
})
assert.deepEqual(assetOrigins,['https://images.example.org'])
assert.equal(page.title, 'News')
assert.ok(page.links.includes('/issue/b'))
const spec = {
  site,
  pages: [
    page,
    { ...page, path: '/issue/b' },
    ...Array.from({ length: 1000 }, (_, i) => ({ path: '/issue/' + i })),
  ],
  budget: 2,
  include: ['/issue/a', '/issue/b'],
  prefix: '/issue',
}
const plan = run({ action: 'publication-plan', ...spec })
assert.throws(() =>
  act('start', { ...spec, budget: 3, approval: plan.approval }),
)
assert.equal(act('start', { ...spec, approval: plan.approval }).selected, 2)
assert.equal(act('status', { filter: 'sampled-out' }).rows.length, 50)
assert.equal(plan.loadEstimate.desktopAndPhone,4)
const signal=(budget,coverage)=>run({action:'progress',assignment,note:'Reviewing sample',budget,coverage})
assert.equal(signal({loads:3,limit:10,links:9,linkLimit:10,estimate:8}).remainingLinks,1)
assert.throws(()=>signal({loads:4,limit:10,links:8}))
assert.throws(()=>signal({loads:4,limit:10,links:11}))
assert.throws(()=>signal({loads:4,limit:11}))
assert.throws(()=>signal(undefined,{articles:1,desktop:3,phone:1}))
signal({loads:4,limit:11,decision:'extend'})
for(let i=0;i<9;i++)run({action:'progress',assignment,note:'New milestone '+i})
assert.equal(run({action:'publication-summary'})[0].budget.links,9)
assert.equal(run({action:'publication-summary'})[0].budget.limit,11)
const claim = () => act('claim', { worker: 'Reader', build, size: 2 })
const first = claim()
assert.equal(claim().paths.length, 0)
db.exec('update publication_pages set expires=1')
assert.throws(() => act('heartbeat', { lease: first.lease, build }))
assert.ok(act('claim', { worker: 'Reader', build: 'drift' }).paused)
act('control', { state: 'active', build })
const { lease } = claim()
db.prepare("insert into investigations values(?,?,0,'closed',1,2,1,0)").run(
  id,
  JSON.stringify({ site }),
)
db.prepare('insert into proof_members values(?,?)').run(id, assignment)
const items = []
for (const [n, path] of spec.include.entries()) {
  const seq = n + 1,
    key = String(seq).repeat(64)
  db.prepare(
    "insert into observations(id,seq,action,route,viewport,language,focus,blocked,at) values(?,?,'open',?,'desktop','en','',0,1)",
  ).run(id, seq, path)
  db.prepare('insert into visitor_findings values(?,?,?,?,null)').run(
    id,
    key,
    seq,
    JSON.stringify({
      title: 'Title',
      observed: 'Wrong',
      expected: 'Correct',
      steps: 'Read',
      kind: 'defect',
      severity: 'low',
      confidence: 'high',
    }),
  )
  items.push({ id, key, version: 0 })
  const record = {
    lease,
    build,
    path,
    outcome: 'concern',
    note: 'Checked',
    evidence: id,
    seq,
    observations: [{ topic: 'Edition', value: String(seq) }],
  }
  assert.throws(() => act('record', { ...record, seq: 5 }))
  if (n) {
    act('record', { ...record, outcome: 'blocked' })
    act('retry', { path })
    record.lease = claim().lease
  }
  act('record', record)
}
assert.equal(act('consistency').conflicts.length, 1)
assert.equal(act('consistency').repeatedTitles.length, 1)
assert.ok(publicationGaps(db, assignment).length)
act('signoff', { note: 'Reconciled' })
assert.deepEqual(publicationGaps(db, assignment), [])
db.exec("update proof_assignments set phase='finished'")
const merge = () =>
  run({ action: 'bulk-review', items, decision: 'combine', confirmed: true })
assert.equal(merge().updated, 2)
assert.throws(merge)
assert.match(
  db
    .prepare('select snapshot from report_reviews where key=?')
    .get(items[0].key).snapshot,
  /issue\/b/,
)
const calibration = {
  site,
  sameSample: true,
  human: ['A', 'B'],
  reviews: [
    { key: items[0].key, verdict: 'match', reference: 'A' },
    { key: items[1].key, verdict: 'novel' },
  ],
}
assert.equal(act('score', calibration).recall, 0.5)
assert.throws(() =>
  act('score', { ...calibration, site: { ...site, build: 'different' } }),
)
db.close()
console.log(
  'Publication inventory, sample, drift, recovery, evidence, cross-page review and consolidation passed',
)
import { connection, sites } from './workers/connections.mjs'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execFileSync } from 'node:child_process'
const dir = mkdtempSync(join(tmpdir(), 'publication-test-'))
try {
  const project = join(dir, 'host'),
    other = join(dir, 'publication'),
    home = join(project, 'proof.sqlite')
  for (const folder of [project, other]) {
    mkdirSync(join(folder, 'private'), { recursive: true })
    const fixture = new DatabaseSync(join(folder, 'proof.sqlite'))
    fixture.exec(readFileSync('crates/proof/src/schema.sql', 'utf8'))
    fixture.close()
  }
  const file = join(project, 'private/reporting-projects.json'),
    adapter = join(other, 'private/staff-bridge.mjs')
  writeFileSync(adapter, "throw Error('unexpected delivery')", { mode: 0o600 })
  writeFileSync(
    file,
    JSON.stringify({
      publication: {
        target: 'trial',
        origin: site.origin,
        prefix: '/issue',
        language: 'en',
      },
    }),
    { mode: 0o600 },
  )
  assert.deepEqual(sites(home), {})
  writeFileSync(join(project, 'private/monitors.txt'), 'publication')
  assert.equal(connection(home, 'publication', 'list').adapter, adapter)
  assert.throws(() => connection(home, 'publication', 'open'))
  assert.throws(() => connection(home, '../publication', 'list'))
  const response = execFileSync(process.execPath, ['workers/adapter.mjs'], {
    env: { ...process.env, PROOF_DB: home, PROOF_LOCAL_PROJECT: 'host' },
    input: JSON.stringify({
      path: '/reporting',
      data: { storage: 'publication', action: 'queue' },
    }),
    encoding: 'utf8',
  })
  assert.match(response, /"items":\[\]/)
  chmodSync(file, 0o644)
  assert.throws(() => sites(home))
  console.log(
    'Opt-in Studio reporting, scoped database and adapter restrictions passed',
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
