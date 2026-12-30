import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { deliver } from './workers/staff.mjs'
const dir = mkdtempSync(join(tmpdir(), 'parlour-investigation-'))
const dbPath = join(dir, 'test.sqlite')
const binary = 'target/release/proofparlour'
const env = { ...process.env, PROOF_DB: dbPath }
delete env.PROOF_STAFF_ADAPTER
delete env.PROOF_VISITOR_ADAPTER
const cli = (args, input = '') =>
  JSON.parse(
    execFileSync(binary, ['explore', ...args], {
      encoding: 'utf8',
      env,
      input,
      timeout: 30000,
      stdio: 'pipe',
    }),
  )
let id
const act = (...args) => cli([id, ...args.map(String)])
try {
  const manifest = join(dir, 'scope.json')
  const scope = {
    site: { origin: 'https://www.example.org', build: 'abc' },
    goal: 'Read the menu',
    paths: ['/'],
  }
  const plan = (extra) => {
    writeFileSync(manifest, JSON.stringify({ ...scope, ...extra }))
    return cli(['preview', manifest])
  }
  assert.throws(() => plan({ persona: 'administrator' }))
  assert.throws(() => plan({ persona: 'member' }))
  assert.throws(() => plan({ staticPrefixes: ['/'] }))
  assert.throws(() => plan({ staticPrefixes: ['/_next/static/'] }))
  assert.throws(() => plan({ engine: 'safari' }))
  assert.notEqual(
    plan({ engine: 'firefox' }).approval,
    plan({ engine: 'webkit' }).approval,
  )
  assert.throws(() => plan({ publicStatic: true, staticPrefixes: ['/api/'] }))
  assert.ok(
    plan({ publicStatic: true, staticPrefixes: ['/_next/static/'] }).approval,
  )
  const authFile = join(dir, 'authorized-fixture.mjs')
  env.PROOF_VISITOR_ADAPTER = authFile
  writeFileSync(
    authFile,
    "export const approve=scope=>scope.persona==='member'",
  )
  assert.throws(() => plan({ persona: 'nonmember' }))
  assert.throws(() => plan({ persona: 'member', minutes: 30 }))
  const approved = plan({ persona: 'member' })
  assert.equal(approved.persona, 'member')
  writeFileSync(authFile, 'export const approve=()=>true')
  assert.throws(() => cli(['start', manifest, approved.approval]))
  delete env.PROOF_VISITOR_ADAPTER
  const draft = plan({})
  assert.equal(draft.method, 'GET')
  assert.throws(() => plan({ paths: ['/?token=secret'] }))
  assert.throws(() =>
    plan({ site: { origin: 'https://127.0.0.1', build: 'abc' } }),
  )
  assert.equal(
    plan({ destination: 'team-reports' }).scope.destination,
    'team-reports',
  )
  assert.throws(() => cli(['start', manifest, draft.approval]))
  assert.deepEqual(cli(['list']), [])
  const { approval } = cli(['preview', 'sample'])
  id = cli(['start', 'sample', approval]).id
  assert.throws(() => act('open', '/outside'))
  const initial = act('open', '/')
  assert.throws(() => act('key', 'Enter'))
  assert.equal(initial.route, '/')
  assert.equal(initial.items.length, 5)
  const get = (label) => initial.items.find((i) => i.label === label).id
  assert.equal(act('key', 'Tab').focus, 'Larger text')
  assert.throws(() => act('follow', get('Other trails')))
  assert.throws(() => act('click', 6))
  const closedView = act('shot')
  act(
    'review',
    closedView.seq,
    'visual',
    'clear',
    'Reviewed the collapsed view',
  )
  const missingVisual = () =>
    act('status').outstanding.filter(
      (x) =>
        x.route === '/' && x.viewport === 'desktop' && x.stage === 'visual',
    )
  assert.deepEqual(missingVisual(), [])
  const read = act('read')
  assert.ok(!read.text.includes('PRIVATE_SENTINEL'))
  assert.ok(!read.text.includes('Take the ferry'))
  const partial = act('read', 10)
  assert.throws(() =>
    act('review', partial.seq, 'editorial', 'clear', 'Partial read only'),
  )
  act('review', read.seq, 'editorial', 'candidate', 'Repeated article')
  const expanded = act('click', get('Getting there'))
  assert.notEqual(expanded.pageState, closedView.pageState)
  assert.equal(missingVisual()[0].firstSeq, expanded.seq)
  const enlarged = act('click', get('Larger text'))
  assert.notEqual(enlarged.pageState, expanded.pageState)
  assert.equal(missingVisual().length, 2)
  assert.match(act('read').text, /Take the ferry/)
  act('click', get('Larger text'))
  assert.equal(act('viewport', 'landscape').viewport, 'landscape')
  const img = act('shot', get('A lighthouse'))
  assert.ok(existsSync(img.picture))
  assert.throws(() =>
    act('review', img.seq, 'visual', 'clear', 'Cannot clear from crop'),
  )
  assert.throws(() => act('review', read.seq, 'visual', 'clear', 'No image'))
  act(
    'review',
    img.seq,
    'visual',
    'candidate',
    'Caption differs from sailboat.',
  )
  assert.throws(() => act('finish', 'complete', 'No gaps'))
  act('progress', 'Checking how the illustration responds to zoom.')
  const two = cli(
    [id, 'batch'],
    JSON.stringify([
      ['measure', get('A lighthouse')],
      ['measure', get('A lighthouse')],
    ]),
  )
  assert.equal(two.completed.length, 2)
  const [a, b] = two.completed
  assert.ok(a.dimensions.width > 0)
  assert.equal(act('compare', a.seq, b.seq).delta.artWidth, 0)
  assert.throws(() => act('compare', a.seq, 9999))
  const stopped = cli(
    [id, 'batch'],
    JSON.stringify([['inspect'], ['open', '/outside'], ['open', '/']]),
  )
  assert.equal(stopped.stoppedAt, 2)
  assert.equal(stopped.completed.length, 1)
  const record = (rows) => cli([id, 'record'], JSON.stringify(rows))
  const outcome = {
    type: 'review',
    seq: expanded.seq,
    stage: 'keyboard',
    note: 'Focus moved on activation',
    outcome: 'candidate',
    evidence: [closedView.seq],
  }
  const validation = cli(
    [id, 'validate-record'],
    JSON.stringify([
      outcome,
      { ...outcome, seq: 9999 },
      { ...outcome, seq: 8888 },
    ]),
  )
  assert.equal(validation.saved, false)
  assert.deepEqual(
    validation.errors.map((e) => e.item),
    [2, 3],
  )
  assert.throws(() => record([outcome, { ...outcome, seq: 9999 }]))
  assert.equal(act('status').decisions.length, 3)
  const report = {
    evidence: [a.seq, b.seq],
    title: 'Caption mismatch',
    observed: 'Sailboat',
    expected: 'Lighthouse',
    steps: 'Inspect the image',
    kind: 'defect',
    severity: 'low',
    confidence: 'high',
  }
  const add = () =>
    cli([id, 'finding', String(img.seq)], JSON.stringify(report))
  const finding = add()
  assert.ok(finding.added)
  assert.equal(add().added, false)
  assert.throws(() => act('handoff', finding.key))
  assert.throws(() => act('deliver', finding.key, 'create'))
  const hours = act('follow', get('Visitor centre hours'))
  assert.match(hours.route, /hours/)
  const probe = new DatabaseSync(dbPath)
  const original = probe
    .prepare('select detail from observations where id=? and seq=?')
    .get(id, hours.seq).detail
  assert.equal(JSON.parse(original).destinationReached, true)
  const change = probe.prepare(
    'update observations set detail=? where id=? and seq=?',
  )
  change.run(
    JSON.stringify({ ...JSON.parse(original), destinationReached: false }),
    id,
    hours.seq,
  )
  assert.throws(
    () => act('review', hours.seq, 'journey', 'clear', 'Refused navigation'),
    (e) => /verified destination/.test(String(e.stderr)),
  )
  change.run(original, id, hours.seq)
  probe.close()
  assert.match(act('read').text, /Parking fees/)
  assert.equal(act('back').route, '/')
  assert.equal(act('close').closed, true)
  const status = act('status')
  assert.equal(status.state, 'closed')
  assert.ok(status.outstanding.length)
  assert.equal(status.findings.length, 1)
  assert.equal(status.decisions.length, 3)
  assert.deepEqual(status.findings[0].body.evidence, [img.seq, a.seq, b.seq])
  assert.ok(status.outstanding.every((x) => x.outcome === 'unreviewed'))
  assert.throws(() => record([{ ...outcome, evidence: [9999] }]))
  const saved = record([
    outcome,
    {
      ...outcome,
      seq: enlarged.seq,
      stage: 'editorial',
      outcome: 'excluded',
      note: 'Layout change only, text checked independently.',
    },
    { type: 'finding', seq: img.seq, body: report },
  ])
  assert.equal(saved[2].added, false)
  assert.equal(act('brief').coverage.excluded, 1)
  assert.equal(act('brief').coverage.candidate, 3)
  assert.equal(act('brief').completion, 'incomplete')
  assert.throws(() => act('finish', 'complete', 'No gaps'))
  // Brief and finish name the same checks, including an excluded one.
  const { finish } = act('brief')
  assert.equal(finish.complete, false)
  assert.ok(finish.reasons.some((x) => /^editorial on .+ is excluded$/.test(x)))
  assert.match(finish.next, /finish limited --accept-gaps/)
  for (const kind of ['complete', 'limited'])
    assert.throws(
      () => act('finish', kind, 'No gaps'),
      (e) =>
        [...finish.reasons, finish.next].every((x) =>
          String(e.stderr).includes(x),
        ),
    )
  assert.equal(
    act(
      'review',
      closedView.seq,
      'visual',
      'partial',
      'Correction after checking the view again',
    ).corrected,
    true,
  )
  assert.equal(act('status').corrections.length, 1)
  assert.throws(() =>
    act('review', closedView.seq, 'visual', 'clear', 'Cannot silently restore'),
  )
  act('finish', 'follow-up', 'Review the other viewports.')
  assert.equal(act('brief').completion, 'follow-up')
  assert.throws(() => act('finish', 'limited', 'Missing checks'))
  act(
    'finish',
    'limited',
    '--accept-gaps',
    'Remaining checks outside this pass.',
  )
  assert.equal(act('status').completion, 'limited')
  assert.throws(() => act('finish', 'complete', 'No gaps'))
  assert.throws(() => act('inspect'))
  const db = new DatabaseSync(dbPath)
  // No external systems. The adapter simulates a response lost after creation.
  const adapter = join(dir, 'receiver')
  const log = join(dir, 'sent')
  writeFileSync(
    adapter,
    [
      '#!/usr/bin/env node',
      "const fs=require('node:fs'), req=JSON.parse(fs.readFileSync(0,'utf8'))",
      'const file=' + JSON.stringify(log),
      "const events=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[]",
      "if(req.destination!=='team-reports')process.exit(1)",
      "if(req.operation!=='lookup'){events.push(req);fs.writeFileSync(file,JSON.stringify(events));if(req.operation==='create')process.exit(2)}",
      "console.log(JSON.stringify({key:req.key,reference:events.length?'317':null,acknowledged:events.some(x=>x.event===req.event),destination:'team-reports'}))",
    ].join('\n'),
    { mode: 0o700 },
  )
  const packet = {
    key: finding.key,
    destination: 'team-reports',
    report,
    existing: null,
  }
  delete process.env.PROOF_STAFF_ADAPTER
  assert.throws(() => deliver(db, packet, ['create'], ''))
  process.env.PROOF_STAFF_ADAPTER = adapter
  const preview = deliver(db, packet, ['create'], '')
  assert.equal(preview.sent, false)
  assert.throws(() => deliver(db, packet, ['create', 'wrong'], ''))
  assert.ok(!existsSync(log))
  assert.throws(
    () => deliver(db, packet, ['create', preview.approval], ''),
    /uncertain/,
  )
  assert.equal(
    deliver(db, packet, ['create', preview.approval], '').reference,
    '317',
  )
  packet.existing = '317'
  assert.equal(deliver(db, packet, ['create'], '').created, false)
  for (const op of ['answer', 'retest']) {
    const input = JSON.stringify({
      note: 'Observed in the test build',
      build: 'practice-2',
    })
    const approval = deliver(db, packet, [op], input).approval
    for (let n = 0; n < 2; n++)
      assert.equal(deliver(db, packet, [op, approval], input).reference, '317')
  }
  assert.deepEqual(
    JSON.parse(readFileSync(log, 'utf8')).map((x) => x.operation),
    ['create', 'answer', 'retest'],
  )
  db.close()
  console.log(
    'Single-site CLI, private evidence, keyboard, crop, review gates and Issue Reporting reconciliation passed.',
  )
  const previousCount = cli(['list']).length
  const item = {
    route: '/#results',
    viewport: 'phone',
    stage: 'visual',
    reference: 'contrast.png',
    finding: {
      kind: 'defect',
      title: 'Invisible link',
      steps: 'Open results',
      observed: 'White text on white',
      expected: 'Readable link',
      confidence: 'high',
      severity: 'medium',
    },
  }
  const externalPacket = {
    tool: 'playwright',
    target: 'studio',
    build: 'practice',
    goal: 'Find results',
    limitations: 'Only a phone viewport was checked.',
    items: [item],
  }
  const send = (body) => cli(['import'], JSON.stringify(body))
  assert.throws(() =>
    send({
      ...externalPacket,
      items: [item, { ...item, reference: '../secret' }],
    }),
  )
  assert.throws(() => send({ ...externalPacket, items: [item, item] }))
  assert.throws(() => send({ ...externalPacket, destination: 'team-reports' }))
  assert.equal(cli(['list']).length, previousCount)
  const imported = send(externalPacket)
  assert.deepEqual(send(externalPacket), { id: imported.id, added: false })
  assert.equal(cli([imported.id, 'status']).completion, 'limited')
  assert.equal(cli([imported.id, 'status']).coverage.candidate, 1)
  assert.throws(() => cli([imported.id, 'finish', 'complete', 'all clear']))
} finally {
  if (id)
    try {
      act('close')
    } catch {}
  rmSync(dir, { recursive: true, force: true })
}
