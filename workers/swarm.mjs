import { DatabaseSync } from 'node:sqlite'
import { readFileSync, realpathSync, statSync, existsSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { policy } from './policy.mjs'
import { credential, held, secret } from './integrations.mjs'

const hash = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex')
const identity = z.string().regex(/^[a-zA-Z0-9._:-]{1,128}$/)
const hex = z.string().regex(/^[a-f0-9]{64}$/)
const input = z.strictObject({
  action: z.enum(['list', 'preview', 'send', 'sync', 'revise']),
  passes: z.array(z.uuid()).min(1).max(40).optional(),
  revision: z
    .strictObject({
      id: hex,
      expected: hex,
      decision: z.enum(['save', 'dismiss', 'restore']),
      title: z.string().trim().min(1).max(240).optional(),
      description: z.string().trim().min(1).max(8000).optional(),
    })
    .optional(),
  assignment: z.string().uuid(),
  app: identity.optional(),
  ids: z.array(hex).min(1).max(100).optional(),
  approval: z.string().uuid().optional(),
})
const settings = z.object({
  endpoint: z.string().url(),
  integration: identity,
  token: z.string().min(32).optional(),
  credential: credential.optional(),
  targets: z.array(
    z.object({
      app: identity,
      label: z.string(),
      projects: z.array(identity),
      board: z.string().url().optional(),
    }),
  ),
})
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const normalize = (t) =>
  t
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
// Index once per board. Count shared words only for candidate pairs.
function matchesFor(rows) {
  const words = new Map(),
    index = new Map(),
    titles = new Map()
  for (const r of rows) {
    const name = normalize(r.title)
    if (!titles.has(name)) titles.set(name, [])
    titles.get(name).push(r)
    const terms = new Set(name.split(' ').filter((w) => w.length > 3))
    words.set(r, terms)
    for (const term of terms) {
      if (!index.has(term)) index.set(term, [])
      index.get(term).push(r)
    }
  }
  return (r) => {
    const hits = new Map(),
      terms = words.get(r)
    for (const word of terms)
      for (const other of index.get(word)) {
        if (other !== r) hits.set(other, (hits.get(other) || 0) + 1)
      }
    const related = new Set()
    for (const other of titles.get(normalize(r.title)))
      if (other !== r && !other.history) related.add(other.title)
    for (const [other, n] of hits)
      if (
        n >= 2 &&
        n >= Math.min(terms.size, words.get(other).size) * 0.55 &&
        (!other.history || other.k !== r.k)
      )
        related.add(other.title)
    return [...related]
  }
}
async function request(c, method, params) {
  const res = await fetch(c.endpoint, {
    method: 'POST',
    signal: AbortSignal.timeout(7500),
    redirect: 'error',
    headers: {
      authorization: 'Bearer ' + c.token,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params,
    }),
  })
  if ([401, 403].includes(res.status))
    throw Object.assign(Error('Refused'), { refused: true })
  if (!res.ok) throw Error('Unavailable')
  return (await res.json()).result
}
async function call(c, name, args) {
  const data = (await request(c, 'tools/call', { name, arguments: args }))
    ?.structuredContent
  if (!data?.ok) throw Error('No receipt')
  return data
}
function readRows(db, assignment) {
  return db
    .prepare(
      `SELECT f.id,f.key,f.seq,f.body,o.viewport,o.language,i.scope,i.state,r.version,r.snapshot
 FROM proof_members m JOIN proof_assignments a ON a.id=m.group_id JOIN proof_requirements p ON p.assignment=a.id
 JOIN investigations i ON i.id=m.investigation JOIN visitor_findings f ON f.id=i.id
 JOIN observations o ON o.id=f.id AND o.seq=f.seq LEFT JOIN report_reviews r ON r.id=f.id AND r.key=f.key
 WHERE a.id=? AND a.phase IN ('limited','finished') AND p.destination IN ('local','swarm')
 AND i.demo=0 AND f.reference IS NULL ORDER BY m.rowid,f.seq,f.key`,
    )
    .all(assignment)
    .flatMap((row) => {
      const s = JSON.parse(row.snapshot || '{}'),
        scope = JSON.parse(row.scope)
      if (s.decision && !['pending', 'draft', 'approved'].includes(s.decision))
        return []
      const d = s.draft ?? JSON.parse(row.body)
      const id = hash([row.id, row.key]),
        build = scope.site.build
      const title = d.title.trim()
      const description = [
        'Percy (Proof Parlour)',
        d.kind +
          ' · ' +
          d.severity +
          ' severity · ' +
          d.confidence +
          ' confidence',
        'Build ' +
          build +
          ' · ' +
          (row.state === 'imported' ? 'Imported evidence' : scope.persona) +
          ' · ' +
          row.viewport +
          ' ' +
          row.language,
        '',
        'Observed',
        d.observed,
        '',
        'Expected',
        d.expected,
        '',
        'Reproduce',
        d.steps,
        '',
        'Local evidence · ' + row.id + ' · observation ' + row.seq,
      ].join('\n')
      const priority = {
        critical: 'urgent',
        high: 'high',
        medium: 'normal',
        low: 'low',
      }[d.severity]
      const blocked =
        Buffer.byteLength(title) > 240 ||
        !normalize(title) ||
        !priority ||
        /\bBearer\s+\S+|(?:password|cookie|token|secret)\s*[:=]\s*\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(
          title + ' ' + description,
        )
      return [
        {
          id,
          title,
          description,
          priority,
          severity: d.severity,
          assignment,
          version: row.version ?? 0,
          site: scope.site.origin,
          blocked,
        },
      ]
    })
}
function connection(file) {
  check(
    realpathSync(file) === file && !(statSync(file).mode & 0o077),
    'Protect Swarm settings',
  )
  const c = settings.parse(JSON.parse(readFileSync(file, 'utf8')))
  const u = new URL(c.endpoint)
  check(
    u.protocol === 'https:' ||
      (u.protocol === 'http:' &&
        ['127.0.0.1', 'localhost'].includes(u.hostname)),
    'Require HTTPS or loopback',
  )
  check(!c.token !== !c.credential, 'Give Swarm one token or one credential')
  return { ...c, host: u.host }
}
const settingsFile = (path) =>
  join(dirname(dirname(dirname(path))), 'swarm.json')
