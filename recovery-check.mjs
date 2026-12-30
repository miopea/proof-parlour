import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { reporting } from './workers/reporting.mjs'
const db = new DatabaseSync(':memory:')
db.exec(readFileSync('crates/proof/src/schema.sql', 'utf8'))
const run = (x) => reporting(db, x, 'cli')
const build = 'rev-123',
  site = { origin: 'https://example.org', build }
const { assignment } = run({
  action: 'open',
  title: 'Journal',
  mode: 'local',
  proofMode: 'opportunity',
  scope: {
    brief: 'Read the issue',
    depth: 'quick',
    build,
    areas: { functional: ['Covered', 'Missing'], code: ['Server'] },
    repository: { approved: true, scope: 'Reader only', revision: build },
  },
})
let current = assignment
const act = (action, params = {}) =>
  run({ action, assignment: current, ...params })
const spec = {
  site,
  pages: [{ path: '/mag/a', template: 'article' }],
  prefix: '/mag',
  budget: 1,
  profile: { target: 'trial', requirePassages: 'yes' },
}
const { approval } = run({ action: 'publication-plan', ...spec })
act('publication-start', { ...spec, approval })
const assess = (items) => act('assess', { items, build })
const row = {
  area: 'functional',
  unit: 'Covered',
  evidence: 'Reader check one',
  status: 'reviewed',
  note: 'Story visible',
}
const remaining = { ...row, unit: 'Missing', status: 'partial' }
const code = { ...row, area: 'code', unit: 'Server' }
assert.equal(assess([row, remaining]).next.action, 'retry')
assert.throws(() => assess([code]))
const constraint = {
  reason: 'dependency',
  attempt: 'Retried after fixture setup',
  remaining: 'Need the missing edition',
}
assess([{ ...remaining, constraint }])
assess([code])
const audit = act('reconcile')
const close = {
  phase: 'limited',
  note: 'Awaiting the edition',
  acknowledge: audit.acknowledge,
}
assert.throws(() => act('progress', close))
act('progress', {
  ...close,
  limitations: audit.retry.map(({ gap }) => ({ gap, ...constraint })),
})
const options = { assignment, build, fullArticles: true, bothViews: true }
assert.throws(() => run({ action: 'resume-plan', ...options, build: 'other' }))
assert.throws(() => run({ action: 'resume-plan', ...options, prefix: '/else' }))
const preview = run({ action: 'resume-plan', ...options })
assert.equal(preview.outstanding.length, 1)
assert.equal(preview.outstanding[0].unit, 'Missing')
const request = {
  action: 'resume',
  ...options,
  confirmed: true,
  approval: preview.approval,
}
assert.throws(() => run({ ...request, fullArticles: false }))
current = run(request).assignment
assert.equal(run(request).assignment, current)
assert.notEqual(current, assignment)
assert.throws(() => assess([row]))
const { lease } = act('publication-claim', { worker: 'Reader', build })
const review = {
  reference: 'Screenshot batch A',
  reading: 'full',
  phone: 'inspected',
  desktop: 'inspected',
  language: 'en',
  source: 'saved-evidence',
}
const page = {
  path: '/mag/a',
  lease,
  build,
  outcome: 'clear',
  note: 'Reviewed in full',
  review,
}
for (const delta of [
  { reading: 'scan' },
  { phone: 'captured' },
  { language: 'fr' },
])
  assert.throws(() =>
    act('publication-record', { ...page, review: { ...review, ...delta } }),
  )
assert.throws(() => act('publication-record', page))
const passages = {
  digest: 'b'.repeat(64),
  words: 3000,
  ranges: [
    [1, 2000, 'first'],
    [2001, 3000, 'last'],
  ],
}
for (const ranges of [
  [[1, 3000, 'first']],
  [[1, 100, 'part']],
  [
    [1, 2000, 'a'],
    [2002, 3000, 'b'],
  ],
  [
    [1, 2000, 'a'],
    [2001, 3000, 'a'],
  ],
])
  assert.throws(() =>
    act('publication-record', {
      ...page,
      review: { ...review, passages: { ...passages, ranges } },
    }),
  )
act('publication-record', { ...page, review: { ...review, passages } })
const details = act('publication-status')
assert.equal(details.passageReads, 1)
assert.equal(details.languages[0].language, 'en')
act('publication-signoff', { note: 'Compared the issue' })
assess([{ ...row, unit: 'Missing' }])
assert.equal(act('reconcile').gaps.length, 0)
act('progress', { phase: 'finished', note: 'Finished the follow-up' })
assert.throws(() => run({ action: 'resume-plan', ...options }))
assert.equal(
  db.prepare('select state from publication_pages where id=?').get(assignment)
    .state,
  'pending',
)
assert.equal(db.prepare('select count(*) n from staff_events').get().n, 0)
console.log(
  'Recovery gates, scope isolation, linked follow-up, independent evidence and closure passed',
)
db.prepare(
  "insert into proof_activity(assignment,at,kind,label) values(?,unixepoch(),'milestone','Budget · 5 of 12 loads · 2 of 6 link checks')",
).run(current)
const expand = {
  newPages: 3,
  inventory: ['b', 'c', 'd'].map((x) => ({
    path: '/mag/' + x,
    language: 'en',
  })),
  reserve: 3,
}
const more = run({ action: 'resume-plan', ...options, expand })
assert.equal(more.expansion.extra.length, 2)
assert.equal(more.expansion.remainingLinks, 4)
assert.throws(() =>
  run({
    action: 'resume-plan',
    ...options,
    expand: { ...expand, inventory: [{ path: '/else' }] },
  }),
)
const resumeMore = { ...request, approval: more.approval, expand }
assert.throws(() => run({ ...resumeMore, expand: { ...expand, reserve: 2 } }))
const next = run(resumeMore)
assert.equal(next.pages, 2)
assert.equal(next.budget.loads, 5)
assert.equal(next.checks, 2)
db.close()
