// Cross-runtime migration regression. Use only synthetic fixtures in a disposable project.
import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const dir = mkdtempSync(join(tmpdir(), 'proof-migration-'))
const env = {
  ...process.env,
  PROOF_DB: join(dir, 'project.sqlite'),
  PROOF_EVIDENCE_DIR: join(dir, 'files'),
}
const native = ['target/release/proofparlour'],
  old = ['node', 'work.ts']
const run = ([file, ...prefix], args, input) =>
  execFileSync(file, [...prefix, ...args], {
    env,
    encoding: 'utf8',
    input,
    timeout: 30000,
    stdio: 'pipe',
  })
const cli = (binary, ...args) => JSON.parse(run(binary, args))
const equal = (...args) =>
  assert.deepEqual(cli(native, ...args), cli(old, ...args))
try {
  const rpc =
    JSON.stringify({ jsonrpc: '2.0', method: 'tools/list', id: 1 }) + '\n'
  const listing = JSON.parse(run(native, ['mcp'], rpc))
  const extra = listing.result.tools.splice(14)
  assert.deepEqual(
    extra.map((t) => t.name),
    [
      'campaign_propose',
      'campaign_monitor',
      'campaign_ai_claim',
      'campaign_ai_finish',
      'campaign_ai_release',
    ],
  )
  assert.deepEqual(listing, JSON.parse(run(old, ['mcp'], rpc)))
  for (const [writer, reader] of [
    [old, native],
    [native, old],
  ]) {
    const { id } = cli(writer, 'run')
    assert.ok(id)
    for (const command of ['read', 'brief']) equal(command, id)
    equal('history')
    equal('evidence', id, '0')
    const receipt = cli(writer, 'files', 'save', id, '1')
    assert.equal(
      cli(reader, 'files', 'verify', receipt.key, receipt.sha256).verified,
      true,
    )
    assert.throws(() =>
      cli(reader, 'files', 'verify', receipt.key, '0'.repeat(64)),
    )
    equal('files', 'read', receipt.key)
    equal('files', 'retention')
    const { lease } = cli(writer, 'claim', id)
    cli(reader, 'finish', lease, 'confirmed', 'Local upgrade test')
    equal('brief', id)
  }
  const config = join(dir, 'settings.yml')
  writeFileSync(config, run(native, ['config', 'export']).replace('390', '400'))
  equal('config', 'preview', config)
  assert.equal(cli(native, 'config', 'apply', config, '0').revision, 1)
  assert.throws(() => cli(native, 'config', 'apply', config, '0'))
  const saved = join(dir, 'snapshot.sqlite')
  cli(native, 'snapshot', saved)
  assert.throws(() => cli(native, 'snapshot', saved))
  env.PROOF_DB = saved
  equal('history')
  assert.equal(cli(native, 'history').length, 2)
  // People get readable text in a terminal. Pipes, above, and --json get JSON.
  if (process.platform === 'linux') {
    const terminal = (command) =>
      execFileSync('script', ['-qec', native[0] + ' ' + command, '/dev/null'], {
        env,
        encoding: 'utf8',
        timeout: 30000,
      })
    const runs = cli(native, 'history')
    assert.match(terminal('history'), /newest first[\s\S]*waiting for review/)
    assert.match(terminal('brief ' + runs[0].run_id), /^.+\r?\n\d+ findings?: /)
    assert.deepEqual(JSON.parse(terminal('history --json')), runs)
  }
  assert.throws(() => cli(native, 'publication', 'run', config, 'invalid'))
  assert.equal(cli(native, 'status').pending, null)
  // Proof data must never be left out of a backup that reports success.
  const refused = (args, reason) => {
    assert.throws(
      () => run(native, args),
      (e) => e.status !== 0 && reason.test(String(e.stderr)),
    )
  }
  const project = (name) => {
    env.PROOF_DB = join(dir, name)
  }
  const explore = (action, data) =>
    JSON.parse(run(native, ['explore', action], JSON.stringify(data)))
  project('proofs.sqlite')
  const { assignment } = explore('reporting', {
    action: 'open',
    title: 'Recovery test',
    mode: 'local',
  })
  const finding = {
    kind: 'defect',
    title: 'Missing link',
    observed: 'Link missing',
    expected: 'Help is linked',
    steps: 'Open home',
    severity: 'medium',
    confidence: 'high',
  }
  const batch = explore('import', {
    target: 'example',
    build: 'abc',
    goal: 'Open home',
    limitations: 'Single visit',
    tool: 'playwright',
    assignment,
    items: [
      {
        stage: 'visual',
        reference: 'shot',
        route: '/home',
        viewport: 'desktop',
        finding,
      },
    ],
  })
  const review = () =>
    explore('reporting', { action: 'list', id: batch.id }).items[0]
  explore('reporting', {
    action: 'save',
    id: batch.id,
    key: review().key,
    version: 0,
    decision: 'deferred',
    draft: { ...finding, title: 'Edited title' },
    page: { origin: 'https://example.org', route: '/home', language: 'en' },
    note: 'Check again later',
  })
  const original = review()
  assert.equal(original.decision, 'deferred')
  const archive = join(dir, 'backup.json')
  refused(
    ['backup', archive],
    /Nothing was saved.*proofs: 1, investigations: 1, findings: 1.*snapshot NEW_FILE/,
  )
  assert.equal(existsSync(archive), false)
  const whole = join(dir, 'proofs-snapshot.sqlite')
  cli(native, 'snapshot', whole)
  const db = new DatabaseSync(whole)
  db.exec(`INSERT INTO proof_schedule VALUES(1,1,0);
    CREATE TRIGGER planted AFTER INSERT ON runs BEGIN DELETE FROM jobs; END;`)
  db.close()
  const sha256 = createHash('sha256').update(readFileSync(whole)).digest('hex')
  project('recovered.sqlite')
  refused(['restore', whole, '0'.repeat(64)], /expected SHA-256/)
  const damaged = join(dir, 'damaged.sqlite')
  const bytes = readFileSync(whole)
  writeFileSync(damaged, bytes.subarray(0, bytes.length / 2))
  refused(['restore', damaged], /damaged/)
  const other = join(dir, 'other.sqlite')
  const unrelated = new DatabaseSync(other)
  unrelated.exec('CREATE TABLE notes(id)')
  unrelated.close()
  refused(['restore', other], /not a Proof Parlour snapshot/)
  assert.equal(existsSync(env.PROOF_DB), false)
  const result = cli(native, 'restore', whole, sha256)
  assert.deepEqual(
    [result.proofs, result.investigations, result.findings, result.decisions],
    [1, 1, 1, 1],
  )
  assert.deepEqual(review(), original)
  assert.equal(cli(native, 'status').schedule, null)
  const restored = new DatabaseSync(env.PROOF_DB)
  const triggers = restored
    .prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
    .all()
    .map((t) => t.name)
  restored.close()
  assert.ok(triggers.includes('proof_started'))
  assert.ok(!triggers.includes('planted'))
  refused(['restore', whole], /empty project/)
  assert.deepEqual(review(), original)
  // Comparison runs keep their portable archive, and restore the same way.
  project('runs.sqlite')
  cli(native, 'run')
  assert.equal(cli(native, 'backup', archive).saved, 1)
  project('runs-restored.sqlite')
  assert.equal(cli(native, 'restore', archive).restored, 1)
  assert.deepEqual(
    readdirSync('private').filter((n) => n.startsWith('restore-')),
    [],
  )
  // Command errors name the entry to correct without repeating its value.
  const says = (args, input, expected) =>
    assert.throws(
      () => run(native, args, input),
      (e) => {
        const text = String(e.stderr)
        assert.match(text, expected)
        assert.doesNotMatch(text, /private value|\n\s+at /)
        return true
      },
    )
  const reporting = ['explore', 'reporting']
  const scope = {
    brief: 'Check help',
    build: 'abc',
    depth: 'quick',
    areas: { functional: ['Open help'] },
  }
  const open = (extra) =>
    JSON.stringify({
      action: 'open',
      title: 'Command errors',
      scope: { ...scope, ...extra },
    })
  says(reporting, '{"action":', /not valid JSON/)
  says(reporting, '{"action":"private value"}', /missing action. Use one of/)
  says(reporting, open({ build: 'private value' }), /^scope\.build: /m)
  says(
    reporting,
    open({ build: 'private value', depth: 'private value' }),
    /^scope\.depth: /m,
  )
  const { assignment: approved } = JSON.parse(run(native, reporting, open({})))
  const unknownUnit = {
    area: 'functional',
    unit: 'Closed help',
    status: 'reviewed',
    note: 'Help opens',
    evidence: 'help-01',
  }
  says(
    reporting,
    JSON.stringify({
      action: 'assess',
      assignment: approved,
      build: 'abc',
      items: [unknownUnit],
    }),
    /Unknown scope unit\. Approved units for functional: Open help/,
  )
  says(['frobnicate'], '', /Unknown command\. Run proofparlour help/)
  says(['doctor', 'netscape'], '', /chromium, firefox or webkit/)
  // Reading a mistyped project reports it and creates nothing.
  const absent = 'absent-' + Date.now()
  for (const args of [['history'], ['explore', 'list']])
    says(['--project', absent, ...args], '', /No project named absent-/)
  assert.equal(existsSync(join('private/projects', absent)), false)
  console.log(
    'Migration, MCP schemas, evidence, reviews, settings, snapshot and recovery verified.',
  )
} finally {
  rmSync(dir, { recursive: true, force: true })
}