export function swarmStatus(path) {
  const file = settingsFile(path)
  if (!existsSync(file)) return
  try {
    const c = connection(file)
    const targets = c.targets.filter((t) =>
      t.projects.includes(basename(dirname(path))),
    )
    if (!targets.length) return
    let ready = !!c.token
    try {
      ready ||= !!secret(c.credential, dirname(file))
    } catch {}
    return {
      label: targets.map((t) => t.label).join(', ') + ' · ' + c.host,
      credential: ready,
    }
  } catch {
    return { error: true }
  }
}
// Lists what the connection may do. It creates and reads no tasks.
export async function checkSwarm(path) {
  const file = settingsFile(path),
    c = connection(file)
  c.token ??= secret(c.credential, dirname(file))
  try {
    const names = (await request(c, 'tools/list', {}))?.tools?.map(
      (t) => t.name,
    )
    return ['ops_submit_ticket', 'ops_ticket_progress'].every((n) =>
      names?.includes(n),
    )
      ? {
          ok: true,
          message: 'Swarm accepted the token for drafts and their progress.',
        }
      : {
          ok: false,
          message: 'This token does not allow drafts and their progress.',
        }
  } catch (e) {
    if (e.refused) return { ok: false, message: 'Swarm refused this token.' }
    throw e
  }
}
export function configuredTargets(home, allowed) {
  const file = settingsFile(home)
  if (!existsSync(file)) return {}
  const c = connection(file)
  return Object.fromEntries(
    allowed
      .map((key) => [
        key,
        c.targets.filter((t) => t.projects.includes(key)).map((t) => t.label),
      ])
      .filter(([, labels]) => labels.length),
  )
}
export function configuredProjects(home, allowed) {
  return Object.keys(configuredTargets(home, allowed))
}

