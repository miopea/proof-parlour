import { DatabaseSync } from 'node:sqlite'
import {
  readFileSync,
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
const base = mkdtempSync(join(tmpdir(), 'swarm-review-'))
const project = 'development'
const dir = join(base, 'projects', project)
mkdirSync(dir, { recursive: true })
const path = join(dir, 'proof.sqlite')
const env = { ...process.env, PROOF_DB: path }
const bin = 'target/release/proofparlour'
const cli = async (action, input) => {
  const proc = promisify(execFile)(bin, ['explore', action], {
    env,
    timeout: 15000,
  })
  proc.child.stdin.end(JSON.stringify(input))
  return JSON.parse((await proc).stdout)
}
let child,
  browser,
  db,
  drop = true
const tickets = new Map()
const token = randomUUID()
const api = createServer(async (req, res) => {
  assert.equal(req.headers.authorization, 'Bearer ' + token)
  let data = ''
  for await (const chunk of req) data += chunk
  const {
    params: { name, arguments: a },
  } = JSON.parse(data)
  assert.equal(a.app_id, 'sample')
  const k = a.request_id
  let result
  if (name === 'ops_submit_ticket') {
    assert.ok(a.description.includes('Percy (Proof Parlour)'))
    const before = tickets.get(k)
    if (before) assert.deepEqual(before.a, a)
    else tickets.set(k, { a, id: randomUUID() })
    if (drop) {
      drop = false
      res.destroy()
      return
    }
    result = { ticket: { task_id: tickets.get(k).id, replayed: !!before } }
  } else {
    assert.equal(name, 'ops_ticket_progress')
    result = {
      progress: {
        task_id: tickets.get(k).id,
        state: 'closed',
        deployments: {
          truncated: false,
          records: [
            {
              reference: 'v2',
              environment: 'staging',
              delivers_whole_task: k === [...tickets.keys()][0],
            },
          ],
        },
      },
    }
  }
  res.end(
    JSON.stringify({ result: { structuredContent: { ok: true, ...result } } }),
  )
})
try {
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  writeFileSync(
    join(base, 'swarm.json'),
    JSON.stringify({
      token,
      endpoint: 'http://127.0.0.1:' + api.address().port + '/mcp/ops',
      integration: 'sample',
      targets: [{ app: 'sample', label: 'Fixture', projects: [project] }],
    }),
    { mode: 0o600 },
  )
  const assignment = randomUUID()
  const { id } = await cli('import', {
    target: 'example',
    build: 'abc',
    goal: 'Open home',
    limitations: 'Fixture only',
    tool: 'playwright',
    items: [
      'Missing home link',
      'Unreadable account menu',
      'Missing home link!',
    ].map((title, i) => ({
      stage: 'visual',
      reference: 'shot' + i,
      route: '/home',
      viewport: 'desktop',
      finding: {
        kind: 'defect',
        title,
        observed: 'Link missing',
        expected: 'Help is linked',
        steps: 'Open home',
        severity: 'medium',
        confidence: 'high',
      },
    })),
  })
  db = new DatabaseSync(path, { timeout: 5000 })
  db.prepare(
    "INSERT INTO proof_assignments VALUES(?,'Fixture review','local','limited','Test run',unixepoch())",
  ).run(assignment)
  db.prepare("INSERT INTO proof_requirements VALUES(?,'[]','local')").run(
    assignment,
  )
  db.prepare('INSERT INTO proof_members VALUES(?,?)').run(id, assignment)
  const cmd = (action, p = {}) => cli('swarm', { action, assignment, ...p })
  const { items } = await cmd('list')
  assert.equal(items.length, 3)
  const revision = {
    id: items[0].id,
    expected: items[0].revision,
    decision: 'dismiss',
  }
  const old = await cmd('preview', { ids: [items[0].id] })
  assert.equal((await cmd('revise', { revision })).sent, false)
  await assert.rejects(cmd('revise', { revision }))
  const removed = (await cmd('list')).items[0]
  assert.ok(removed.dismissed && removed.blocked)
  await cmd('revise', {
    revision: { ...revision, expected: removed.revision, decision: 'restore' },
  })
  await assert.rejects(
    cmd('send', { ids: [items[0].id], approval: old.approval }),
  )
  await assert.rejects(cmd('list', { passes: [assignment, randomUUID()] }))
  const ids = items.map((i) => i.id)
  await assert.rejects(cmd('preview', { ids }))
  await assert.rejects(cmd('preview', { ids: [ids[0]], app: 'other' }))
  const one = { ids: [ids[0]] }
  const { approval } = await cmd('preview', one)
  await assert.rejects(cmd('send', { approval, ids: [ids[1]] }))
  db.prepare("UPDATE proof_requirements SET destination='team-reports'").run()
  assert.equal((await cmd('list')).items.length, 0)
  await assert.rejects(cmd('send', { ...one, approval }))
  db.prepare("UPDATE proof_requirements SET destination='local'").run()
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  socket.close()
  child = spawn(bin, ['studio', '--port', String(port)], {
    env,
    stdio: 'inherit',
  })
  browser = await chromium.launch({ channel: 'chromium' })
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } })
  p.setDefaultTimeout(7000)
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 120))
  })
  p.on('pageerror', (e) => console.error(e.message))
  const config = join(base, 'swarm.json')
  const saved = JSON.parse(readFileSync(config, 'utf8'))
  writeFileSync(
    config,
    JSON.stringify({
      ...saved,
      targets: [{ ...saved.targets[0], projects: ['unrelated'] }],
    }),
  )
  p.on('response', (r) => {
    if (r.url().endsWith('/swarm') && !r.ok())
      console.error('Swarm action failed', r.status())
  })
  await p.goto('http://127.0.0.1:' + port + '/#results')
  const button = (name) => p.getByRole('button', { name, exact: true })
  await p.getByText('Swarm is not connected to this proof').waitFor()
  assert.equal(await button('Send to Swarm').count(), 0)
  assert.deepEqual((await cmd('list')).targets, [])
  writeFileSync(config, JSON.stringify(saved))
  assert.equal(await p.locator('.swarmReview').count(), 1)
  await button('Check Swarm connection').click()
  await button('Send to Swarm').click()
  await p.getByLabel('Search Swarm findings').fill('account menu')
  await button('Edit draft').click()
  await p.getByLabel('Ticket title').fill('Unreadable account menu on mobile')
  await p
    .locator('.swarmReview')
    .getByRole('button', { name: 'Save draft', exact: true })
    .click()
  await p.getByText('Draft saved locally. Nothing sent.').waitFor()
  await button('Dismiss finding').click()
  await button('Dismissed (1)').click()
  await button('Restore to pending').click()
  await button('All (3)').click()
  await p.getByRole('checkbox').first().check()
  await button('Preview selected (1)').click()
  await p
    .getByRole('heading', { name: 'Confirm 1 draft for Fixture' })
    .waitFor({ timeout: 15000 })
    .catch(async (e) => {
      console.log((await p.locator('.swarmReview').innerText()).slice(0, 1200))
      throw e
    })
  await button('Back to selection').click()
  await button('Select all eligible (2)').click()
  await button('Preview selected (2)').click()
  await button('Submit 2 to Swarm')
    .waitFor()
    .catch(async (e) => {
      console.log((await p.locator('main').innerText()).slice(0, 1250))
      throw e
    })
  assert.ok(await button('Submit 2 to Swarm').isDisabled())
  assert.equal(tickets.size, 0)
  await p.getByLabel(/I approve sending this selection/).check()
  await button('Submit 2 to Swarm').click()
  const notice = p.locator('.swarmNotice')
  await p
    .getByText(/Submission incomplete. 1 of 2 submitted to Swarm for Fixture/)
    .waitFor()
  assert.ok(
    await notice.evaluate(
      (el) =>
        document.activeElement === el &&
        el.getBoundingClientRect().top >= 0 &&
        el.getBoundingClientRect().bottom <= innerHeight,
    ),
  )
  assert.equal(tickets.size, 2)
  const retry = (await cmd('list')).items.find((i) => i.retry)
  const req = { ids: [retry.id] }
  const a = await cmd('preview', req)
  await button('Select all eligible (1)').click()
  await button('Preview selected (1)').click()
  await p.getByLabel(/I approve sending this selection/).check()
  await button('Submit 1 to Swarm').click()
  await p
    .getByText(/Submission confirmed. 1 of 1 submitted to Swarm for Fixture/)
    .waitFor()
  assert.equal(
    await p
      .getByRole('button', { name: /^Submitted \([1-9]/ })
      .getAttribute('aria-pressed'),
    'true',
  )
  assert.ok(
    await notice.evaluate(
      (el) =>
        document.activeElement === el &&
        el.getBoundingClientRect().top >= 0 &&
        el.getBoundingClientRect().bottom <= innerHeight,
    ),
  )
  await assert.rejects(cmd('send', { ...req, approval: a.approval }))
  assert.equal(tickets.size, 2)
  await button('Refresh receipts').click()
  await button('Select all eligible (0)').waitFor({state:'detached'})
  await button('Verify deployed fixes').click()
  const handoff = await p.locator('.verifyFixes code').innerText()
  assert.match(handoff, /original Swarm receipts/)
  assert.ok(
    handoff.includes((await cmd('list')).items.find((i) => i.task).task),
  )
  assert.equal(tickets.size, 2)
  await button('Sync ticket status').click()
  await p.getByText(/Swarm statuses refreshed/).waitFor()
  await p.getByText(/1 ready to verify/).waitFor()
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  assert.equal(
    db
      .prepare(
        'select count(*) n from visitor_findings where reference is not null',
      )
      .get().n,
    0,
  )
  const follow = randomUUID()
  db.prepare(
    "INSERT INTO proof_assignments VALUES(?,'Second pass','local','limited','Test run',unixepoch())",
  ).run(follow)
  db.prepare("INSERT INTO proof_requirements VALUES(?,'[]','local')").run(
    follow,
  )
  const scope = {
    scope: {
      build: 'abc',
      depth: 'quick',
      brief: 'Test',
      areas: { functional: ['Read'] },
    },
    reviews: [],
    methods: {},
  }
  for (const pass of [assignment, follow])
    db.prepare('INSERT INTO proof_quality VALUES(?,?)').run(
      pass,
      JSON.stringify(
        pass === assignment ? scope : { ...scope, followUpOf: assignment },
      ),
    )
  for (let n = 0; n < 3; n++) {
    const imported = await cli('import', {
      target: 'example',
      build: 'abc',
      goal: 'Large proof ' + n,
      limitations: 'Fixture',
      tool: 'playwright',
      items: Array.from({ length: 80 }, (_, i) => ({
        stage: 'visual',
        reference: 'img' + i,
        route: '/home',
        viewport: 'desktop',
        finding: {
          kind: 'defect',
          title: 'Fixture issue ' + n + ' number ' + i,
          observed: 'Missing link',
          expected: 'Show link',
          steps: 'Open Home',
          severity: 'low',
          confidence: 'high',
        },
      })),
    })
    db.prepare('INSERT INTO proof_members VALUES(?,?)').run(imported.id, follow)
  }
  const combined = await cmd('list', { passes: [assignment, follow] })
  assert.equal(combined.items.length, 243)
  assert.equal(
    combined.items.filter((i) => i.assignment === follow).length,
    240,
  )
  const before = tickets.size
  await p.reload()
  await button('Send to Swarm').click()
  await button('All passes (243)').click()
  await button('Follow-up 1 (240)').click()
  await button('Select all eligible (240)').click()
  await button('Preview selected (240)').waitFor()
  assert.equal(await p.locator('.swarmRow').count(), 50)
  await p.getByLabel('Search Swarm findings').fill('Fixture issue 2 number 79')
  assert.equal(await p.locator('.swarmRow').count(), 1)
  assert.equal(tickets.size, before)
  console.log(
    'Combined 243 findings from two passes, filtered locally and selected across pages',
  )
  console.log(
    'Swarm preview, routing, duplicate suppression, browser confirmations, ambiguous receipt recovery, CLI replay and deployment sync passed',
  )
} finally {
  await browser?.close()
  child?.kill()
  db?.close()
  api.close()
  rmSync(base, { recursive: true, force: true })
}
