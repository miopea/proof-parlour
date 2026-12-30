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
const base = mkdtempSync(join(tmpdir(), 'destination-review-'))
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
let child, browser, db
try {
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
      'Download link goes to the old guide',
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
    "INSERT INTO proof_assignments VALUES(?,'Trail guide · mobile review','local','limited','Test run',unixepoch())",
  ).run(assignment)
  db.prepare("INSERT INTO proof_requirements VALUES(?,'[]','local')").run(
    assignment,
  )
  db.prepare('INSERT INTO proof_members VALUES(?,?)').run(id, assignment)

  const list = await cli('destinations', {
    action: 'list',
    assignments: [assignment],
  })
  assert.equal(list.items.length, 3)
  assert.ok(list.items.every((i) => i.blocked))
  mkdirSync(join(dir, 'private'), { recursive: true })
  writeFileSync(
    join(dir, 'private/destination.json'),
    JSON.stringify({
      version: 1,
      project,
      origin: 'https://library.example.org',
      importTarget: 'example',
      assignments: [assignment],
      provider: 'github',
      repository: 'example/trail-guide',
      labels: ['proof'],
    }),
    { mode: 0o600 },
  )
  const bound = await cli('destinations', {
    action: 'list',
    assignments: [assignment],
  })
  assert.ok(bound.items.every((i) => !i.blocked))
  const socket = createServer().listen(0, '127.0.0.1')
  await once(socket, 'listening')
  const port = socket.address().port
  socket.close()
  child = spawn(bin, ['studio', '--port', String(port)], {
    env,
    stdio: 'inherit',
  })
  browser = await chromium.launch({ channel: 'chromium' })
  const p = await browser.newPage({ viewport: { width: 1340, height: 850 } })
  p.setDefaultTimeout(7000)
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 120))
  })
  p.on('pageerror', (e) => console.error(e.message))

  await p.goto('http://127.0.0.1:' + port + '/#results')
  const panel = p.locator('.ticketDesk')
  await panel.getByText('Select page (3)').click()
  const download = p.waitForEvent('download')
  await panel.getByText('Export JSON').click()
  const file = await download
  assert.equal(JSON.parse(readFileSync(await file.path(), 'utf8')).length, 3)
  await panel.getByRole('checkbox').last().uncheck()
  if (process.env.PROOF_SCREENSHOT)
    await panel.screenshot({ path: process.env.PROOF_SCREENSHOT })
  await panel.getByText(/Review 2 for GitHub/).click()
  await panel.getByText(/Confirm sending 2 to GitHub/).waitFor()
  await panel.getByText('Back to list').click()
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  console.log(
    'Real CLI + Studio: exported 3 synthetic reports, previewed 2, no delivery',
  )
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  db?.close()
  rmSync(base, { recursive: true, force: true })
}