export async function swarm(path, raw, source) {
  process.umask(0o077)
  const x = input.parse(raw)
  check(realpathSync(path) === path, 'Invalid project')
  const project = basename(dirname(path)),
    base = dirname(dirname(dirname(path)))
  if (
    basename(dirname(dirname(path))) !== 'projects' ||
    basename(path) !== 'proof.sqlite'
  ) {
    if (x.action === 'list') return { targets: [], items: [] }
    throw Error('Select an installed project')
  }
  const file = join(base, 'swarm.json')
  const unavailable = { targets: [], items: [] }
  if (!existsSync(file) && x.action === 'list') return unavailable
  const c = connection(file)
  const off = held(path, 'swarm')
  const targets = c.targets
    .filter((t) => t.projects.includes(project))
    .map(({ app, label, board }) => ({
      app,
      label,
      board: board?.startsWith('https://') ? board : undefined,
    }))
  if (!targets.length && x.action === 'list') return unavailable
  const target = targets.find((t) => t.app === (x.app ?? targets[0]?.app))
  check(target, 'Workspace not enabled')
  const app = target.app
  const db = new DatabaseSync(path, { readOnly: true, timeout: 3000 })
  const ledger = new DatabaseSync(join(base, 'swarm-receipts.sqlite'), {
    timeout: 5000,
  })
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    ledger.exec(`CREATE TABLE IF NOT EXISTS submissions(k TEXT PRIMARY KEY,title TEXT,payload TEXT,task TEXT,status TEXT,at INTEGER,source TEXT);
 CREATE TABLE IF NOT EXISTS approvals(token TEXT PRIMARY KEY,digest TEXT,expires INTEGER,source TEXT);
 CREATE TABLE IF NOT EXISTS links(id TEXT,channel TEXT,k TEXT,PRIMARY KEY(id,channel)); DELETE FROM approvals WHERE expires<unixepoch();`)
    const sql = (q) => ledger.prepare(q)
    const channel = hash([c.endpoint, c.integration, app])
    const get = (k) => sql('SELECT * FROM submissions WHERE k=?').get(k)
    const order = ['critical', 'high', 'medium', 'low']
    ledger.exec(
      'CREATE TABLE IF NOT EXISTS local_reviews(channel TEXT,id TEXT,version INTEGER,original TEXT,title TEXT,description TEXT,dismissed INTEGER,PRIMARY KEY(channel,id))',
    )
    const passes = x.passes ?? [x.assignment]
    check(
      passes[0] === x.assignment && new Set(passes).size === passes.length,
      'Start with the original proof',
    )
    if (passes.length > 1) {
      const proof = db.prepare(
        "select json_extract(snapshot,'$.followUpOf') parent,json_extract(snapshot,'$.scope.build') build from proof_quality where assignment=?",
      )
      const root = proof.get(x.assignment)
      check(
        root?.build &&
          !root.parent &&
          passes.slice(1).every((id) => {
            const child = proof.get(id)
            return child?.parent === x.assignment && child.build === root.build
          }),
        'Select linked passes of the same build',
      )
    }
    const local = sql('SELECT * FROM local_reviews WHERE channel=? AND id=?')
    const { allows } = policy(path)
    const rows = passes
      .flatMap((id) => readRows(db, id))
      .map((r) => {
        const saved = local.get(channel, r.id)
        const original = hash([r.version, r.title, r.description])
        const modified = saved?.original === original
        const title = modified ? saved.title : r.title,
          description = modified ? saved.description : r.description
        return {
          ...r,
          original,
          revision: hash([original, saved?.version]),
          title,
          description,
          dismissed: modified && !!saved.dismissed,
          blocked:
            r.blocked ||
            !allows(r.site, 'swarm') ||
            (modified && !!saved.dismissed),
        }
      })
      .sort((a, b) => order.indexOf(a.severity) - order.indexOf(b.severity))
    const previous = sql(
      'SELECT DISTINCT title,k FROM submissions JOIN links USING(k) WHERE channel=?',
    )
      .all(channel)
      .map((r) => ({ ...r, history: true }))
    const similar = matchesFor([...rows, ...previous])
    const items = rows.map((r) => {
      const k =
        sql('SELECT k FROM links WHERE id=? AND channel=?').get(r.id, channel)
          ?.k ?? hash([channel, normalize(r.title)])
      const prior = get(k)
      const args = {
        integration_id: c.integration,
        app_id: app,
        conversation_id: r.assignment,
        request_id: k,
        title: r.title,
        description: r.description,
        priority: r.priority,
      }
      r.k = k
      const matches = similar(r)
      const retry =
        prior && !prior.task && prior.payload === JSON.stringify(args)
      return {
        ...r,
        locked: !!prior,
        k,
        args,
        similar: matches.slice(0, 5),
        similarCount: matches.length,
        matched: !!prior && prior.payload !== JSON.stringify(args),
        task: prior?.task,
        status: JSON.parse(prior?.status ?? 'null'),
        retry: !!retry,
        blocked: r.blocked || !!(prior && !retry),
      }
    })
    if (x.action === 'list')
      return {
        targets,
        app,
        host: c.host,
        off: off || undefined,
        items: items.map(({ args, original, ...item }) => ({
          ...item,
          blocked: item.blocked || !!off,
          retry: item.retry && !off,
        })),
      }
    check(!off, off + ' Nothing sent.')
    if (x.action === 'revise') {
      const edit = x.revision
      const r = items.find((i) => i.id === edit?.id)
      check(
        r && !r.locked && edit.expected === r.revision,
        'Refresh this draft before changing it',
      )
      const title = edit.decision === 'save' ? edit.title : r.title,
        description =
          edit.decision === 'save' ? edit.description : r.description
      check(title && description, 'Provide a title and description')
      if (edit.decision === 'save')
        check(
          !r.blocked &&
            Buffer.byteLength(title) <= 240 &&
            normalize(title) &&
            description.startsWith('Percy (Proof Parlour)') &&
            !/\bBearer\s+\S+|(?:password|cookie|token|secret)\s*[:=]\s*\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i.test(
              title + ' ' + description,
            ),
          'Check private details, title length and attribution',
        )
      ledger.exec('BEGIN IMMEDIATE')
      try {
        const current = local.get(channel, r.id)
        check(
          !get(r.k) &&
            !get(hash([channel, normalize(title)])) &&
            !sql('SELECT 1 FROM links WHERE channel=? AND id=?').get(
              channel,
              r.id,
            ) &&
            hash([r.original, current?.version]) === edit.expected,
          'Refresh receipts before editing',
        )
        sql('INSERT OR REPLACE INTO local_reviews VALUES(?,?,?,?,?,?,?)').run(
          channel,
          r.id,
          (current?.version ?? 0) + 1,
          r.original,
          title,
          description,
          Number(edit.decision === 'dismiss'),
        )
        ledger.exec('COMMIT')
        return { sent: false }
      } catch (e) {
        ledger.exec('ROLLBACK')
        throw e
      }
    }
    const selected = x.ids?.map((id) => items.find((r) => r.id === id))
    check(
      selected?.every(Boolean) &&
        new Set(selected.map((r) => r.k)).size === selected.length,
      'Select distinct findings',
    )
    const digest = hash([
      channel,
      project,
      x.assignment,
      selected.map((r) => [r.id, r.version, r.revision, r.args]),
    ])
    if (x.action !== 'preview')
      c.token ??= secret(c.credential, dirname(file))
    if (x.action === 'sync') {
      check(
        selected.every((r) => r.task),
        'Missing receipt',
      )
      const failed = []
      for (const r of selected) {
        try {
          const { integration_id, app_id, request_id } = r.args
          const { progress: p } = await call(c, 'ops_ticket_progress', {
            integration_id,
            app_id,
            request_id,
          })
          check(p.task_id === r.task, 'Mismatched receipt')
          const status = {
            state: p.state,
            truncated: p.deployments.truncated,
            unverifiable: p.closed_unverifiable,
            closedOnEvidence: p.closed_on_evidence,
            updated: Date.now(),
            deployments: p.deployments.records.map((d) => ({
              environment: d.environment,
              reference: d.reference,
              whole: d.delivers_whole_task,
            })),
          }
          sql('UPDATE submissions SET status=? WHERE k=?').run(
            JSON.stringify(status),
            r.k,
          )
        } catch {
          failed.push(r.id)
        }
      }
      return { failed }
    }
    check(
      selected.every((r) => allows(r.site, 'swarm')),
      'This organization does not send reports for this site to Swarm',
    )
    check(
      selected.every((r) => !r.blocked),
      'Review conflicts or private text',
    )
    if (x.action === 'preview') {
      const approval = randomUUID()
      sql('INSERT INTO approvals VALUES(?,?,unixepoch()+900,?)').run(
        approval,
        digest,
        source,
      )
      return { approval, app, host: c.host, items: selected.map((r) => r.args) }
    }
    ledger.exec('BEGIN IMMEDIATE')
    try {
      check(
        sql(
          'DELETE FROM approvals WHERE token=? AND digest=? AND expires>=unixepoch() AND source=?',
        ).run(x.approval ?? '', digest, source).changes === 1,
        'Preview expired or changed',
      )
      for (const r of selected) {
        check(
          hash([r.original, local.get(channel, r.id)?.version]) === r.revision,
          'Draft changed. Preview again.',
        )
        const payload = JSON.stringify(r.args)
        sql(
          'INSERT OR IGNORE INTO submissions VALUES(?,?,?,NULL,NULL,unixepoch(),?)',
        ).run(r.k, r.title, payload, source)
        const existing = get(r.k)
        check(
          existing.payload === payload && !existing.task,
          'Already submitted',
        )
        sql('INSERT OR IGNORE INTO links VALUES(?,?,?)').run(r.id, channel, r.k)
        check(
          sql('SELECT k FROM links WHERE id=? AND channel=?').get(r.id, channel)
            .k === r.k,
          'Concurrent review',
        )
      }
      ledger.exec('COMMIT')
    } catch (e) {
      ledger.exec('ROLLBACK')
      throw e
    }
    const receipts = [],
      failed = []
    for (const r of selected) {
      try {
        const { ticket } = await call(c, 'ops_submit_ticket', r.args)
        const task = identity.parse(ticket.task_id)
        sql('UPDATE submissions SET task=? WHERE k=?').run(task, r.k)
        receipts.push({ id: r.id, task })
      } catch {
        failed.push(r.id)
      }
    }
    return { receipts, failed }
  } finally {
    ledger.close()
    db.close()
  }
}
