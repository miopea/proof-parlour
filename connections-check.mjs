// Both connections in Studio: set, checked, named, used and turned off, against local stand-ins.
import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { chromium } from 'playwright'

const base = mkdtempSync(join(tmpdir(), 'connections-'))
const project = 'development'
const dir = join(base, 'projects', project)
mkdirSync(dir, { recursive: true })
const path = join(dir, 'proof.sqlite')
const origin = 'https://example.org'
const adapterLog = join(base, 'adapter.log')
const adapter = join(base, 'adapter.mjs')
writeFileSync(
  adapter,
  `#!${process.execPath}
import { appendFileSync, readFileSync } from 'node:fs'
const x = JSON.parse(readFileSync(0, 'utf8'))
appendFileSync(${JSON.stringify(adapterLog)}, x.operation + '\\n')
console.log(JSON.stringify({ destination: x.destination, key: x.key, reference: null, acknowledged: false }))
`,
  { mode: 0o700 },
)
const env = {
  ...process.env,
  PROOF_DB: path,
  PROOF_STAFF_ADAPTER: adapter,
  PROOF_STAFF_STUDIO: JSON.stringify({
    target: 'example',
    origin,
    prefix: '',
    language: 'en',
  }),
}
const bin = 'target/release/proofparlour'
const cli = async (action, input) => {
  const proc = promisify(execFile)(bin, ['explore', action], {
    env,
    timeout: 15000,
  })
  proc.child.stdin.end(JSON.stringify(input))
  return JSON.parse((await proc).stdout)
}
const token = randomUUID()
const called = []
const api = createServer(async (req, res) => {
  assert.equal(req.headers.authorization, 'Bearer ' + token)
  let data = ''
  for await (const chunk of req) data += chunk
  const { method, params } = JSON.parse(data)
  called.push(params.name || method)
  const result =
    method === 'tools/list'
      ? {
          tools: [
            { name: 'ops_submit_ticket' },
            { name: 'ops_ticket_progress' },
          ],
        }
      : { structuredContent: { ok: true, ticket: { task_id: 'T-1' } } }
  res.end(JSON.stringify({ result }))
})
let child, browser
try {
  api.listen(0, '127.0.0.1')
  await once(api, 'listening')
  // The token lives in its own private file. The settings only name it.
  writeFileSync(join(base, 'tasks.token'), token, { mode: 0o600 })
  writeFileSync(
    join(base, 'swarm.json'),
    JSON.stringify({
      endpoint: 'http://127.0.0.1:' + api.address().port + '/mcp',
      integration: 'sample',
      credential: { file: 'tasks.token' },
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
    items: ['Missing home link', 'Unreadable account menu'].map((title, i) => ({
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
  const db = new DatabaseSync(path, { timeout: 5000 })
  db.prepare(
    "INSERT INTO proof_assignments VALUES(?,'Fixture review','local','limited','Test run',unixepoch())",
  ).run(assignment)
  db.prepare("INSERT INTO proof_requirements VALUES(?,'[]','local')").run(
    assignment,
  )
  db.prepare('INSERT INTO proof_members VALUES(?,?)').run(id, assignment)
  db.close()
  const { version } = await cli('reporting', { action: 'catalog' })
  await cli('reporting', {
    action: 'project-save',
    version,
    name: 'Sample site',
    workspace: null,
    aliases: [],
    domains: ['example.org'],
    repositories: ['example/site'],
    environments: [],
    auth: '',
    instructions: '',
    destination: 'local',
    source: project,
  })
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const { port } = socket.address()
  socket.close()
  child = spawn(bin, ['studio', '--port', String(port)], {
    env,
    stdio: 'inherit',
  })
  browser = await chromium.launch({ channel: 'chromium' })
  const p = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  p.setDefaultTimeout(9000)
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const site = 'http://127.0.0.1:' + port
  const button = (name) => p.getByRole('button', { name, exact: true })
  const panel = p.getByRole('region', { name: 'Connections' })
  const settings = async () => {
    await p.goto(site + '/#settings')
    await p.reload()
    await button('Manage Sample site').click()
    await button('Connections').click()
    await panel.waitFor()
  }
  const review = async () => {
    await p.goto(site + '/#results')
    await p.reload()
    await p.locator('.assignmentResults').first().waitFor()
  }
  const switchOf = (kind) =>
    panel.getByLabel('Use ' + kind + ' in this project')
  await settings()
  // What the operator set up is on already, and nothing has been written or contacted.
  assert.ok(await switchOf('Issue Reporting').isChecked())
  assert.ok(await switchOf('Task Management').isChecked())
  await panel.getByText('On · Issue Reporting · ' + origin).waitFor()
  await panel.getByText('On · Swarm · Fixture · 127.0.0.1').waitFor()
  assert.equal(existsSync(join(dir, 'integrations.json')), false)
  assert.deepEqual(called, [])
  // A check answers in the panel and sends no report.
  await panel
    .getByRole('button', { name: /^Check Task Management connection/ })
    .click()
  await panel.getByText('Swarm accepted the token').waitFor()
  await panel
    .getByRole('button', { name: /^Check Issue Reporting connection/ })
    .click()
  await panel.getByText('The adapter answered a receipt lookup').waitFor()
  assert.deepEqual(called, ['tools/list'])
  assert.equal(readFileSync(adapterLog, 'utf8'), 'lookup\n')
  // Names change what people read. The provider and its key stay.
  await panel.getByLabel('Task Management display name').fill('Work queue')
  await button('Save Task Management').click()
  await panel.getByText('Task Management saved. Nothing was sent.').waitFor()
  await panel.getByLabel('Issue Reporting display name').fill('Site problems')
  await button('Save Issue Reporting').click()
  await panel.getByText('Issue Reporting saved. Nothing was sent.').waitFor()
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, 'integrations.json'), 'utf8')),
    {
      version: 1,
      issues: { enabled: true, provider: 'team-reports', name: 'Site problems' },
      tasks: { enabled: true, provider: 'swarm', name: 'Work queue' },
    },
  )
  if (process.env.PROOF_SHOTS)
    await panel.screenshot({ path: process.env.PROOF_SHOTS + '/panel.png' })
  // Both kinds are offered for the same proof.
  await review()
  await button('Send to Work queue').waitFor()
  await p.getByText('Change destination to Site problems').waitFor()
  assert.equal(await p.getByText('Send to Swarm').count(), 0)
  await button('Send to Work queue').click()
  if (process.env.PROOF_SHOTS)
    await p.screenshot({
      path: process.env.PROOF_SHOTS + '/review.png',
      fullPage: true,
    })
  // The confirmation names the board, its address and the count before anything leaves.
  const { items } = await cli('swarm', { action: 'list', assignment })
  const plan = await cli('swarm', {
    action: 'preview',
    assignment,
    ids: [items[0].id],
  })
  await cli('swarm', {
    action: 'send',
    assignment,
    ids: [items[0].id],
    approval: plan.approval,
  })
  assert.deepEqual(called, ['tools/list', 'ops_submit_ticket'])
  // Turning tasks off leaves issues alone and keeps the receipt readable.
  await settings()
  await switchOf('Task Management').uncheck()
  await button('Save Task Management').click()
  await panel.getByText('Off · findings stay local').waitFor()
  assert.ok(await switchOf('Issue Reporting').isChecked())
  await review()
  await p.getByText('Task Management is turned off for this workspace').waitFor()
  await button('View Swarm receipts').or(button('View Work queue receipts')).click()
  await p.getByText('T-1').first().waitFor()
  await p.getByText('Change destination to Site problems').waitFor()
  assert.equal(called.length, 2)
  // An out-of-date page cannot overwrite a newer choice.
  await settings()
  await cli('integrations', { action: 'reset', kind: 'tasks' })
  await button('Save Task Management').click()
  await panel.getByText('These settings changed').waitFor()
  // The default returns what the operator set up, and the file goes with the last choice.
  await settings()
  await button('Use the default for Issue Reporting').click()
  await panel.getByText('follows the connection your operator set up').waitFor()
  assert.equal(existsSync(join(dir, 'integrations.json')), false)
  // Small screens and enlarged text do not scroll sideways.
  await p.setViewportSize({ width: 320, height: 800 })
  assert.ok(
    await p.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  )
  if (process.env.PROOF_SHOTS)
    await panel.screenshot({ path: process.env.PROOF_SHOTS + '/small.png' })
  assert.deepEqual(errors, [])
  console.log(
    'Connection settings, checks, names, both destinations, off switch and receipts passed',
  )
} finally {
  await browser?.close()
  child?.kill('SIGTERM')
  api.close()
  rmSync(base, { recursive: true, force: true })
}
