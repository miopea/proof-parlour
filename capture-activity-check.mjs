import { EventEmitter } from 'node:events'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  symlinkSync,
  rmSync,
} from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { reporting } from './workers/reporting.mjs'
import { scanCaptures } from './workers/activity.mjs'
const root = mkdtempSync(join(tmpdir(), 'proof-captures-'))
const id = randomUUID()
process.env.PROOF_DB = join(root, 'proof.sqlite')
const db = new DatabaseSync(process.env.PROOF_DB)
try {
  db.exec(readFileSync('crates/proof/src/schema.sql', 'utf8'))
  db.prepare(
    "insert into proof_assignments values(?, 'Sample','local','active','Milestone',unixepoch()-600)",
  ).run(id)
  const { dir, activityModule } = reporting(
    db,
    { action: 'capture-space', assignment: id },
    'cli',
  )
  const { monitorBrowser } = await import(activityModule)
  const context = new EventEmitter()
  const watcher = monitorBrowser(context, dir)
  const signals = () =>
    db
      .prepare("select label from proof_activity where kind='browser'")
      .all()
      .map((r) => r.label)
  assert.deepEqual(signals(), [])
  const event = {
    request: () => ({
      resourceType: () => 'document',
      isNavigationRequest: () => true,
    }),
    status: () => 200,
    url: () => {
      throw Error('URL must never be read')
    },
  }
  context.emit('response', { ...event, status: () => 403 })
  assert.deepEqual(signals(), [])
  context.emit('response', event)
  context.emit('response', event)
  assert.deepEqual(signals(), ['Browser loaded a page'])
  assert.throws(() => watcher.record('sensitive content'))
  context.emit('close')
  assert.equal(watcher.record('inspection'), false)
  assert.equal(context.listenerCount('response'), 0)
  monitorBrowser(context, dir)
  for (const method of ['POST', 'GET'])
    context.emit('response', {
      ...event,
      request: () => ({ resourceType: () => 'fetch', method: () => method }),
    })
  assert.deepEqual(signals(), [
    'Browser loaded a page',
    'Browser received application data',
  ])
  context.emit('close')
  const events = () =>
    db.prepare("select label,at from proof_activity where kind='capture'").all()
  writeFileSync(join(dir, 'not-image.txt'), 'private')
  writeFileSync(join(dir, 'empty.png'), '')
  symlinkSync(join(dir, 'not-image.txt'), join(dir, 'link.png'))
  writeFileSync(join(dir, 'sensitive-name.png'), 'fixture')
  for (let i = 0; i < 130 && !events().length; i++) await wait(100)
  assert.equal(events().length, 1)
  assert.equal(events()[0].label, '1 capture saved locally')
  assert.equal(
    scanCaptures(db, id, root, Math.floor(Date.now() / 1000) + 600),
    true,
  )
  assert.equal(events().length, 1)
  assert.equal(
    db.prepare('select note from proof_assignments').get().note,
    'Milestone',
  )
  db.exec("update proof_assignments set phase='finished'")
  assert.equal(scanCaptures(db, id, root), false)
  assert.throws(() => monitorBrowser(context, dir))
  console.log(
    'Automatic capture watcher, redaction, idle timestamps, isolation and closure passed',
  )
} finally {
  db.exec("update proof_assignments set phase='finished'")
  db.close()
  rmSync(root, { recursive: true, force: true })
}
