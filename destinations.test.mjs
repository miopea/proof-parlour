import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  chmodSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { destinations } from './workers/destinations.mjs'

test('local exports and opt-in connectors never replay or cross project boundaries', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pp-bind-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'proof.sqlite'),
    db = new DatabaseSync(path)
  t.after(() => db.close())
  const a = randomUUID(),
    assignments = [a],
    origin = 'https://sample.test'
  db.exec(
    'CREATE TABLE proof_members(group_id,investigation); CREATE TABLE proof_assignments(id,phase,mode);CREATE TABLE proof_requirements(assignment,destination);CREATE TABLE visitor_findings(id,key,seq,body,reference);CREATE TABLE investigations(id,scope,demo);CREATE TABLE observations(id,seq,route,language,viewport);CREATE TABLE report_reviews(id,key,version,snapshot)',
  )
  const insert = (name, ...params) =>
    db
      .prepare(
        'INSERT INTO ' +
          name +
          ' VALUES(' +
          params.map(() => '?').join(',') +
          ')',
      )
      .run(...params)
  insert('proof_members', a, 'm')
  insert('proof_assignments', a, 'finished', 'review')
  insert('proof_requirements', a, 'local')
  insert(
    'investigations',
    'm',
    JSON.stringify({ site: { origin, build: 'one' } }),
    0,
  )
  for (let n = 1; n <= 3; n++) {
    insert('observations', 'm', n, '/news', 'en', 'desktop')
    insert(
      'visitor_findings',
      'm',
      'k' + n,
      n,
      JSON.stringify({
        title: 'Issue ' + n,
        observed: 'Missing heading',
        expected: 'Heading',
        severity: 'medium',
        steps: n === 2 ? 'Code only. Inspect template' : 'Open news',
        raw: 'private source',
      }),
      null,
    )
  }
  let calls = 0
  const mock = async (url, opts) => {
    calls++
    assert.equal(opts.redirect, 'error')
    assert.ok(!opts.body.includes('private source'))
    if (calls === 1) {
      assert.equal(url, 'https://api.github.com/repos/example/test/issues')
      assert.deepEqual(JSON.parse(opts.body).labels, ['proof'])
      return Response.json({ number: 32 })
    }
    assert.equal(url, 'https://issues.example.org/api')
    assert.ok(opts.headers['Idempotency-Key'])
    if (calls === 2) return Response.json({ reference: 'TEST-2' })
    throw Error('lost response')
  }
  const run = (action, extra = {}) =>
    destinations(path, { action, assignments, ...extra }, mock)
  const initial = await run('list')
  assert.equal(initial.items.length, 3)
  assert.ok(initial.items[1].report.evidence.startsWith('Code only'))
  const ids = initial.items.map((i) => i.report.id)
  const preview = (...indices) =>
    run('preview', { ids: indices.map((i) => ids[i]) })
  await assert.rejects(preview(0))
  const dir = join(root, 'private')
  mkdirSync(dir)
  const file = join(dir, 'destination.json')
  const c = {
    version: 1,
    project: basename(root),
    origin,
    assignments,
    provider: 'github',
    repository: 'example/test',
    labels: ['proof'],
  }
  const save = (data) =>
    writeFileSync(file, JSON.stringify(data), { mode: 0o600 })
  save({ ...c, project: 'another' })
  await assert.rejects(preview(0))
  save({ ...c, origin: 'https://another.test' })
  await assert.rejects(preview(0))
  save(c)
  chmodSync(file, 0o644)
  await assert.rejects(preview(0))
  chmodSync(file, 0o600)
  await assert.rejects(preview(1))
  const old = await preview(0)
  const send = (approval, ...indices) =>
    run('send', { ids: indices.map((i) => ids[i]), approval, confirmed: true })
  await assert.rejects(send(old.approval, 0))
  writeFileSync(join(dir, 'destination.token'), randomUUID(), { mode: 0o600 })
  await assert.rejects(send(old.approval, 2))
  await assert.rejects(run('send', { ids: [ids[0]], approval: old.approval }))
  insert('report_reviews', 'm', 'k1', 1, JSON.stringify({ decision: 'draft' }))
  await assert.rejects(send(old.approval, 0))
  assert.equal(calls, 0)
  const current = await preview(0)
  assert.equal((await send(current.approval, 0)).results[0].reference, '32')
  await assert.rejects(send(current.approval, 0))
  await assert.rejects(preview(0))
  const { repository, labels, ...http } = c
  save({
    ...http,
    provider: 'http',
    codeOnly: true,
    endpoint: 'https://issues.example.org/api',
  })
  const result = await send((await preview(1, 2)).approval, 1, 2)
  assert.equal(result.results[0].reference, 'TEST-2')
  assert.ok(result.results[1].uncertain)
  await assert.rejects(preview(2))
  assert.equal(calls, 3)
})
