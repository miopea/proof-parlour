import { deliver } from './workers/staff.mjs'
import { signals } from './workers/activity.mjs'
import { appendFileSync } from 'node:fs'
import { captureCheck } from './workers/capture-check.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import {
  mkdtempSync,
  writeFileSync,
  rmSync,
  existsSync,
  readFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
const dir = mkdtempSync(join(tmpdir(), 'review-'))
const mock = join(dir, 'mock.mjs')
const log = join(dir, 'calls')
const env = {
  ...process.env,
  PROOF_DB: join(dir, 'test.sqlite'),
  PROOF_STAFF_ADAPTER: mock,
  PROOF_STAFF_STUDIO: JSON.stringify({
    target: 'fixture-desk',
    origin: 'https://example.org',
    prefix: '/sample',
    language: 'en',
  }),
}
const bin = 'target/release/proofparlour'
const run = (action, data) =>
  JSON.parse(
    execFileSync(bin, ['explore', action], {
      input: JSON.stringify(data),
      env,
      stdio: 'pipe',
      timeout: 15000,
    }),
  )
const cmd = (x) => run('reporting', x)
// WCAG 1.4.3 for visible text, in both themes. Disabled controls are exempt.
const readable = async (page, selector) => {
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    const result = await page.locator(selector).evaluateAll((roots) => {
      const rgb = (value) => value.match(/[\d.]+/g).map(Number)
      const luminance = (color) =>
        color
          .slice(0, 3)
          .map((v) => v / 255)
          .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const backdrop = (el) => {
        for (let e = el; e; e = e.parentElement) {
          const color = rgb(getComputedStyle(e).backgroundColor)
          if (color[3] === undefined || color[3] === 1) return color
          if (color[3] > 0) throw Error('Translucent background')
        }
        return [255, 255, 255]
      }
      const low = []
      let checked = 0
      for (const el of roots.flatMap((r) => [r, ...r.querySelectorAll('*')])) {
        const field = el.matches('input:not([type=checkbox]),textarea')
        const hint = field && !el.value
        const text = field
          ? el.value || el.placeholder
          : [...el.childNodes]
              .filter((n) => n.nodeType === Node.TEXT_NODE)
              .map((n) => n.data)
              .join('')
        if (!text.trim() || !el.checkVisibility() || el.matches(':disabled'))
          continue
        const style = getComputedStyle(el, hint ? '::placeholder' : null)
        const size = parseFloat(style.fontSize)
        const large = size >= 24 || (size >= 18.66 && style.fontWeight >= 700)
        const [a, b] = [rgb(style.color), backdrop(el)].map(luminance)
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        checked++
        if (ratio < (large ? 3 : 4.5))
          low.push(ratio.toFixed(2) + ' ' + text.trim().slice(0, 50))
      }
      return { checked, low }
    })
    assert.ok(result.checked > 0, 'No text checked in ' + selector)
    assert.deepEqual(result.low, [], colorScheme + ' ' + selector)
  }
  await page.emulateMedia({ colorScheme: null })
}
// Use the keyboard, then check where focus lands once the action has finished.
const press = async (control, landing) => {
  // A key press on a control that is still disabled does nothing.
  await control.click({ trial: true })
  await control.press('Enter')
  // Look the target up each time, since saving rebuilds the editor.
  const focused = () => landing.evaluate((el) => el === document.activeElement)
  for (let i = 0; i < 80 && !(await focused()); i++)
    await landing.page().waitForTimeout(50)
  if (await focused()) return
  const state = await landing.evaluate((el) => ({
    active: document.activeElement?.outerHTML.slice(0, 120),
    disabled: el.matches(':disabled'),
  }))
  assert.fail('Focus did not reach ' + landing + ' ' + JSON.stringify(state))
}
let child, browser
try {
  writeFileSync(
    mock,
    '#!/usr/bin/env node\n' +
      [
        "import {appendFileSync,readFileSync} from 'node:fs'",
        "const x=JSON.parse(readFileSync(0,'utf8'))",
        'appendFileSync(' + JSON.stringify(log) + ",x.operation+'\\n')",
        "if(x.operation==='lookup'&&!x.candidate&&x.key==='a'.repeat(64)){console.log(JSON.stringify({destination:x.destination,key:x.key,reference:'321',acknowledged:false}));process.exit(0)}",
        "if(x.operation==='inbox-set'){console.log(JSON.stringify(x.references.map(reference=>({reference,status:'live',question:null,canReportFailure:true,deployment:process.env.TEST_DEPLOYMENT||'abc4',gateway:process.env.TEST_GATEWAY||'gw1'}))));process.exit(0)}",
        "if(x.operation==='create'&&x.content.byline!=='Percy (Proof Parlour)')process.exit(1)",
        "if(x.operation==='create'&&x.content.report.title==='Held'){if(x.distinct?.length!==1||x.distinct[0].fingerprint!=='1'.repeat(64))process.exit(1);console.log(JSON.stringify({destination:x.destination,key:x.key,reference:'124',acknowledged:true}));process.exit(0)}",
        "if(x.candidate?.report.title==='Held'){console.log(JSON.stringify({destination:x.destination,key:x.key,reference:null,acknowledged:false,blocked:'duplicate',matches:[{reference:'123',fingerprint:'1'.repeat(64),exact:false}]}));process.exit(0)}",
        "if(x.operation==='create'&&x.content.report.title==='Limit'){console.log(JSON.stringify({destination:x.destination,key:x.key,reference:null,acknowledged:false,notSent:true,retryAfter:90}));process.exit(0)}",
        "const down={Refused:400,'No answer':null}[x.content?.report?.title]",
        "if(x.operation==='create'&&down!==undefined){console.log(JSON.stringify({destination:x.destination,key:x.key,reference:null,acknowledged:false,failed:true,retrySafe:true,http:[{call:'reports',status:down}],...(down?{notSent:true}:{})}));process.exit(0)}",
        "if(x.operation==='lookup'&&x.key==='d'.repeat(64)){console.log(JSON.stringify({destination:x.destination,key:x.key,reference:null,acknowledged:false,...(process.env.TEST_RETRY_SAFE?{retrySafe:true}:{})}));process.exit(0)}",
        "if(x.operation==='create'&&x.content.report.title==='Uncertain')process.exit(1)",
        "console.log(JSON.stringify(x.operation==='inbox'?{reference:x.reference,status:'needs_info',question:'Which button?',canReportFailure:true,deployment:'preview'}:{destination:x.destination,key:x.key,reference:x.operation==='lookup'?x.reference:'123',acknowledged:x.operation!=='lookup'}))",
      ].join('\n'),
    { mode: 0o700 },
  )
  // Receipt checks never invoke create, even when no receipt is available.
  const receiptDb = {
    exec() {},
    prepare() {
      return {
        get() {},
        run() {
          return { changes: 1 }
        },
      }
    },
  }
  const priorAdapter = process.env.PROOF_STAFF_ADAPTER
  process.env.PROOF_STAFF_ADAPTER = mock
  try {
    for (const found of [false, true]) {
      const packet = {
        key: (found ? 'a' : 'b').repeat(64),
        existing: null,
        report: { title: 'Held' },
      }
      const { approval } = deliver(receiptDb, packet, ['create'], '')
      const outcome = deliver(receiptDb, packet, ['create', approval], '', {
        receiptOnly: true,
      })
      assert.equal(outcome.confirmed, found)
      assert.equal(outcome.reference, found ? '321' : undefined)
    }
    assert.equal(readFileSync(log, 'utf8'), 'lookup\nlookup\n')
    const limited = {
      key: 'c'.repeat(64),
      existing: null,
      byline: 'Percy (Proof Parlour)',
      report: { title: 'Limit' },
    }
    const preview = deliver(receiptDb, limited, ['create'], '')
    const queries = []
    const fakeDb = {
      prepare(sql) {
        queries.push(sql)
        return {
          run() {
            return { changes: 1 }
          },
        }
      },
    }
    const paused = deliver(fakeDb, limited, ['create', preview.approval], '')
    assert.equal(paused.sent, false)
    assert.ok(paused.retryAt > Date.now() / 1000 + 85)
    assert.ok(queries.some((q) => q.includes('DELETE FROM staff_events')))
    // Real tables: statuses are kept, and only a proven non-delivery frees a report.
    const store = new DatabaseSync(':memory:')
    store.exec(
      'CREATE TABLE visitor_findings(key TEXT,reference TEXT);CREATE TABLE staff_events(event TEXT PRIMARY KEY,key TEXT NOT NULL,operation TEXT NOT NULL,state TEXT NOT NULL,reference TEXT,at INTEGER NOT NULL)',
    )
    const attempt = (title, options) => {
      const packet = { ...limited, key: 'd'.repeat(64), report: { title } }
      const { approval } = deliver(store, packet, ['create'], '')
      return deliver(store, packet, ['create', approval], '', options)
    }
    const states = () =>
      store
        .prepare('SELECT state FROM staff_events')
        .all()
        .map((e) => e.state)
    assert.throws(() => attempt('Refused'), /Nothing was filed/)
    assert.deepEqual(states(), [])
    assert.throws(() => attempt('No answer'), /uncertain/)
    assert.deepEqual(states(), ['unconfirmed'])
    assert.throws(() => attempt('No answer'), /Prior attempt/)
    const receipt = () => attempt('No answer', { receiptOnly: true }).released
    assert.equal(receipt(), undefined)
    assert.deepEqual(states(), ['unconfirmed'])
    process.env.TEST_RETRY_SAFE = '1'
    assert.equal(receipt(), true)
    delete process.env.TEST_RETRY_SAFE
    assert.deepEqual(states(), [])
    assert.deepEqual(
      store
        .prepare('SELECT call,status FROM staff_calls')
        .all()
        .map((c) => [c.call, c.status]),
      [
        ['reports', 400],
        ['reports', null],
      ],
    )
    store.close()
    rmSync(log)
  } finally {
    if (priorAdapter === undefined) delete process.env.PROOF_STAFF_ADAPTER
    else process.env.PROOF_STAFF_ADAPTER = priorAdapter
  }
  const readiness = () => cmd({ action: 'fresh-ready' })
  assert.deepEqual(readiness(), { ready: true })
  const scope = {
    references: ['Training glossary v2'],
    depth: 'deep',
    brief: 'Check the help journey and repository',
    build: 'abc',
    areas: {
      functional: ['Open help'],
      editorial: ['Help page'],
      design: ['Phone help'],
      consistency: 'One component only',
      performance: ['First load'],
      accessibility: 'Separate audit',
      privacy: 'Synthetic fixture',
      security: 'Fixture only',
      integrity: 'Static pages',
      seo: 'Private app',
      code: ['Help handler'],
    },
    repository: {
      approved: true,
      revision: 'abc',
      scope: 'Read only help handler',
    },
  }
  assert.equal(
    Object.keys(cmd({ action: 'scope-template', depth: 'deep' }).areas).length,
    11,
  )
  const template = (proofMode, depth = 'deep') =>
    cmd({ action: 'scope-template', depth, proofMode })
  const opportunity = template('opportunity')
  assert.deepEqual(opportunity.suggestedReferences, ['WCAG 2.2 AA'])
  assert.ok(opportunity.coverageAdvice.length)
  assert.deepEqual(opportunity.areas, template('fresh').areas)
  assert.equal(template('fresh').coverageAdvice, undefined)
  assert.equal(template('regression').coverageAdvice, undefined)
  assert.equal(template('opportunity', 'quick').suggestedReferences, undefined)
  assert.deepEqual(template('opportunity', 'standard').suggestedReferences, [
    'WCAG 2.2 AA',
  ])
  assert.throws(() => template('unknown'))
  const preview = (scope) => cmd({ action: 'scope-preview', scope })
  const custom = { ...scope, references: ['WCAG 2.1 AA'] }
  assert.deepEqual(preview(custom).scope.references, custom.references)
  assert.equal(preview(scope).planned, 5)
  assert.throws(() => preview({ ...scope, repository: undefined }))
  assert.throws(() =>
    preview({ ...scope, areas: { functional: ['One page'] } }),
  )
  assert.throws(() => preview({ ...scope, brief: 'secret@example.org' }))
  assert.equal(
    preview({
      brief: 'Quick help',
      build: 'abc',
      depth: 'quick',
      areas: { functional: ['Open help'] },
    }).planned,
    1,
  )
  const freshPlan = {
    action: 'open',
    proofMode: 'fresh',
    title: 'Independent site check',
  }
  assert.throws(() => cmd({ ...freshPlan, proofMode: 'unknown' }))
  const { assignment, proofMode } = cmd({
    ...freshPlan,
    scope,
  })
  const method = (area) => cmd({ action: 'method', assignment, area })
  assert.equal(method('design').digest, preview(scope).methods.design.digest)
  assert.throws(() => method('consistency'))
  assert.throws(() => method('code'))
  assert.equal(proofMode, 'fresh')
  assert.deepEqual(readiness(), { ready: false })
  assert.throws(() => cmd(freshPlan))
  const draft = {
    kind: 'defect',
    title: 'Missing link',
    observed: 'Link missing',
    expected: 'Help is linked',
    steps: 'Open home',
    severity: 'medium',
    confidence: 'high',
  }
  const packet = {
    target: 'example',
    build: 'abc',
    goal: 'Open home',
    limitations: 'Single visit',
    tool: 'playwright',
    items: [
      {
        stage: 'visual',
        reference: 'shot',
        route: '/home',
        viewport: 'desktop',
        finding: draft,
      },
    ],
  }
  assert.throws(
    () => run('import', { ...packet, assignment, build: 'abc2' }),
    (e) =>
      /Import build differs from the approved scope/.test(String(e.stderr)),
  )
  const { id } = run('import', packet)
  const second = run('import', { ...packet, build: 'abc2' }).id
  cmd({
    action: 'progress',
    assignment,
    note: 'Reviewing both',
    members: [id, second],
  })
  const list = () => cmd({ action: 'list', id }).items[0]
  const { key } = list()
  const assess = (items, build = 'abc') =>
    cmd({ action: 'assess', assignment, build, items })
  const item = {
    area: 'functional',
    unit: 'Open help',
    status: 'concern',
    note: 'Link missing in the main menu',
    evidence: 'desktop-01',
    findings: [{ id, key }],
  }
  const code = {
    area: 'code',
    unit: 'Help handler',
    status: 'reviewed',
    note: 'No issue in the selected handler',
    evidence: 'abc fixture L20',
  }
  assert.throws(() =>
    assess([
      {
        area: 'performance',
        unit: 'First load',
        note: 'No actual timing',
        status: 'reviewed',
        evidence: 'load-01',
      },
    ]),
  )
  assert.throws(() => assess([code]))
  assert.throws(() => assess([item], 'abc2'))
  assert.throws(() => assess([item, { ...item, unit: 'Not approved' }]))
  assert.throws(() => assess([{ ...item, findings: [{ id: second, key }] }]))
  assert.equal(cmd({ action: 'quality', assignment }).reviews.length, 0)
  assert.equal(cmd({ action: 'reconcile', assignment }).gaps.length, 8)
  assert.equal(
    assess([
      item,
      {
        area: 'editorial',
        unit: 'Help page',
        note: 'Copy follows the fixture glossary',
        status: 'reviewed',
        evidence: 'read-01',
      },
      {
        area: 'design',
        unit: 'Phone help',
        note: 'The title and illustration remain aligned',
        status: 'reviewed',
        evidence: 'phone-01',
      },
      {
        area: 'performance',
        unit: 'First load',
        note: 'Document loaded once in Chromium',
        status: 'reviewed',
        evidence: 'load-01',
        metrics: { loadMs: 118, inpMs: null },
      },
    ]).reviewed,
    4,
  )
  assert.equal(method('code').name, 'proof-code-review')
  assert.equal(assess([code]).reviewed, 5)
  assert.throws(() => assess([item]))
  cmd({ action: 'progress', assignment, note: 'Reviewing both' })
  const page = { origin: 'https://example.org', route: '/home', language: 'en' }
  const first = {
    id,
    key,
    action: 'save',
    draft,
    page,
    version: 0,
    decision: 'approved',
  }
  cmd(first)
  assert.throws(() => cmd(first))
  const grant = {
    id,
    key,
    action: 'grant',
    version: 1,
    token: list().plan.token,
  }
  assert.ok(grant.token)
  assert.throws(() => cmd({ ...grant, action: 'send' }))
  cmd(grant)
  cmd({ ...first, version: 2, decision: 'deferred' })
  assert.throws(() => cmd({ ...grant, version: 3, action: 'send' }))
  assert.equal(existsSync(log), false)
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  child = spawn(bin, ['studio', '--port', String(port)], {
    env,
    stdio: 'inherit',
  })
  const base = 'http://127.0.0.1:' + port
  browser = await chromium.launch({ channel: 'chromium' })
  const p = await browser.newPage()
  p.setDefaultTimeout(8000)
  p.on('pageerror', (e) => console.error(e.message))
  const { watchVitals, measurePage, compareCopy } =
    await import('./workers/signals.mjs')
  const fixture = await browser.newPage()
  await watchVitals(fixture)
  await fixture.goto(
    'data:text/html,<title>Private fixture</title><h1>Sample</h1><h3>Detail</h3><input><button>Next</button>',
  )
  await fixture.getByRole('button').click()
  const measures = await measurePage(fixture)
  assert.equal(measures.headingSkips, 1)
  assert.equal(measures.unlabelledFields, 1)
  assert.equal(measures.missingTitle, 0)
  assert.equal(await fixture.evaluate(() => !!window.__parlourVitals), true)
  assert.ok(!JSON.stringify(measures).includes('Private fixture'))
  await fixture.close()
  const copy = compareCopy(['The the Help Desk', 'help desk'], {
    terms: ['Help Desk'],
    avoid: ['the the'],
  })
  assert.equal(copy.signals[0].repeated, 1)
  assert.equal(copy.caseDifferences.length, 1)
  assert.deepEqual(copy.signals[0].rules, [0])
  let reconnects = 0
  await p.route('**/events', (r) =>
    ++reconnects === 1 ? r.fulfill({ status: 204 }) : r.continue(),
  )
  await p.goto(base)
  await p
    .getByText('Live updates connected', { exact: false })
    .waitFor({ timeout: 12000 })
  assert.ok(reconnects >= 2)
  await p.getByRole('heading', { name: 'Dashboard' }).waitFor()
  await p.getByRole('link', { name: 'Proofs', exact: true }).click()
  await p.getByText('Reviewing both').first().waitFor()
  await p.locator('.proofSession').first().waitFor({ state: 'attached' })
  assert.equal(await p.locator('.proofSession').count(), 2)
  assert.equal(await p.locator('.proofSession[open]').count(), 0)
  assert.equal(
    await p.getByRole('combobox', { name: 'Investigation' }).count(),
    0,
  )
  await p.locator('.proofSession>summary').first().click()
  await p.locator('.proofSession[open] .panel').waitFor()
  await p.locator('.proofSession>summary').first().click()
  const session = join(dir, 'synthetic.jsonl')
  const signal = (seconds) =>
    JSON.stringify({
      timestamp: new Date(Date.now() + seconds * 1000).toISOString(),
      type: 'assistant',
      message: {
        content: [
          {
            type: 'tool_use',
            name: 'Read',
            input: { file_path: 'secret-test-path.png' },
          },
        ],
      },
    })
  assert.deepEqual(signals('invalid'), [])
  writeFileSync(session, signal(-600) + '\n')
  const observer = spawn(bin, ['watch-activity', assignment, session], { env })
  const exited = once(observer, 'exit')
  try {
    await p
      .locator('.liveActivity')
      .getByText(/elapsed/)
      .waitFor()
    const current = signal(0)
    appendFileSync(session, current.slice(0, 22))
    await p.waitForTimeout(400)
    assert.equal(
      await p.getByText('Inspecting an image', { exact: false }).count(),
      0,
    )
    appendFileSync(session, current.slice(22) + '\n' + current + '\n')
    await p
      .locator('.liveActivity')
      .getByText('Inspecting an image', { exact: false })
      .first()
      .waitFor({ timeout: 15000 })
    const snap = (await (await fetch(base + '/runs')).json()).assignments.find(
      (a) => a.id === assignment,
    )
    assert.equal(snap.note, 'Reviewing both')
    assert.equal(snap.recent.filter((e) => e.kind === 'tool').length, 1)
    assert.ok(snap.recent.some((e) => e.kind === 'batch'))
    assert.ok(!JSON.stringify(snap).includes('secret-test-path'))
    assert.ok(snap.started > 0)
  } finally {
    observer.kill()
    await exited
  }
  await p.getByText('Fresh proof', { exact: true }).first().waitFor()
  await p.getByRole('link', { name: 'Review', exact: true }).first().click()
  await p.getByText('2 findings across 2 batches').waitFor()
  const panel = p.locator('.assignmentResults .discipline')
  await panel.getByText('5 of 5 reviewed').waitFor()
  await panel.getByText('Performance & reliability', { exact: true }).click()
  await panel.getByText('Unavailable', { exact: true }).waitFor()
  await panel.getByText(/Training glossary v2/).waitFor()
  await panel.getByText(/Planned method · proof-performance/).waitFor()
  await p.setViewportSize({ width: 360, height: 840 })
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  await p.setViewportSize({ width: 1280, height: 800 })
  assert.equal(
    await p
      .locator('.assignmentResults details:not(.discipline details)')
      .count(),
    2,
  )
  const q = p.locator('.reportQueue')
  await q.getByText('Missing link', { exact: true }).first().waitFor()
  await q.locator('textarea').first().fill('Corrected link')
  // Unsaved edits survive a reload and another view, and can be discarded.
  await q.getByLabel('Private review note').fill('Ask the editor')
  await p.reload()
  await p.getByRole('link', { name: 'Proofs', exact: true }).first().click()
  await p.goBack()
  await q.getByText(/Unsaved changes are kept/).waitFor()
  assert.equal(
    await q.getByLabel('Private review note').inputValue(),
    'Ask the editor',
  )
  await press(
    q.getByRole('button', { name: 'Discard changes' }),
    q.locator('[data-focus=item]'),
  )
  assert.equal(await q.locator('textarea').first().inputValue(), 'Missing link')
  await p.reload()
  await q.getByText('Missing link', { exact: true }).first().waitFor()
  assert.equal(await q.getByText(/Unsaved changes/).count(), 0)
  await q.locator('textarea').first().fill('Corrected link')
  await q.getByText('Issue Reporting location', { exact: false }).click()
  for (const [k, v] of Object.entries(page))
    await q.getByLabel(k[0].toUpperCase() + k.slice(1), { exact: true }).fill(v)
  const focusItem = q.locator('[data-focus=item]')
  const reload = q.getByRole('button', { name: 'Refresh reviews' })
  await Promise.all([
    p.waitForResponse((r) => r.url().endsWith('/reporting')),
    reload.press('Enter'),
  ])
  await reload.click({ trial: true })
  await press(reload, reload)
  for (const name of ['Defer', 'Save draft', 'Approve draft']) {
    await press(q.getByRole('button', { name, exact: true }), focusItem)
    await q.getByText('Review updated.').waitFor()
    // The same name as the Issue Reporting review on this page.
    const state = { Defer: 'Held', 'Approve draft': 'Ready' }[name] || 'Draft'
    await q
      .locator('option', { hasText: '· ' + state + ' ·' })
      .waitFor({ state: 'attached' })
    assert.equal(await q.getByText(/Unsaved changes/).count(), 0)
  }
  await q.getByText(/Locked/).waitFor()
  await q
    .locator('pre')
    .filter({ hasText: 'Percy (Proof Parlour)' })
    .first()
    .waitFor()
  const auth = JSON.parse(await q.locator('pre').last().textContent())
  const blocked = await p.evaluate(
    async (data) =>
      (
        await fetch('/reporting', {
          method: 'POST',
          body: JSON.stringify(data),
          headers: {
            'content-type': 'application/json',
            'x-proof-action': 'reporting',
          },
        })
      ).status,
    auth,
  )
  assert.ok(blocked >= 400)
  assert.equal(existsSync(log), false)
  cmd(auth)
  await q.getByRole('button', { name: 'Refresh reviews' }).click()
  await q.getByText(/^Send to Issue Reporting/).click()
  await q.getByText('Confirm send to Issue Reporting').click()
  await q.getByText('Check Issue Reporting status').waitFor()
  await q.getByText('1 of 1 filed in Issue Reporting').waitFor()
  assert.equal(list().reference, '123')
  assert.equal(list().original.title, draft.title)
  assert.throws(() =>
    cmd({ ...auth, action: 'send', version: auth.version + 1 }),
  )
  const act = (action, extra = {}) =>
    cmd({ action, id, key, version: list().version, ...extra })
  act('sync')
  assert.equal(list().remote.deployment, 'preview')
  for (const operation of ['answer', 'retest', 'passed']) {
    act('follow', {
      operation,
      build: 'abc3',
      note:
        operation === 'retest' ? 'Still wrong: missing help' : 'Help button',
    })
    if (operation === 'passed') break
    const token = list().plan.token
    act('grant', { token })
    act('send', { token })
  }
  assert.equal(list().retest.build, 'abc3')
  assert.equal(
    readFileSync(log, 'utf8'),
    'lookup\ncreate\ninbox\nlookup\nanswer\nlookup\nretest\n',
  )
  assert.ok(cmd({ action: 'history', id, key }).length > 5)
  const audit = cmd({ action: 'reconcile', assignment })
  assert.equal(audit.gaps.length, 3)
  for (const phase of ['finished', 'limited'])
    assert.throws(() =>
      cmd({ action: 'progress', assignment, phase, note: 'Ignore gaps' }),
    )
  cmd({
    action: 'progress',
    assignment,
    acknowledge: audit.acknowledge,
    note: 'Finished with gaps',
    phase: 'limited',
  })
  assert.throws(() => assess([code]))
  assert.throws(() => cmd({ action: 'progress', assignment, note: 'Late' }))
  const failed = run('import', {
    ...packet,
    items: [{ ...packet.items[0], finding: { ...draft, title: 'Uncertain' } }],
  }).id
  const bad = () => cmd({ action: 'list', id: failed }).items[0]
  cmd({ ...first, id: failed, key: bad().key, draft: bad().draft })
  for (let i = 0; i < 2; i++) {
    const a = { id: failed, key: bad().key, token: bad().plan.token }
    cmd({ ...a, action: 'grant', version: bad().version })
    assert.throws(() => cmd({ ...a, action: 'send', version: bad().version }))
  }
  assert.equal(readFileSync(log, 'utf8').split('create').length, 3)
  assert.equal(bad().events[0].state, 'unconfirmed')
  const locked = run('import', {
    ...packet,
    build: 'local',
    target: 'private',
  }).id
  const retryPlan = {
    proofMode: 'opportunity',
    action: 'open',
    title: 'Repeat site',
    personas: ['member'],
    destination: 'swarm',
  }
  const retry = cmd(retryPlan)
  assert.equal(retry.proofMode, 'opportunity')
  assert.throws(() => cmd(freshPlan))
  const repeatPacket = { ...packet, assignment: retry.assignment }
  const againId = run('import', repeatPacket).id
  assert.notEqual(againId, id)
  assert.equal(run('import', repeatPacket).id, againId)
  const retryAudit = cmd({ action: 'reconcile', assignment: retry.assignment })
  assert.ok(retryAudit.gaps.some((g) => g.persona === 'member'))
  const retryClose = {
    action: 'progress',
    assignment: retry.assignment,
    phase: 'limited',
    note: 'Member sign-in blocked',
  }
  assert.throws(() => cmd({ ...retryClose, phase: 'finished' }))
  assert.throws(() => cmd({ ...retryClose, acknowledge: audit.acknowledge }))
  cmd({ ...retryClose, acknowledge: retryAudit.acknowledge })
  const handoff = () => cmd({ action: 'handoff', assignment: retry.assignment })
  assert.equal(handoff().items.length, 0)
  assert.equal(cmd({ action: 'list', id: againId }).items[0].reference, '123')
  const newId = run('import', { ...packet, target: 'other-app' }).id
  const extra = cmd(retryPlan)
  cmd({
    action: 'progress',
    assignment: extra.assignment,
    members: [newId],
    note: 'New check',
  })
  const newAudit = cmd({ action: 'reconcile', assignment: extra.assignment })
  cmd({
    ...retryClose,
    assignment: extra.assignment,
    acknowledge: newAudit.acknowledge,
  })
  const freshHandoff = () =>
    cmd({ action: 'handoff', assignment: extra.assignment })
  const repeated = () => cmd({ action: 'list', id: newId }).items[0]
  cmd({ ...first, id: newId, key: repeated().key, note: 'private-note' })
  assert.equal(repeated().plan.blocked, 'Local proof only')
  assert.equal(freshHandoff().items.length, 1)
  assert.equal(freshHandoff().sent, false)
  assert.ok(!JSON.stringify(freshHandoff()).includes('private-note'))
  const local = cmd({ action: 'open', title: 'No delivery', mode: 'local' })
  cmd({
    action: 'progress',
    assignment: local.assignment,
    members: [locked],
    note: 'Private',
  })
  const privateItem = () => cmd({ action: 'list', id: locked }).items[0]
  cmd({ ...first, id: locked, key: privateItem().key })
  assert.equal(privateItem().plan.blocked, 'Local proof only')
  assert.throws(() =>
    cmd({ action: 'open', title: 'Invalid', mode: 'automatic' }),
  )
  assert.throws(() =>
    cmd({
      action: 'progress',
      assignment: local.assignment,
      members: [id],
      note: 'Cannot reassign',
    }),
  )
  const many = run('import', {
    ...packet,
    target: 'bulk',
    items: ['No menu', 'Second defect', 'Held'].map((title) => ({
      ...packet.items[0],
      finding: { ...draft, title },
    })),
  }).id
  await p.reload()
  await q.getByText('Review and send a batch', { exact: false }).click()
  await q.getByText('Select all eligible').click()
  await q.getByLabel('Batch HTTPS origin').fill(page.origin)
  await q.getByLabel('Verified path for').fill(page.route)
  await q.getByText('Prepare selected drafts').click()
  await q.getByText('3 prepared').waitFor({ timeout: 18000 })
  const group = JSON.parse(
    await q.locator('pre').filter({ hasText: 'grant-set' }).textContent(),
  )
  assert.equal(group.id, many)
  assert.equal(group.items.length, 3)
  const stale = structuredClone(group)
  stale.items[2].version++
  assert.throws(() => cmd(stale))
  assert.equal(cmd({ action: 'list', id: many }).items[0].version, 1)
  assert.equal(cmd(group).authorized, 3)
  await q.getByRole('button', { name: 'Refresh reviews' }).click()
  await q.getByText('Send selected to Issue Reporting…').click()
  await q.getByText('Confirm sending 3 to Issue Reporting').click()
  await q
    .getByText('2 filed · 1 held for duplicate review')
    .waitFor({ timeout: 20000 })
  const batch = cmd({ action: 'list', id: many }).items
  assert.equal(batch.filter((i) => i.reference).length, 2)
  assert.equal(batch[2].blocked, 'duplicate')
  assert.equal(batch[2].events.length, 0)
  await q.getByText('2 of 3 filed in Issue Reporting').waitFor()
  await q.getByText('View receipts (2)').click()
  assert.equal(await q.locator('.receipts li').count(), 2)
  assert.equal(
    await q.locator('.receipts li').getByText('Status not checked').count(),
    2,
  )
  await q.getByRole('button', { name: 'Refresh reviews' }).click()
  await q.getByText('2 of 3 filed in Issue Reporting').waitFor()
  console.log(
    'Chrome batch review, authorization rollback, partial delivery and holds passed',
  )
  console.log(
    'Review, assignments, UI authorization, receipts, sync, retest and uncertain retry passed',
  )
  const queue = () =>
    cmd({ action: 'queue' }).items.find((i) => i.key === key && i.id === id)
  const context = {
    origin: page.origin,
    role: 'visitor',
    build: 'abc4',
    buildSource: 'Version page',
  }
  assert.throws(() => act('begin-check', context))
  await p.getByRole('link', { name: 'Follow-up', exact: true }).click()
  await p.getByRole('button', { name: 'Refresh Issue Reporting' }).click()
  await p.getByRole('button', { name: /Ready to retest/ }).waitFor()
  assert.equal(queue().phase, 'Ready to retest')
  assert.throws(() => act('begin-check', context))
  const verify = {
    action: 'open',
    title: 'Verify a live report',
    checks: [{ id, key }],
  }
  assert.throws(() => cmd({ ...verify, proofMode: 'opportunity' }))
  const verificationRun = cmd(verify)
  assert.equal(verificationRun.proofMode, 'regression')
  const verification = verificationRun.assignment
  assert.throws(() => cmd(verify))
  const close = {
    action: 'progress',
    assignment: verification,
    phase: 'finished',
    note: 'Done',
  }
  assert.throws(() => cmd(close))
  assert.throws(() =>
    act('begin-check', { ...context, origin: 'https://wrong.test' }),
  )
  assert.throws(() => act('begin-check', { ...context, build: 'abc3' }))
  act('block-check', { reason: 'Missing session' })
  assert.equal(queue().phase, 'Blocked')
  assert.throws(() => cmd(close))
  const testPage = await browser.newPage()
  await testPage.route('https://example.org/**', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<h1>Help</h1>' }),
  )
  await testPage.goto('https://example.org/home')
  cmd({ ...close, phase: 'active', note: 'Paused for a new deployment' })
  const { check } = act('begin-check', context)
  const active = (await (await fetch(base + '/runs')).json()).assignments.find(
    (a) => a.id === verification,
  )
  assert.match(active.note, /Verification in progress/)
  assert.equal(active.checks.length, 1)
  assert.equal(queue().phase, 'Verification in progress')
  assert.equal(queue().assignment, verification)
  assert.throws(() => cmd(close))
  assert.throws(() => act('begin-check', context))
  await assert.rejects(captureCheck(testPage, check, 'wrong', 'desktop', 'en'))
  const secret = await captureCheck(
    testPage,
    { ...check, role: 'staff' },
    'abc4',
    'desktop',
    'en',
    { publicPage: true },
  )
  assert.equal(secret.bytes, undefined)
  assert.ok(secret.evidence.digest)
  const { evidence } = await captureCheck(
    testPage,
    check,
    'abc4',
    'desktop',
    'en',
  )
  const outcome = {
    attempt: check.attempt,
    verdict: 'pass',
    observed: 'Help is visible',
    regression: 'Navigation still works',
    evidence,
  }
  assert.throws(() =>
    act('finish-check', { ...outcome, evidence: { ...evidence, captured: 1 } }),
  )
  assert.throws(() => act('finish-check', outcome))
  env.TEST_GATEWAY = 'gw2'
  cmd({ action: 'sync-set' })
  assert.equal(queue().remote.gateway, 'gw2')
  act('finish-check', outcome)
  assert.throws(() => act('finish-check', outcome))
  assert.equal(queue().phase, 'Verified by Percy')
  const again = act('begin-check', context).check
  assert.throws(() =>
    act('finish-check', { ...outcome, attempt: again.attempt }),
  )
  const fresh = await captureCheck(testPage, again, 'abc4', 'desktop', 'en')
  cmd({ action: 'sync-set' })
  act('finish-check', {
    ...outcome,
    attempt: again.attempt,
    verdict: 'fail',
    observed: 'Help does not open',
    evidence: fresh.evidence,
  })
  assert.equal(queue().phase, 'Still broken')
  await p.reload()
  await p.getByRole('button', { name: 'Still broken (1)' }).click()
  await p.locator('.verification summary').click()
  await p.getByText('Help does not open', { exact: true }).waitFor()
  await p.getByRole('button', { name: 'Review failed retest for #123' }).click()
  await q.getByText('Check Issue Reporting status').waitFor()
  assert.equal(
    await q.getByLabel('Answer or retest evidence').inputValue(),
    'Help does not open',
  )
  await q.getByText('Prepare failed retest').click()
  await q.getByText(/Issue Reporting preview .*retest/).waitFor()
  act('revoke')
  cmd(close)
  const result = await (await fetch(base + '/runs')).json()
  const done = result.assignments.find((a) => a.id === verification)
  assert.equal(done.checks[0].status, 'Still broken')
  assert.equal(done.checks[0].build, 'abc4')
  const next = cmd(verify).assignment
  const old = act('begin-check', context).check
  env.TEST_DEPLOYMENT = 'abc5'
  cmd({ action: 'sync-set' })
  assert.equal(queue().phase, 'Ready to retest')
  assert.throws(() => act('finish-check', { ...outcome, attempt: old.attempt }))
  assert.throws(() => cmd({ ...close, assignment: next }))
  assert.throws(() => act('begin-check', context))
  cmd({ ...close, assignment: next, phase: 'cancelled' })
  act('sync')
  assert.equal(queue().phase, 'Needs information')
  assert.equal(queue().history.length, 3)
  assert.equal(queue().current, undefined)
  assert.throws(() =>
    cmd({
      action: 'open',
      followUpOf: assignment,
      title: 'Wrong build',
      scope: { ...scope, build: 'other' },
    }),
  )
  const link = cmd({
    action: 'open',
    followUpOf: assignment,
    title: 'Follow up',
    scope: {
      ...scope,
      prerequisites: Object.entries(scope.areas).flatMap(([area, units]) =>
        Array.isArray(units)
          ? units.map((unit) => ({
              area,
              unit,
              needs: ['tooling'],
              state: 'ready',
            }))
          : [],
      ),
    },
  }).assignment
  assert.equal(
    cmd({ action: 'quality', assignment: link }).followUpOf,
    assignment,
  )
  const deskId = cmd({
    action: 'open',
    title: 'Desk test',
    mode: 'local',
  }).assignment
  const space = cmd({ action: 'capture-space', assignment: deskId })
  writeFileSync(join(space.dir, 'temporary.png'), 'fixture')
  writeFileSync(join(space.dir, 'keep.txt'), 'fixture')
  const clean = cmd({
    action: 'clear-captures',
    assignment: deskId,
    confirmed: true,
  })
  assert.equal(clean.removed, 1)
  assert.equal(clean.remaining, 1)
  const deskBatch = run('import', {
    ...packet,
    target: 'fixture-desk',
    assignment: deskId,
    items: [
      { ...packet.items[0], finding: { ...draft, title: 'Desk original' } },
      { ...packet.items[0], finding: { ...draft, title: 'Held' } },
      {
        ...packet.items[0],
        viewport: 'terminal',
        finding: { ...draft, title: 'Internal code review' },
      },
    ],
  }).id
  const checkDesk = () =>
    cmd({ action: 'list', id: deskBatch }).items.find(
      (r) => r.original.title === 'Desk original',
    )
  const gaps = cmd({ action: 'reconcile', assignment: deskId })
  cmd({
    action: 'progress',
    assignment: deskId,
    note: 'Done',
    phase: 'limited',
    acknowledge: gaps.acknowledge,
  })
  const rules = { action: 'proof-guidance', assignment: deskId }
  assert.equal(
    cmd({ ...rules, version: 0, text: 'Keep approved prototypes.' }).version,
    1,
  )
  assert.throws(() => cmd({ ...rules, version: 0, text: 'Stale' }))
  assert.equal(cmd(rules).text, 'Keep approved prototypes.')
  const before = readFileSync(log, 'utf8')
  const desk = p.locator('.staffDesk')
  await p.goto(base + '/#results')
  await p.reload()
  const change = desk.getByText('Change destination to Issue Reporting')
  await press(change, desk.locator('[data-focus=route-confirm]'))
  await press(desk.getByText('Cancel', { exact: true }), change)
  await change.click()
  await desk.getByText('Confirm destination · no submission').click()
  await desk.getByText('Select page (2)').waitFor()
  await desk.getByRole('button', { name: 'Pending (3)' }).click()
  await desk.getByText('Select page (2)').waitFor()
  await desk.getByText('Local engineering (1)', { exact: true }).click()
  await desk.getByRole('button', { name: /Internal code review/ }).click()
  await desk.getByText('Copy worker follow-up').waitFor()
  await desk.getByText('Copy for developer').waitFor()
  await desk.getByText('Dismiss finding', { exact: true }).click()
  await desk.getByRole('button', { name: 'Dismissed (1)' }).waitFor()
  await desk.getByRole('button', { name: 'Pending (2)' }).waitFor()
  await desk.getByText('Restore to pending').click()
  await desk.getByRole('button', { name: 'Pending (3)' }).waitFor()
  assert.equal(readFileSync(log, 'utf8'), before)
  await desk.getByText('Keep locally and remove from pending').click()
  await desk.getByText('Restore to pending').click()
  await desk.getByText('Keep locally and remove from pending').click()
  await desk.getByRole('button', { name: 'Pending (2)' }).click()
  await desk.getByRole('combobox', { name: 'Rows per page' }).selectOption('10')
  await desk
    .getByRole('combobox', { name: 'Language', exact: true })
    .selectOption('en')
  await desk.getByRole('combobox', { name: 'Group by' }).selectOption('Page')
  await desk.getByText('Select group (2 on page)').click()
  await desk.getByText('Clear (2)', { exact: true }).waitFor()
  assert.equal(readFileSync(log, 'utf8'), before)
  await desk.locator('.scanRow button').first().click()
  await desk
    .locator('article details:not(.workerGuidance) textarea')
    .first()
    .fill('Revised translation title')
  await desk.getByText(/Worker instructions · optional/).click()
  await desk.getByText('Preserve approved prototypes').click()
  let saves = 0
  const previewProgress = desk.getByRole('progressbar', {
    name: 'Local preview progress',
  })
  let seenProgress = false
  const observeSave = async (route) => {
    if (route.request().postDataJSON()?.action === 'save' && ++saves === 2) {
      seenProgress =
        (await previewProgress.isVisible()) &&
        (await previewProgress.getAttribute('value')) === '1' &&
        (await desk
          .getByText('Preparing local preview 2 of 2')
          .isVisible())
    }
    await route.continue()
  }
  await p.route('**/reporting', observeSave)
  await press(
    desk.getByText('Prepare 2 previews locally'),
    desk.locator('[data-focus=task]'),
  )
  await p.unroute('**/reporting', observeSave)
  assert.ok(seenProgress)
  await previewProgress.waitFor({ state: 'hidden' })
  await desk
    .locator('.previewSheet li p')
    .filter({ hasText: 'Do not override the approved prototypes.' })
    .waitFor()
  assert.ok(!checkDesk().original.steps.includes('Worker instructions'))
  await desk.getByText('I verified the paths', { exact: false }).waitFor()
  assert.equal(await desk.locator('.previewSheet li').count(), 2)
  assert.equal(checkDesk().original.title, 'Desk original')
  assert.equal(await desk.getByText('Review 2 for Issue Reporting').count(), 0)
  await desk.getByText(/2 selected .* 2 previews prepared/).waitFor()
  assert.equal(checkDesk().draft.title, 'Revised translation title')
  assert.equal(checkDesk().page.route, '/sample/home')
  assert.equal(readFileSync(log, 'utf8'), before)
  assert.ok(await desk.getByText('Confirm sending 2 to Issue Reporting').isDisabled())
  await readable(p, '.staffDesk')
  const send = desk.locator('[data-focus=send]')
  const confirmation = desk.getByRole('group', {
    name: 'Confirm sending 2 to Issue Reporting',
  })
  await send.click()
  await confirmation.waitFor()
  await press(desk.getByText('Cancel', { exact: true }), send)
  await send.click()
  await confirmation.waitFor()
  await confirmation
    .getByText('Issue Reporting · https://example.org/sample', { exact: true })
    .waitFor()
  await confirmation.getByText(/2 selected from .* findings/).waitFor()
  await desk.locator('.previewSheet').getByText(/Revised translation title/).first().waitFor()
  // A held or repeated Enter must not send.
  await p.keyboard.press('Enter')
  await confirmation.waitFor()
  assert.equal(readFileSync(log, 'utf8'), before)
  let resume
  const gate = new Promise((r) => {
    resume = r
  })
  await desk
    .getByText(/1 translation-related/)
    .first()
    .waitFor()
  assert.equal(await desk.getByText(/fluent reader/i).count(), 0)
  let attempts = 0
  await p.route('**/reporting', async (route) => {
    assert.ok(!('fluentReviewed' in route.request().postDataJSON()))
    if (
      route.request().postDataJSON()?.action === 'studio-create' &&
      ++attempts === 1
    )
      await gate
    await route.continue()
  })
  await desk.getByText('Confirm sending 2 to Issue Reporting').click()
  try {
    await desk
      .getByRole('progressbar', { name: 'Issue Reporting delivery progress' })
      .waitFor()
    await desk.getByText('Stop after current report').click()
  } finally {
    resume()
  }
  await desk.getByText(/1 filed in Issue Reporting .* 1 unsent/).waitFor()
  await desk.getByText('View receipts (1)').click()
  await desk.locator('.batchReceipt details p').waitFor()
  await desk.getByText('View receipts (1)').click()
  assert.equal(attempts, 1)
  await desk.getByRole('button', { name: 'Ready (1)' }).click()
  await desk.getByText('Review remaining 1 unsent reports').click()
  await desk.getByText('I verified the paths', { exact: false }).click()
  await press(
    desk.getByText('Confirm sending 1 to Issue Reporting'),
    desk.locator('[data-focus=outcome]'),
  )
  await desk.locator('.scanRow button').first().click()
  await desk.getByText(/Issue Reporting found a possible duplicate/).waitFor()
  assert.equal(
    await desk
      .getByRole('button', { name: 'Pending (1)' })
      .getAttribute('aria-pressed'),
    'true',
  )
  await desk.getByRole('button', { name: 'Ready (0)' }).waitFor()
  assert.ok(await desk.locator('article input[type=checkbox]').isEnabled())
  const beforeDecision = readFileSync(log, 'utf8')
  await desk.getByText('Issue Reporting #123 · Possible match').waitFor()
  await readable(p, '.staffDesk')
  const dismissal = desk.getByRole('button', { name: 'Dismiss as duplicate' })
  await press(dismissal, desk.locator('[data-focus=dismiss-cancel]'))
  await press(desk.locator('[data-focus=dismiss-cancel]'), dismissal)
  await press(
    desk.getByRole('button', { name: 'Reviewed — distinct issue' }),
    desk.locator('[data-focus=task]'),
  )
  await desk.locator('.previewSheet').getByText(/Reviewed as distinct from #123/).waitFor()
  assert.equal(readFileSync(log, 'utf8'), beforeDecision)
  await desk.getByText('I verified the paths', { exact: false }).click()
  await desk.getByText('Confirm sending 1 to Issue Reporting').click()
  await desk.getByRole('button', { name: 'Submitted (2)' }).click()
  assert.equal(
    readFileSync(log, 'utf8').slice(beforeDecision.length),
    'lookup\ncreate\n',
  )
  await desk.getByRole('button', { name: /Revised translation title/ }).click()
  await desk.getByText('Filed #123', { exact: true }).first().waitFor()
  assert.equal(checkDesk().reference, '123')
  const codeRow = cmd({ action: 'list', id: deskBatch }).items.find(
    (i) => i.viewport === 'terminal',
  )
  const restoredCode = cmd({
    action: 'save',
    id: deskBatch,
    key: codeRow.key,
    version: codeRow.version,
    draft: codeRow.draft,
    page: codeRow.page,
    decision: 'draft',
  })
  const codeEnv = {
    ...env,
    PROOF_STAFF_CODE_ORIGIN: page.origin,
    PROOF_STAFF_STUDIO: JSON.stringify({
      ...JSON.parse(env.PROOF_STAFF_STUDIO),
      prefix: '',
    }),
  }
  cmd({
    action: 'save',
    id: deskBatch,
    key: codeRow.key,
    version: restoredCode.version,
    draft: {
      ...draft,
      title: '[Code only] Review print handling',
      observed: 'Source review only. A branch is missing.',
    },
    page: { ...page, route: '/' },
    decision: 'approved',
  })
  const codePlan = (config) =>
    JSON.parse(
      execFileSync(bin, ['explore', 'reporting'], {
        input: JSON.stringify({ action: 'list', id: deskBatch }),
        env: config,
        stdio: 'pipe',
      }),
    ).items.find((i) => i.viewport === 'terminal').plan
  assert.ok(!codePlan(env).token)
  assert.ok(
    !codePlan({
      ...codeEnv,
      PROOF_STAFF_CODE_ORIGIN: 'https://elsewhere.example',
    }).token,
  )
  assert.ok(codePlan(codeEnv).token)
  const longProof = cmd({
    action: 'open',
    title: 'Draft audit',
    mode: 'local',
  }).assignment
  const warn = cmd({
    action: 'progress',
    assignment: longProof,
    note: 'Reading pages',
    budget: { loads: 86, limit: 100, links: 12 },
    coverage: { desktop: 20, phone: 5, articles: 2 },
  })
  assert.equal(warn.remaining, 14)
  assert.throws(() =>
    cmd({
      action: 'progress',
      assignment: longProof,
      note: 'Reset',
      budget: { loads: 1, limit: 100 },
    }),
  )
  const extraBatch = run('import', {
    assignment: longProof,
    ...packet,
    target: 'fixture-desk',
    items: [
      {
        ...packet.items[0],
        finding: {
          ...draft,
          title: 'Long draft',
          steps:
            'Test '.repeat(110) + '\nWorker instructions: Preserve prototypes.',
        },
      },
    ],
  }).id
  const auditDrafts = () =>
    cmd({ action: 'draft-audit', assignment: longProof })
  assert.equal(auditDrafts().rewrite.length, 1)
  const long = () => cmd({ action: 'list', id: extraBatch }).items[0]
  const rewrite = {
    action: 'shorten',
    id: extraBatch,
    key: long().key,
    version: 0,
    title: 'Brief report',
    observed: 'Menu is missing',
    expected: 'Menu opens',
    steps: 'Open Home',
  }
  assert.throws(() => cmd({ ...rewrite, steps: 'Word '.repeat(120) }))
  const after = cmd(rewrite)
  assert.equal(after.sent, false)
  assert.equal(auditDrafts().rewrite.length, 0)
  assert.ok(after.length <= 500)
  assert.equal(long().decision, 'draft')
  assert.ok(long().draft.steps.endsWith('Preserve prototypes.'))
  assert.equal(long().beforeShorten.title, 'Long draft')
  assert.equal(long().plan.token, undefined)
  assert.throws(() => cmd(rewrite))
  // A larger local proof keeps its order and total, and offers no delivery step.
  const localProof = cmd({
    action: 'open',
    title: 'Local order',
    mode: 'local',
  }).assignment
  run('import', {
    ...packet,
    target: 'local-order',
    assignment: localProof,
    items: Array.from({ length: 25 }, (_, n) => ({
      ...packet.items[0],
      finding: { ...draft, title: 'Ordered ' + (n + 1) },
    })),
  })
  await p.goto(base + '/#results')
  await p.reload()
  const results = p.locator('#batchReport')
  await results.getByText(/latest 20 of 25/).waitFor()
  const titles = await results.locator('article h3').allTextContents()
  assert.deepEqual(
    titles,
    Array.from({ length: 25 }, (_, n) => 'Ordered ' + (n + 1)),
  )
  await q.getByRole('heading', { name: 'Local draft' }).waitFor()
  assert.equal(await q.getByText(/Locked|Issue Reporting preview/).count(), 0)
  assert.equal(await p.getByText(/No saved comparison runs/).count(), 0)
  console.log(
    'Studio routing, preview, privacy, simulated submission and cleanup passed',
  )
  console.log(
    'Verification inbox, browser evidence, stale checks, history and reopen passed',
  )
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  rmSync(dir, { recursive: true, force: true })
}
