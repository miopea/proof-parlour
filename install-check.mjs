// Linux / WSL smoke test. Only synthetic data. Build the archive first.
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import {
  mkdtempSync,
  rmSync,
  readFileSync,
  readdirSync,
  existsSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const temp = mkdtempSync(join(tmpdir(), 'parlour-test-'))
const prefix = join(temp, 'user install')
const binary = join(prefix, 'bin/proofparlour')
const archive = resolve('dist/proofparlour.tar.gz')
const env = { ...process.env, PROOF_PREFIX: prefix }
for (const key of ['PROOF_DB', 'PROOF_DESIGN_DIR', 'PROOF_EVIDENCE_DIR'])
  delete env[key]
const run = (cmd, args, cwd = temp) =>
  execFileSync(cmd, args, { env, cwd, encoding: 'utf8', timeout: 180000 })
const cli = (...args) => JSON.parse(run(binary, args))
const install = () => run(process.execPath, ['proofparlour/install-local.mjs'])
let studio, browser
try {
  run('tar', ['-xzf', archive])
  assert.ok(!existsSync(join(temp, 'proofparlour/private')))
  install()
  // The guides send agents to worker files that no code imports. Each must be installed.
  const installed = join(prefix, 'share/proofparlour/current')
  const named = new Set(
    readdirSync(installed, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.md') && !f.startsWith('node_modules'))
      .flatMap(
        (f) =>
          readFileSync(join(installed, f), 'utf8').match(
            /\bworkers\/[\w-]+\.\w+/g,
          ) ?? [],
      ),
  )
  assert.ok(named.has('workers/protected-review.mjs'))
  assert.deepEqual(
    [...named].filter((f) => !existsSync(join(installed, f))),
    [],
    'The guides name files that the package leaves out. Add them to package-files.mjs.',
  )
  const { workspace, runtime } = cli('status')
  assert.equal(runtime, 'rust')
  const readiness = () =>
    JSON.parse(
      execFileSync(
        binary,
        ['--project', 'practice-fresh', 'explore', 'reporting'],
        { env, input: JSON.stringify({ action: 'fresh-ready' }) },
      ),
    )
  assert.deepEqual(readiness(), { ready: true })
  const freshProject = cli('--project', 'practice-fresh', 'status')
  writeFileSync(
    join(freshProject.workspace, 'private', 'previous.md'),
    'Synthetic past issue',
  )
  assert.deepEqual(readiness(), { ready: false })
  const unused = cli('--project', 'uninitialized', 'status')
  assert.equal(unused.skillReady, false)
  assert.equal(existsSync(unused.workspace), false)
  assert.equal(cli('doctor').rendered, true)
  assert.throws(() =>
    execFileSync(binary, ['doctor', 'invalid'], { env, stdio: 'pipe' }),
  )
  assert.throws(
    () =>
      execFileSync(binary, ['doctor'], {
        env: { ...env, PLAYWRIGHT_BROWSERS_PATH: join(temp, 'empty') },
        stdio: 'pipe',
      }),
    /Missing chromium/,
  )
  assert.ok(existsSync(join(workspace, 'AGENTS.md')))
  assert.ok(
    readFileSync(join(workspace, 'PROOFPARLOUR.md'), 'utf8').includes(
      'proofparlour --project default publication run',
    ),
  )
  for (const client of ['.claude', '.agents'])
    assert.ok(
      readFileSync(
        join(workspace, client, 'skills/proof-interview/SKILL.md'),
        'utf8',
      ).includes('proofparlour --project default publication preview'),
    )
  for (const client of ['.agents', '.claude']) {
    assert.ok(
      existsSync(
        join(workspace, client, 'skills/proof-interview/playwright-review.mjs'),
      ),
    )
    const helper = await import(
      join(workspace, client, 'skills/proof-interview/signals.mjs')
    )
    assert.equal(typeof helper.measurePage, 'function')
    assert.equal(typeof helper.watchVitals, 'function')
    const { skills, loadMethod } = await import('./workers/methods.mjs')
    for (const [area, name] of Object.entries(skills)) {
      const installed = readFileSync(
        join(workspace, client, 'skills', name, 'SKILL.md'),
        'utf8',
      )
      assert.ok(installed.startsWith(loadMethod(area).content))
    }
    assert.ok(!existsSync(join(temp, 'proofparlour', 'benchmarks')))
    const skill = readFileSync(
      join(workspace, client, 'skills/proof-interview/SKILL.md'),
      'utf8',
    )
    for (const label of [
      'Fresh proof',
      'Regression proof',
      'Opportunity pass',
      'fresh-ready',
      'resolve-project',
      'project-link',
      'scope-template',
      'scope-preview',
      'proofMode',
      'captureReview',
      'writePaths',
    ])
      assert.ok(skill.includes(label))
    assert.ok(
      skill.indexOf('Choose the proof mode first') <
        skill.indexOf('## Interview'),
    )
    assert.ok(skill.includes('## Single-site investigation'))
    assert.ok(skill.includes('finish limited') && skill.includes('stoppedAt'))
    assert.ok(skill.includes('Never manufacture a second origin'))
    assert.ok(
      skill.includes(
        'proofparlour --project default explore preview private/site.yaml',
      ),
    )
  }
  assert.ok(
    readFileSync(join(workspace, 'PROOFPARLOUR.md'), 'utf8').includes(
      'proofparlour --project default explore preview private/site.yaml',
    ),
  )
  assert.deepEqual(cli('history'), [])
  assert.throws(() =>
    execFileSync(binary, ['--project', '../bad', 'history'], {
      cwd: temp,
      env,
      stdio: 'pipe',
    }),
  )
  const other = cli('--project', 'second', 'explore', 'preview', 'sample')
  const trial = cli(
    '--project',
    'second',
    'explore',
    'start',
    'sample',
    other.approval,
  )
  cli('--project', 'second', 'explore', trial.id, 'open', '/')
  cli(
    '--project',
    'second',
    'explore',
    trial.id,
    'progress',
    'Checking the trail.',
  )
  assert.match(run(binary, ['studio', '--help']), /studio \[--port PORT\]/)
  assert.throws(() => run(binary, ['studio', '--port', '0']))
  const port = Number(process.env.PROOF_TEST_PORT || 4377)
  const standard = port === 4377
  studio = spawn(
    binary,
    standard ? ['studio'] : ['studio', '--port', String(port)],
    {
      cwd: temp,
      env: { ...env, PROOF_MONITORS: 'second' },
    },
  )
  const address = await Promise.race([
    once(studio.stdout, 'data').then(([buf]) => buf.toString().trim()),
    once(studio, 'exit').then(() => {
      throw Error('Studio stopped before listening on ' + port)
    }),
  ])
  assert.equal(address, 'http://127.0.0.1:' + port)
  assert.equal(
    JSON.parse(run(join(workspace, 'parlour'), ['status'])).project,
    'default',
  )
  const info = await (await fetch(address + '/local-status')).json()
  assert.equal(info.project, 'default')
  assert.deepEqual(info.monitors, ['second'])
  if (standard) {
    assert.equal(cli('status').studio, address)
    assert.equal(
      cli('--project', 'second', 'status').studio,
      'Read-only monitor available in Studio. Select this project in Workspace.',
    )
    assert.equal(
      cli('--project', 'unlisted', 'status').studio,
      'port occupied by another workspace',
    )
  }
  browser = await chromium.launch({ channel: 'chromium' })
  const page = await browser.newPage()
  assert.equal((await fetch(address + '/monitor/unlisted')).ok, false)
  assert.equal(
    (await fetch(address + '/monitor/second', { method: 'POST' })).ok,
    false,
  )
  // A mistyped name creates nothing. A project that was set up reads as empty.
  assert.throws(
    () => cli('--project', 'unlisted', 'explore', 'list'),
    (e) => /No project named unlisted/.test(String(e.stderr)),
  )
  run(binary, ['--project', 'unlisted', 'setup'])
  assert.deepEqual(cli('--project', 'unlisted', 'explore', 'list'), [])
  cli('monitor-project', 'unlisted', 'on')
  assert.equal((await fetch(address + '/monitor/unlisted')).ok, true)
  cli('monitor-project', 'unlisted', 'off')
  assert.equal((await fetch(address + '/monitor/unlisted')).ok, false)
  assert.throws(() => cli('monitor-project', '../sibling', 'on'))
  await page.goto(address + '/#campaigns')
  const selector = page.getByRole('combobox', {
    name: 'Workspace',
    exact: true,
  })
  await page
    .getByRole('button', { name: 'Watch second' })
    .waitFor({ timeout: 5000 })
  cli('--project', 'second', 'explore', trial.id, 'close')
  await selector.selectOption('second')
  await page.getByRole('link', { name: 'Proofs', exact: true }).click()
  await page
    .getByText('Checking the trail.', { exact: true })
    .waitFor({ timeout: 5000 })
  assert.equal(
    await page.getByText('Proof incomplete', { exact: true }).count(),
    1,
  )
  assert.equal(
    await page.getByRole('button', { name: 'Run sample' }).count(),
    0,
  )
  await selector.selectOption('')
  // Project history must include every proof, even beyond the old 20-row window.
  const { DatabaseSync } = await import('node:sqlite')
  const historyDb = new DatabaseSync(join(workspace, '..', 'second', 'proof.sqlite'))
  for (let n = 1; n <= 21; n++) {
    historyDb.prepare("INSERT INTO proof_assignments VALUES (?, 'Older proof', 'review', 'finished', '', ?)").run('old-' + n, n)
    historyDb.prepare("INSERT INTO investigations(id,scope,demo,state,started,expires,heartbeat) SELECT ?,scope,demo,'closed',?,?,? FROM investigations WHERE id=?").run('batch-' + n,n,n,n,trial.id)
  }
  historyDb.close()
  const complete = await (await fetch(address + '/monitor/second')).json()
  assert.equal(complete.assignments.length, 21)
  assert.equal(complete.investigations.length, 22)
  await page.goto(address + '/#agents')
  await page
    .getByText('proofparlour --project default mcp', { exact: true })
    .waitFor({ timeout: 8000 })
  // The command shown for a new project is enough to open it.
  await page.goto(address + '/#settings')
  const directory = page.locator('.directory')
  await directory
    .getByRole('button', { name: 'New project', exact: true })
    .click()
  await directory.getByLabel('Project name').fill('Book club')
  await directory.getByRole('button', { name: 'Save changes' }).click()
  const command = await directory.locator('.snippet code').innerText()
  const steps = command.split(' && ').map((step) => step.split(' '))
  assert.equal(steps.length, 2)
  for (const [name, ...args] of steps) {
    assert.equal(name, 'proofparlour')
    run(binary, args)
  }
  await directory.getByText('Storage not connected').waitFor({
    state: 'detached',
    timeout: 15000,
  })
  await directory
    .getByRole('button', { name: 'Open proofs', exact: true })
    .waitFor()
  cli('monitor-project', steps[0][2], 'off')
  await page.locator('header .percyHome').press('Enter')
  await page.getByRole('heading', {name:'Dashboard', level:1}).waitFor()
  await page.locator('#workspaceNav a[href="#campaigns"]').click()
  const job = spawn(binary, ['run'], { cwd: workspace, env })
  let output = ''
  job.stdout.on('data', (buf) => (output += buf))
  const done = once(job, 'exit')
  await page
    .locator('#monitor[data-phase=busy]')
    .filter({ hasText: 'Sample site' })
    .waitFor({ timeout: 10000 })
  assert.equal((await done)[0], 0)
  const { id } = JSON.parse(output)
  await page.locator('#monitor[data-phase=saved]').waitFor()
  await page.getByRole('button', { name: /^(Review|View) findings$/ }).click()
  await page.getByText('Review findings', { exact: true }).waitFor()
  assert.equal(await page.locator('#history').inputValue(), id)
  assert.ok(
    cli('events').some(
      (e) =>
        e.id === id && e.phase === 'checking' && e.detail.viewport === 'phone',
    ),
  )
  const mcp = (name, args = {}) => {
    const req = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'campaign_' + name, arguments: args },
    }
    const reply = JSON.parse(
      execFileSync(binary, ['mcp'], {
        cwd: temp,
        env,
        encoding: 'utf8',
        input: JSON.stringify(req) + '\n',
        timeout: 10000,
      }),
    )
    assert.ok(!reply.result.isError)
    return JSON.parse(reply.result.content[0].text)
  }
  const job1 = mcp('claim', { id })
  assert.equal(cli('claim_item', id, String(job1.item)), null)
  assert.throws(() =>
    execFileSync(binary, ['release', job1.lease], {
      cwd: temp,
      env,
      stdio: 'pipe',
    }),
  )
  mcp('finish', {
    lease: job1.lease,
    outcome: 'confirmed',
    note: 'Synthetic MCP test',
  })
  assert.equal(cli('brief', id).decisions.agents, 1)
  await page.reload()
  await page.getByRole('button', {name: 'Retests and comments'}).click()
  await page.locator('#report details[id^=finding-] summary').first().click()
  await page.locator('#report details[open]').getByText('Add comment or update').first().waitFor()
  await page.reload()
  await page
    .locator('.findingSummary')
    .filter({ hasText: 'Waiting' })
    .first()
    .click()
  await page
    .getByRole('button', { name: 'Review finding', exact: true })
    .first()
    .click()
  await page.getByLabel('Review note').fill('Synthetic Studio test')
  await page.reload()
  await page.getByLabel('Review note').waitFor({ timeout: 5000 })
  assert.equal(
    await page.getByLabel('Review note').inputValue(),
    'Synthetic Studio test',
  )
  assert.throws(() => cli('run'))
  await page.locator('#workspaceNav a[href="#campaigns"]').click()
  assert.equal(
    await page.getByRole('button', { name: 'Run sample' }).isDisabled(),
    true,
  )
  await page.getByText('Return to your open review').click()
  assert.equal(
    await page.getByLabel('Review note').inputValue(),
    'Synthetic Studio test',
  )
  await page.getByRole('button', { name: 'Confirm', exact: true }).click()
  await page
    .getByText('Decision saved locally. No ticket was filed.', { exact: true })
    .waitFor({ timeout: 5000 })
  assert.equal(cli('brief', id).decisions.staff, 1)
  assert.deepEqual(await page.locator('#workspaceNav a').allTextContents(), [
    'Dashboard',
    'Proofs',
    'Review',
    'Follow-up',
  ])
  assert.equal(await page.locator('a[href="/security"]').count(), 0)
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 850 })
    for (const name of [
      'Dashboard',
      'Proofs',
      'Review',
      'Follow-up',
      'Passages',
      'Tools',
      'Settings',
      'Agent setup',
      'Help',
    ]) {
      if (
        ['Settings', 'Passages', 'Tools', 'Agent setup', 'Help'].includes(name)
      ) {
        if (name === 'Agent setup') {
          assert.equal(await page.locator('#workspaceNav').count(), 0)
          await page.getByRole('link', { name: 'Back to Studio' }).click()
          await page.getByRole('heading', { name: 'Tools', level: 1 }).waitFor()
          await page.locator('#workspaceNav').waitFor()
        }
        const project =
          ['Passages', 'Agent setup'].includes(name) &&
          (await page.locator('.projectMenu').count())
        await page
          .locator(project ? '.projectMenu summary' : '.globalMenu summary')
          .click()
      }
      if (name === 'Settings')
        await page.locator('.moreNav a[href="#settings"]').click()
      else await page.getByRole('link', { name, exact: true }).first().click()
      await page.getByRole('heading', { name, level: 1 }).waitFor()
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name + ' overflows',
      )
      if (process.env.PARLOUR_SCREENSHOTS && name === 'Proofs')
        await page.screenshot({
          path: join(
            process.env.PARLOUR_SCREENSHOTS,
            'native-' + width + '.png',
          ),
        })
    }
  }
  await page.goto(address + '/#campaigns')
  await page.getByText('Compare public pages', { exact: true }).click()
  await page.getByLabel('Comparison manifest').fill('name: [')
  await page.getByRole('button', { name: 'Preview pages' }).click()
  await page.getByText(/YAML syntax on line/).waitFor({ timeout: 5000 })
  await page
    .getByLabel('Comparison manifest')
    .fill(
      'name: catalogue\nold: {origin: https://old.example.org, build: edition-1}\nnew: {origin: https://new.example.org, build: edition-2}\nroutes:\n  - {old: /book, new: /books/first, template: book}\n',
    )
  await page.getByRole('button', { name: 'Preview pages' }).click()
  await page
    .getByText('https://new.example.org/books/first', { exact: true })
    .waitFor({ timeout: 5000 })
  await page.goto(address + '/#tools')
  await page.getByLabel('Original', { exact: true }).fill('One\nTwo\nThree')
  await page.getByLabel('Replacement', { exact: true }).fill('One\nThree')
  await page.getByRole('button', { name: 'Compare text' }).click()
  await page.getByText('missing segment · line 2').waitFor({ timeout: 5000 })
  await page.getByText(/Original\s*Two/).waitFor({ timeout: 5000 })
  await page
    .getByRole('textbox', { name: /Replacement/ })
    .fill('One\nTwo\nThree')
  await page.getByRole('button', { name: 'Compare text' }).click()
  await page.getByText(/The passages match/).waitFor({ timeout: 5000 })
  await page.locator('#quickCheck summary').click()
  const passageText = 'Test the the repeated word.'
  await page.locator('#quickText').fill(passageText)
  await page.locator('#checkText').click()
  await page.locator('#makeDraft').click()
  await page.locator('#captureQuote').waitFor()
  assert.equal(await page.locator('#captureQuote').inputValue(), passageText)
  await page.goto(address + '/#settings/defaults')
  await page.getByLabel('Phone width in pixels').fill('400')
  await page.goto(address + '/#tools')
  await page.goto(address + '/#settings/defaults')
  assert.equal(
    await page.getByLabel('Phone width in pixels').inputValue(),
    '400',
  )
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByText('Settings saved.').waitFor({ timeout: 5000 })
  assert.match(run(binary, ['config', 'export']), /phoneWidth: 400/)
  assert.equal(
    (
      await fetch(address + '/runs', {
        method: 'POST',
        headers: { 'X-Proof-Action': 'synthetic' },
      })
    ).status,
    403,
  )
  const capture = await page.evaluate(async () => {
    async function call(data) {
      const res = await fetch('/passages', {
        method: 'POST',
        headers: {
          'X-Proof-Action': 'passages',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw Error(String(res.status))
      return res.json()
    }
    const value = {
      id: crypto.randomUUID(),
      page: 'https://example.org/page?secret#test',
      quote: 'has has a duplicate',
    }
    const first = await call({ action: 'import', value })
    const second = await call({ action: 'import', value })
    const { lease } = await call({ action: 'claim', id: value.id })
    await call({ action: 'finish', lease, note: 'Checked' })
    return [
      first.added,
      second.added,
      ...(await (await fetch('/reviews')).json()),
    ]
  })
  assert.deepEqual(capture.slice(0, 2), [1, 0])
  assert.equal(capture[2].state, 'Reviewed')
  assert.equal(capture[2].page, 'https://example.org/page')
  assert.equal(capture[2].candidates.length, 1)
  await page.goto(address + '/classic#results')
  await page
    .locator('#history option')
    .first()
    .waitFor({ state: 'attached', timeout: 8000 })
  assert.equal(await page.locator('#history').inputValue(), id)
  const cancelled = spawn(binary, ['run'], { cwd: workspace, env })
  const ended = once(cancelled, 'exit')
  const starting = Date.now() + 6000
  while (Date.now() < starting && !cli('status').pending)
    await new Promise((resolve) => setTimeout(resolve, 30))
  const active = cli('status').pending
  assert.ok(active)
  cli('cancel', active.id)
  assert.notEqual((await ended)[0], 0)
  assert.equal(cli('events').at(-1).phase, 'cancelled')
  assert.equal(cli('history').length, 1)
  assert.equal(cli('history')[0].run_id, id)
  assert.deepEqual(cli('--project', 'unlisted', 'history'), [])
  assert.ok(!existsSync(join(temp, 'proof.sqlite')))
  cli('schedule', String(Math.floor(Date.now() / 1000) + 2))
  const deadline = Date.now() + 20000
  while (Date.now() < deadline && cli('history').length < 2)
    await new Promise((resolve) => setTimeout(resolve, 250))
  assert.equal(
    cli('history').length,
    2,
    JSON.stringify(cli('events').slice(-2)),
  )
  assert.equal(cli('schedule'), null)
  // Each MCP call launches a fresh client process, simulating a resumed chat.
  const tool = (name, args = {}) => {
    const request = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'campaign_' + name, arguments: args },
    }
    const result = JSON.parse(
      execFileSync(binary, ['mcp'], {
        cwd: temp,
        env,
        input: JSON.stringify(request) + '\n',
        encoding: 'utf8',
      }),
    ).result
    if (result.isError) throw Error('Tool rejected')
    return JSON.parse(result.content[0].text)
  }
  assert.deepEqual(tool('monitor').reviews, [])
  assert.throws(() => tool('propose', { manifest: 'invalid' }))
  const manifest =
    'name: test\nold: {origin: https://old.example.org, build: v1}\nnew: {origin: https://new.example.org, build: v2}\nroutes: [{old: /a, new: /b, template: book}]\n# not persisted'
  const draft = tool('propose', { manifest }).proposal
  assert.equal(tool('propose', { manifest }).proposal.id, draft.id)
  assert.ok(!draft.manifest.includes('not persisted'))
  assert.throws(() => tool('propose', { manifest: 'sample' }))
  assert.throws(() => tool('approve', { id: draft.id }))
  assert.equal(cli('history').length, 2)
  await page.goto(address + '/#campaigns')
  await page
    .getByText('v1 · https://old.example.org/a')
    .waitFor({ timeout: 10000 })
  await page.getByRole('button', { name: 'Discard proposal' }).click()
  await page
    .getByText('v1 · https://old.example.org/a')
    .waitFor({ state: 'hidden' })
  const sample = tool('propose', { manifest: 'sample' }).proposal
  const box = page.getByRole('checkbox', { name: /Include AI review/ })
  await box.waitFor({ timeout: 10000 })
  assert.equal(await box.isChecked(), false)
  await box.check()
  await page.getByRole('button', { name: 'Approve run and AI review' }).click()
  await page
    .getByText('Waiting for AI review', { exact: true })
    .waitFor({ timeout: 30000 })
  const monitor = tool('monitor')
  assert.equal(monitor.proposal, null)
  assert.equal(monitor.reviews[0].waiting, 1)
  assert.equal(cli('history').length, 3)
  const runId = monitor.reviews[0].run_id
  assert.equal(
    await page.evaluate(
      async (id) =>
        (
          await fetch('/proposal', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Proof-Action': 'proposal',
            },
            body: JSON.stringify({ action: 'approve', id, agentReview: true }),
          })
        ).status,
      sample.id,
    ),
    409,
  )
  const claim = tool('ai_claim', { id: runId })
  assert.equal(claim.evidence.before.paragraphs[1].text, 'Carry a printed map.')
  assert.equal(claim.evidence.after.paragraphs.length, 1)
  assert.equal(tool('ai_claim', { id: runId }), null)
  assert.equal(tool('ai_release', { lease: claim.lease }).released, true)
  const resumed = tool('ai_claim', { id: runId })
  assert.notEqual(resumed.lease, claim.lease)
  const decision = {
    outcome: 'candidate',
    note: 'Source paragraph 2 about a printed map is missing.',
  }
  assert.throws(() => tool('ai_finish', { lease: claim.lease, ...decision }))
  assert.throws(() =>
    tool('ai_finish', {
      lease: resumed.lease,
      ...decision,
      outcome: 'approved',
    }),
  )
  assert.equal(
    tool('ai_finish', { lease: resumed.lease, ...decision }).outcome,
    'candidate',
  )
  assert.throws(() => tool('ai_finish', { lease: resumed.lease, ...decision }))
  assert.equal(tool('monitor').reviews[0].waiting, 0)
  assert.equal(cli('read', runId).report.coverage.reviewed, 0)
  await page.getByRole('button', { name: /^(Review|View) findings$/ }).click()
  await page.getByText(decision.note).waitFor({ timeout: 10000 })
  const practice = cli('explore', 'preview', 'sample')
  const visit = cli('explore', 'start', 'sample', practice.approval).id
  try {
    cli('explore', visit, 'open', '/')
    const shot = cli('explore', visit, 'shot')
    assert.ok(existsSync(shot.picture))
    cli(
      'explore',
      visit,
      'review',
      String(shot.seq),
      'visual',
      'candidate',
      'Check the illustration against its label.',
    )
    await page.goto(address + '/#campaigns')
    await page
      .getByText('Browser running', { exact: true })
      .waitFor({ timeout: 10000 })
    await page
      .getByText('Recent browser activity · 2')
      .waitFor({ timeout: 5000 })
    await page.getByText(/Open review areas · 2/).waitFor({ timeout: 5000 })
    const disclosure = shot.items.find((x) => x.label === 'Getting there')
    const opened = cli('explore', visit, 'click', String(disclosure.id))
    const remaining = cli('explore', visit, 'status').outstanding
    assert.ok(remaining.some((x) => x.firstSeq === opened.seq))
    await page
      .getByText(/Open review areas \D+ 3 page states/)
      .waitFor({ timeout: 10000 })
    await page.getByRole('link', { name: 'View investigation report' }).click()
    await page
      .getByText(/Check the illustration against its label/)
      .waitFor({ timeout: 10000 })
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    )
  } finally {
    cli('explore', visit, 'close')
  }
  const independent = JSON.parse(
    execFileSync(binary, ['explore', 'import'], {
      env,
      cwd: temp,
      encoding: 'utf8',
      input: JSON.stringify({
        tool: 'cli',
        target: 'practice',
        build: 'test-1',
        goal: 'Inspect a terminal report',
        limitations: 'Only one CLI command checked.',
        items: [
          {
            route: '/report',
            viewport: 'terminal',
            stage: 'journey',
            reference: 'terminal-log',
            finding: {
              title: 'No heading on report',
              steps: 'Open a report',
              observed: 'Only numbers',
              expected: 'Heading before numbers',
              kind: 'defect',
              severity: 'medium',
              confidence: 'high',
            },
          },
        ],
      }),
    }),
  )
  assert.equal(independent.added, true)
  await page.reload()
  await page
    .getByText('Imported evidence', { exact: true })
    .waitFor({ timeout: 5000 })
  await page
    .getByRole('heading', { name: 'No heading on report' })
    .waitFor({ timeout: 5000 })
  await page
    .getByText('Only one CLI command checked.')
    .waitFor({ timeout: 5000 })
  await browser.close()
  const closed = once(studio, 'exit')
  studio.kill()
  await closed
  install()
  assert.equal(cli('explore', visit, 'status').decisions.length, 1)
  assert.equal(cli('history')[2].run_id, id)
  assert.equal(tool('monitor').reviews[0].candidates, 1)
  if (standard) assert.equal(cli('status').studio, 'offline')
  console.log(
    'Local package passed installation, CLI monitoring, project isolation and upgrade checks.',
  )
} finally {
  await browser?.close()
  if (studio && studio.exitCode === null && studio.signalCode === null)
    studio.kill()
  rmSync(temp, { recursive: true, force: true })
}
