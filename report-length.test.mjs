// Report length, from the finding to the receiver, with made-up reports.
// The receiver is a stand-in that refuses anything over the length it accepts.
import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const origin = 'https://www.example.org'
function setup(t, textLimit) {
  const root = mkdtempSync(join(tmpdir(), 'pp-length-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const dir = join(root, 'projects/work')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'proof.sqlite'))
  db.exec(readFileSync('crates/proof/src/schema.sql', 'utf8'))
  db.close()
  const log = join(root, 'received')
  const adapter = join(root, 'adapter.mjs')
  writeFileSync(
    adapter,
    `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs'
const x = JSON.parse(readFileSync(0, 'utf8'))
const answer = (more) => console.log(JSON.stringify({ destination: x.destination, key: x.key, reference: null, acknowledged: false, ...more }))
if (x.operation === 'create') {
  const { report: r, observation: o, site, byline } = x.content
  const text = ['[PP-' + x.key.slice(0, 20) + ']', r.title, 'Observed ' + r.observed, 'Expected ' + r.expected, 'Steps ' + r.steps, [site.build, o.viewport, r.kind, r.severity, r.confidence].join(' / '), byline].join('\\n')
  if (text.length > ${textLimit ?? 500}) answer({ failed: true, notSent: true })
  else {
    appendFileSync(${JSON.stringify(log)}, JSON.stringify(text) + '\\n')
    answer({ reference: '41', acknowledged: true })
  }
} else answer()
`,
    { mode: 0o700 },
  )
  const env = {
    ...process.env,
    PROOF_DB: join(dir, 'proof.sqlite'),
    PROOF_STAFF_ADAPTER: adapter,
    PROOF_STAFF_STUDIO: JSON.stringify({
      target: 'example-site',
      origin,
      prefix: '',
      language: 'en',
    }),
  }
  const run = (args, data) =>
    JSON.parse(
      execFileSync(process.execPath, ['workers/explore.mjs', ...args], {
        input: data === undefined ? '' : JSON.stringify(data),
        env,
        stdio: 'pipe',
        encoding: 'utf8',
      }),
    )
  const install = (limit) => {
    const source = join(root, 'source.json')
    writeFileSync(
      source,
      JSON.stringify({
        version: 1,
        id: 'example',
        reportingTool: {
          key: 'team-reports',
          name: 'Example Reports',
          ...(limit === undefined ? {} : { textLimit: limit }),
        },
        hosts: ['example.org'],
        destinations: ['team-reports'],
        apps: {
          site: {
            sites: [{ origin, prefix: '', target: 'example-site' }],
            paths: ['/'],
          },
        },
      }),
    )
    return run(['organization', 'install', source])
  }
  const reporting = (data) => run(['reporting'], data)
  install(textLimit)
  const assignment = reporting({
    action: 'open',
    title: 'Length',
    mode: 'review',
  }).assignment
  // Fields are filled so that the outgoing text has exactly this many characters.
  const add = (size, title) => {
    const finding = {
      title,
      observed: 'Seen. ',
      expected: 'Expected. ',
      steps: 'Open it. ',
      kind: 'defect',
      severity: 'medium',
      confidence: 'high',
    }
    const { id } = run(['import'], {
      assignment,
      tool: 'manual',
      target: 'example-site',
      build: 'b1',
      goal: 'Check the length',
      limitations: 'Made-up report',
      items: [
        {
          route: '/news',
          language: 'en',
          viewport: 'desktop',
          stage: 'journey',
          reference: 'note-1',
          finding: fill(finding, size),
        },
      ],
    })
    const item = () => reporting({ action: 'list', id }).items[0]
    return { id, item }
  }
  return {
    lock: join(root, 'organization.lock'),
    received: () =>
      existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((l) => JSON.parse(l))
        : [],
    install,
    reporting,
    assignment,
    add,
  }
}
// The marker, labels, build line and attribution around the four fields.
const around = [
  '[PP-' + '0'.repeat(20) + ']',
  'Observed ',
  'Expected ',
  'Steps ',
  'b1 / desktop / defect / medium / high',
  'Percy (Proof Parlour)',
]
function fill(finding, size) {
  const f = { ...finding }
  const fields = ['observed', 'expected', 'steps']
  // Seven lines, so six line breaks.
  let left = size - around.join('').length - 6 - f.title.length
  for (const [n, k] of fields.entries()) {
    const share = n === 2 ? left : Math.floor(size / 4)
    f[k] = f[k].padEnd(share, 'word ').slice(0, share - 1) + '.'
    left -= share
  }
  return f
}
const save = (s, { id }, i, more = {}) =>
  s.reporting({
    action: 'save',
    id,
    key: i.key,
    version: i.version,
    decision: 'approved',
    draft: i.draft,
    page: { origin, route: '/news', language: 'en' },
    ...more,
  })
function send(s, report) {
  save(s, report, report.item())
  const ready = report.item()
  const base = { id: report.id, key: ready.key, token: ready.plan.token }
  s.reporting({ ...base, action: 'grant', version: ready.version })
  return s.reporting({ ...base, action: 'send', version: ready.version + 1 })
}

test('a tool that accepts 2,000 gets a report of 1,800 whole and never one of 2,100', (t) => {
  const s = setup(t, 2000)
  const report = s.add(1800, 'Complete report')
  const before = report.item()
  assert.equal(before.plan.text.length, 1800)
  assert.equal(before.plan.blocked, undefined)
  const over = s.add(2100, 'Oversized report')
  const audit = s.reporting({
    action: 'draft-audit',
    assignment: s.assignment,
  })
  assert.equal(audit.limit, 2000)
  assert.deepEqual(
    audit.rewrite.map((r) => [r.title, r.excess]),
    [['Oversized report', 100]],
  )
  assert.equal(send(s, report).reference, '41')
  assert.deepEqual(s.received(), [before.plan.text])
  for (const k of ['observed', 'expected', 'steps'])
    assert.ok(s.received()[0].includes(before.original[k]))
  save(s, over, over.item())
  const { plan } = over.item()
  assert.equal(plan.token, undefined)
  assert.equal(
    plan.blocked,
    'Shorten by 100 characters. Example Reports accepts 2000, attribution included.',
  )
  assert.equal(s.received().length, 1)
})
test('without the setting the limit stays 500', (t) => {
  const s = setup(t)
  const fits = s.add(500, 'Short report')
  const over = s.add(501, 'Longer report')
  assert.equal(fits.item().plan.blocked, undefined)
  assert.match(over.item().plan.blocked, /^Shorten by 1 characters\. .* 500,/)
  assert.equal(
    s.reporting({ action: 'draft-audit', assignment: s.assignment }).limit,
    500,
  )
})
test('raising the limit offers the earlier text of unsent drafts only', (t) => {
  const s = setup(t)
  const report = s.add(1200, 'Shortened report')
  const whole = report.item()
  s.reporting({
    action: 'shorten',
    id: report.id,
    key: whole.key,
    version: whole.version,
    title: 'Shortened report',
    observed: 'Seen briefly',
    expected: 'Expected briefly',
    steps: 'Open it',
  })
  s.install(2000)
  const short = report.item()
  assert.equal(short.draft.observed, 'Seen briefly')
  assert.deepEqual(short.beforeShorten, whole.draft)
  save(s, report, short, { draft: short.beforeShorten })
  assert.equal(report.item().plan.text.length, 1200)
  assert.deepEqual(s.received(), [])
})
test('the limit is checked, and the lock stays readable for earlier versions', (t) => {
  const s = setup(t, 2000)
  for (const limit of [499, 5001, '2000', 1000.5])
    assert.throws(() => s.install(limit))
  const lock = JSON.parse(readFileSync(s.lock, 'utf8'))
  assert.deepEqual(lock.tool, { key: 'team-reports', name: 'Example Reports' })
})
