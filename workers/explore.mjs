import { policy, organization, TOOL, TOOL_NAME } from './policy.mjs'
// Private, short-lived browser owned by one approved CLI session.
import { z } from 'zod'
import { parse } from 'yaml'
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, mkdirSync, writeFileSync, statSync } from 'node:fs'
import { dirname, resolve, join, isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'
import { connect, createServer } from 'node:net'
import { once } from 'node:events'
import { brief } from './marsh.mjs'
import { deliver } from './staff.mjs'
import { requireEnabled, useNames } from './integrations.mjs'
import { problem } from './problem.mjs'

process.umask(0o077)
const prefixes = z
  .array(z.string().regex(/^\/(?:[A-Za-z0-9_-]+\/)+$/))
  .max(8)
  .default([])
// One development port on this machine. preview() limits it to adapter sessions.
const localSite = z.strictObject({
  build: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
  origin: z
    .string()
    .regex(/^http:\/\/(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/)
    .refine((o) => URL.canParse(o) && new URL(o).origin === o),
})
async function parseScope(input) {
  const { publicationOrigin, publicationPath } =
    await import('../publication.ts')
  return z
    .strictObject({
      site: z.union([publicationOrigin, localSite]),
      environment: z
        .enum(['disposable', 'staging', 'production'])
        .default('production'),
      engine: z.enum(['chromium', 'firefox', 'webkit']).optional(),
      publicStatic: z.boolean().optional(),
      publicData: z.array(publicationPath).max(50).optional(),
      synthetic: z.boolean().default(false),
      independent: z.boolean().default(false),
      workflows: z.array(z.string().trim().min(3).max(150)).max(24).default([]),
      measure: z.boolean().default(false),
      screens: z
        .array(z.enum(['desktop', 'phone', 'tablet', 'landscape']))
        .max(4)
        .default([]),
      journeys: z
        .array(
          z.strictObject({
            name: z.string().trim().min(3).max(120),
            from: publicationPath,
            to: publicationPath,
            viewport: z.enum(['desktop', 'phone', 'tablet', 'landscape']),
            result: z.string().trim().min(2).max(150),
          }),
        )
        .max(40)
        .default([]),
      writePaths: z
        .array(
          z.strictObject({
            method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']),
            path: z.string().regex(/^\/[a-zA-Z0-9_/-]+$/),
          }),
        )
        .max(50)
        .default([]),
      persona: z.enum(['visitor', 'member', 'nonmember']).default('visitor'),
      staticPrefixes: prefixes,
      apiPrefixes: prefixes,
      goal: z.string().trim().min(3).max(300),
      paths: z.array(publicationPath).min(1).max(40),
      assets: z.array(publicationPath).max(100).default([]),
      viewport: z
        .enum(['desktop', 'phone', 'landscape', 'tablet'])
        .default('desktop'),
      reviews: z
        .array(z.enum(['editorial', 'visual', 'keyboard', 'journey']))
        .min(1)
        .max(4)
        .default(['editorial', 'visual', 'keyboard', 'journey']),
      requests: z.number().int().positive().max(160).default(30),
      minutes: z.number().int().positive().max(90).default(20),
      actions: z.number().int().positive().max(500).default(100),
      interactive: z.boolean().default(false),
      destination: z.enum(['local', TOOL]).default('local'),
    })
    .parse(input)
}
const sample = {
  site: { origin: 'https://library.test', build: 'practice-1' },
  goal: 'Read the trail guide, inspect the illustration and find opening times.',
  paths: ['/', '/hours'],
  interactive: true,
}
const sha = (s) => createHash('sha256').update(s).digest('hex')
const dbPath = resolve(process.env.PROOF_DB)
const db = new DatabaseSync(dbPath)
db.exec('PRAGMA busy_timeout=5000')
const query = (s) => db.prepare(s)
const dir = (id) => join(dirname(dbPath), 'private', 'investigations', id)
const socket = (id) => '/tmp/parlour-' + sha(dbPath + id).slice(0, 36) + '.sock'
const now = () => Math.floor(Date.now() / 1000)
const row = (id) =>
  query('SELECT * FROM investigations WHERE id=?').get(z.uuid().parse(id))
function check(ok, msg) {
  if (!ok) throw Error(msg)
}
const coverageQuery = readFileSync(
  new URL('./coverage.sql', import.meta.url),
  'utf8',
)
const accessMessage =
  'Access blocked. Identity unverified or access denied. Stop this role, check sign-in and permissions, then start a fresh approved session.'
function blockAccess(id) {
  query('INSERT OR IGNORE INTO proof_blocks VALUES(?,?)').run(id, accessMessage)
}
// Why this proof cannot finish as complete or as limited. Brief and finish both use it.
function finishing(id, state, checks, coverage, accessBlock) {
  const gaps = checks
    .filter((x) => !['clear', 'independent', 'candidate'].includes(x.outcome))
    .map(
      (x) =>
        `${x.stage} on ${x.route} (${x.viewport}, ${x.lastSeq === null ? 'not visited' : 'observation ' + x.lastSeq}) is ${x.outcome}`,
    )
  if (gaps.length > 20)
    gaps.push(`${gaps.splice(20).length} more checks not listed here`)
  const reviewed = coverage.clear + coverage.independent + coverage.candidate
  const requests = query(
    'SELECT seq,blocked FROM observations WHERE id=? AND blocked>0 ORDER BY seq LIMIT 6',
  ).all(id)
  const verified =
    coverage.independent > 0 && !coverage.clear && !coverage.candidate
  if (accessBlock) gaps.unshift(accessBlock)
  if (state !== 'closed')
    gaps.unshift(
      state === 'running'
        ? 'The browser is still open'
        : `The browser session ended as ${state} instead of being closed`,
    )
  const reasons = [...gaps]
  if (requests.length && !verified)
    reasons.push(
      'The browser blocked requests at observation ' +
        requests.map((x) => x.seq).join(', '),
    )
  if (!reviewed) reasons.push('No check has been reviewed')
  const kind = !reasons.length
    ? 'complete'
    : reviewed
      ? 'limited' + (gaps.length ? ' --accept-gaps' : '')
      : 'follow-up'
  return {
    complete: !reasons.length,
    reasons,
    gaps,
    next:
      (state === 'running' ? `explore ${id} close, then ` : '') +
      `explore ${id} finish ${kind} "NOTE"`,
  }
}
function progress(id) {
  const checks = query(coverageQuery).all(id)
  const coverage = {
    clear: 0,
    partial: 0,
    independent: 0,
    candidate: 0,
    blocked: 0,
    excluded: 0,
    unreviewed: 0,
  }
  for (const item of checks) coverage[item.outcome]++
  const log = query(
    'SELECT kind,note,at FROM proof_log WHERE id=? ORDER BY rowid DESC LIMIT 20',
  ).all(id)
  const conclusion = query(
    "SELECT kind,note,at FROM proof_log WHERE id=? AND kind!='progress' ORDER BY rowid DESC LIMIT 1",
  ).get(id)
  const accessBlock = query('SELECT reason FROM proof_blocks WHERE id=?').get(
    id,
  )?.reason
  return {
    coverage,
    accessBlock,
    finishing: () =>
      finishing(id, row(id).state, checks, coverage, accessBlock),
    log,
    conclusion: conclusion || null,
    completion: conclusion?.kind || 'incomplete',
    outstanding: checks.filter((x) =>
      ['unreviewed', 'partial', 'blocked'].includes(x.outcome),
    ),
  }
}
function stdin() {
  const raw = readFileSync(0, 'utf8')
  check(raw.length <= 16777216, 'Input too large')
  if (raw.length > 262144)
    check(
      [
        'publication-discover',
        'publication-plan',
        'publication-start',
        'resume-plan',
        'resume',
      ].includes(JSON.parse(raw).action),
      'Input too large',
    )
  return JSON.parse(raw)
}
async function preview(file) {
  const exercise = ['marsh-19', 'marsh-42', 'trial-64', 'trial-27'].includes(
    file,
  )
  const demo = file === 'sample' || exercise
  if (!demo)
    check(
      statSync(file).isFile() && statSync(file).size <= 32768,
      'Manifest too large',
    )
  const scope = await parseScope(
    demo
      ? exercise
        ? brief(file)
        : sample
      : parse(readFileSync(file, 'utf8'), {
          maxAliasCount: 0,
          logLevel: 'error',
        }),
  )
  check(
    new Set(scope.reviews).size === scope.reviews.length,
    'Repeated review stage',
  )
  scope.screens = [...new Set([scope.viewport, ...scope.screens])]
  check(
    new Set(scope.journeys.map((j) => j.name)).size === scope.journeys.length &&
      scope.journeys.every(
        (j) =>
          scope.paths.includes(j.from) &&
          scope.paths.includes(j.to) &&
          scope.screens.includes(j.viewport) &&
          scope.reviews.includes('journey') &&
          !j.name.includes('playwright:'),
      ),
    'Give every journey a unique name, approved paths and planned screen',
  )
  check(
    !scope.reviews.includes('journey') ||
      scope.workflows.every((w) => scope.journeys.some((j) => j.name === w)),
    'Define a journey with an observable result for each workflow',
  )
  check(new Set(scope.paths).size === scope.paths.length, 'Repeated route')
  check(
    !scope.assets.some((p) => scope.paths.includes(p)),
    'Assets must be separate from pages',
  )
  check(demo || !scope.site.origin.endsWith('.test'), 'Use sample for practice')
  check(
    policy(dbPath).allows(scope.site.origin, scope.destination),
    'This destination is unavailable for the site',
  )
  requireEnabled(dbPath, scope.destination)
  check(
    !scope.site.origin.startsWith('http:') ||
      (scope.persona !== 'visitor' && scope.destination === 'local'),
    'A local address requires a scoped test adapter and a local destination',
  )
  check(
    !scope.apiPrefixes.length || scope.site.origin.startsWith('http:'),
    'API prefixes require a local address',
  )
  const disposable = scope.environment === 'disposable'
  check(
    disposable === scope.synthetic,
    'Use synthetic data only in an explicitly disposable environment',
  )
  check(
    !disposable ||
      (scope.site.origin.startsWith('http:') &&
        scope.destination === 'local' &&
        scope.persona !== 'visitor' &&
        !demo),
    'Disposable sessions require a loopback fixture and local evidence',
  )
  check(
    !scope.independent || (!demo && scope.persona !== 'visitor'),
    'Independent evidence needs a verified adapter session',
  )
  check(
    !scope.workflows.length ||
      (scope.interactive && scope.persona !== 'visitor' && scope.independent),
    'Name workflows only for an approved interactive independent session',
  )
  check(
    !scope.writePaths.length ||
      (disposable &&
        scope.workflows.length &&
        scope.writePaths.every((w) =>
          scope.apiPrefixes.some((prefix) => w.path.startsWith(prefix)),
        )),
    'Managed writes require explicitly scoped API paths and workflows',
  )
  if (scope.publicData?.length || scope.publicStatic)
    check(
      scope.persona === 'visitor' &&
        !demo &&
        scope.site.origin.startsWith('https:') &&
        (!scope.publicData?.length || scope.interactive),
      'Use explicit interactive public routes for data reads',
    )
  if (scope.persona !== 'visitor') {
    const plugin = process.env.PROOF_VISITOR_ADAPTER
    check(
      plugin && isAbsolute(plugin) && scope.minutes <= 25,
      'Select a trusted test adapter and limit the run to 25 minutes',
    )
    const source = readFileSync(plugin)
    scope.adapterDigest = sha(source)
    const adapter = await import(pathToFileURL(plugin).href)
    check(
      typeof adapter.approve === 'function' &&
        (await adapter.approve(scope)) === true,
      'Adapter refused the proposed scope',
    )
    check(
      !scope.writePaths.length ||
        (typeof adapter.approveWrites === 'function' &&
          (await adapter.approveWrites(scope)) === true),
      'This adapter has no permission to write. Use independent fixtures for approved workflows.',
    )
  } else
    check(
      !scope.staticPrefixes.length ||
        (scope.publicStatic &&
          !demo &&
          scope.staticPrefixes.every((prefix) => prefix === '/_next/static/')),
      'Public static assets require an explicitly approved /_next/static/ prefix',
    )
  const plan = {
    scope,
    demo,
    persona: scope.persona,
    method: scope.writePaths.length ? 'GET + listed API writes' : 'GET',
    redirects: 0,
    submissions: scope.writePaths.length ? 'Listed API writes only' : 0,
    project: sha(dbPath),
  }
  return { ...plan, approval: sha(JSON.stringify(plan)) }
}
function summary(id) {
  const r = row(id)
  check(r, 'Unknown proof')
  const scope = JSON.parse(r.scope)
  const actions = query(
    'SELECT seq,action,route,viewport,language,focus,blocked,picture,at,detail FROM observations WHERE id=? ORDER BY seq',
  ).all(id)
  for (const action of actions) action.detail = JSON.parse(action.detail)
  const decisions = query(
    'SELECT seq,stage,outcome,note,refs FROM inspections LEFT JOIN review_evidence USING(id,seq,stage) WHERE id=? ORDER BY seq,stage',
  ).all(id)
  for (const d of decisions) d.refs = JSON.parse(d.refs || '[]')
  const findings = query(
    'SELECT seq,key,body,reference FROM visitor_findings WHERE id=?',
  )
    .all(id)
    .map((f) => ({ ...f, body: JSON.parse(f.body) }))
  return {
    id,
    state: r.state,
    scope,
    actions,
    decisions,
    corrections: query(
      "select 1 from sqlite_master where type='table' and name='review_corrections'",
    ).get()
      ? query(
          'select seq,stage,original,reason,at from review_corrections where id=?',
        ).all(id)
      : [],
    ...progress(id),
    findings,
    requests: r.requests,
    expires: r.expires,
  }
}
async function serve(id) {
  const r = row(id),
    scope = JSON.parse(r.scope)
  const spend = () =>
    query(
      "UPDATE investigations SET requests=requests+1 WHERE id=? AND requests<? AND expires>unixepoch() AND state='running'",
    ).run(id, scope.requests).changes === 1
  const { openBrowser } = await import('./visitor.mjs')
  let adapter
  if (scope.persona !== 'visitor') {
    const file = process.env.PROOF_VISITOR_ADAPTER
    check(
      file &&
        isAbsolute(file) &&
        sha(readFileSync(file)) === scope.adapterDigest,
      'Test adapter changed',
    )
    adapter = await import(pathToFileURL(file).href)
    check((await adapter.approve(scope)) === true, 'Unapproved origin or scope')
  }
  const browser = await openBrowser(scope, !!r.demo, spend, adapter, () =>
    blockAccess(id),
  )
  const server = createServer()
  let busy = false,
    stopped = false
  async function stop(state) {
    if (stopped) return
    stopped = true
    query(
      "UPDATE investigations SET state=? WHERE id=? AND state='running'",
    ).run(state, id)
    server.close()
    await browser.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => void stop('interrupted'))
  const deadline = setTimeout(
    () => void stop('expired'),
    Math.max(1, r.expires * 1000 - Date.now()),
  )
  deadline.unref()
  const heartbeat = setInterval(() => {
    if (now() >= r.expires) void stop('expired')
    else
      query('UPDATE investigations SET heartbeat=unixepoch() WHERE id=?').run(
        id,
      )
  }, 3000)
  heartbeat.unref()
  let step = 0
  async function perform(args) {
    const [op, ...params] = args
    if (['shot', 'click', 'follow', 'measure'].includes(op) && params.length)
      check(/^[1-9][0-9]{0,2}$/.test(params[0]), 'Use a control number')
    if (op === 'close') return { closed: true }
    check(now() < r.expires && step < scope.actions, 'Scope exhausted')
    const seq = ++step
    const out = await browser.act(op, params)
    check(!browser.denied(), accessMessage)
    check(now() < r.expires, 'Scope expired')
    const picture = out.png ? seq + '.png' : null
    if (picture) writeFileSync(join(dir(id), picture), out.png, { flag: 'wx' })
    delete out.png
    query(
      'INSERT INTO observations(id,seq,action,route,viewport,language,focus,blocked,picture,at,detail) VALUES(?,?,?,?,?,?,?,?,?,unixepoch(),?)',
    ).run(
      id,
      seq,
      op,
      out.route,
      out.viewport,
      out.language,
      out.focus,
      out.blocked,
      picture,
      JSON.stringify({
        input: [
          'key',
          'click',
          'follow',
          'viewport',
          'scroll',
          'shot',
        ].includes(op)
          ? params[0]
          : undefined,
        dimensions: out.dimensions,
        persona: scope.persona,
        identityVerified: out.identityVerified,
        engine: out.engine,
        contentWithheld: out.contentWithheld,
        pageState: out.pageState,
        metrics: out.metrics,
        journeys: out.journeys,
        destinationReached: out.destinationReached,
        checks: out.checks,
        scroll: out.scroll,
        digest: out.digest,
        start: out.start,
        next: out.next,
        total: out.total,
        control: op === 'shot' ? params[0] : undefined,
      }),
    )
    return {
      id,
      seq,
      ...out,
      picture: picture ? join(dir(id), picture) : null,
      actionsLeft: scope.actions - step,
      requestsLeft: scope.requests - row(id).requests,
    }
  }
  server.on('connection', (s) => {
    s.on('error', () => {})
    s.setTimeout(25000, () => s.destroy())
    let buf = ''
    s.on('data', async (b) => {
      buf += b
      if (buf.length > 4096) return s.destroy()
      if (!buf.includes('\n')) return
      s.pause()
      if (busy) return s.end(JSON.stringify({ error: 'Browser busy' }))
      busy = true
      try {
        const args = JSON.parse(buf)
        const answer = await perform(args)
        s.end(JSON.stringify(answer))
        if (answer.closed) await stop('closed')
      } catch (error) {
        s.end(
          JSON.stringify({
            error:
              error?.message === 'Private content withheld'
                ? 'Signed-in text and images are withheld. Use inspect for structural checks or an approved disposable fixture.'
                : browser.denied()
                  ? accessMessage
                  : 'Action unavailable or outside scope. Inspect current state before retrying.',
          }),
        )
      } finally {
        busy = false
      }
    })
  })
  server.listen(socket(id))
  await once(server, 'listening')
  process.send({ ready: true })
  process.disconnect()
}
async function call(id, args) {
  const s = connect(socket(id))
  s.setTimeout(30000, () => s.destroy(Error('Browser timeout')))
  s.write(JSON.stringify(args) + '\n')
  let data = ''
  for await (const b of s) data += b
  const out = JSON.parse(data)
  check(!out.error, out.error)
  return out
}
// Local evidence from approved tools outside the managed browser. Never
// navigate, dereference a file, infer a pass or authorize external delivery.
function importEvidence() {
  const label = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/)
  const text = z
    .string()
    .trim()
    .min(3)
    .max(600)
    .refine((s) => !s.includes('\0'))
  const packet = z
    .strictObject({
      assignment: z.uuid().optional(),
      tool: z.enum(['playwright', 'cli', 'manual']),
      target: label,
      build: label,
      goal: text.max(300),
      limitations: text,
      items: z
        .array(
          z.strictObject({
            corroborates: z
              .strictObject({
                id: z.uuid(),
                key: z.string().regex(/^[a-f0-9]{64}$/),
              })
              .optional(),
            language: z
              .string()
              .regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/)
              .optional(),
            route: z.string().regex(/^\/(?!\/)[a-zA-Z0-9_/#.-]{0,200}$/),
            viewport: z.enum([
              'desktop',
              'phone',
              'tablet',
              'landscape',
              'terminal',
            ]),
            stage: z.enum(['visual', 'keyboard', 'editorial', 'journey']),
            reference: label,
            finding: z.record(z.string(), z.unknown()),
          }),
        )
        .min(1)
        .max(100),
    })
    .parse(stdin())
  if (packet.assignment) {
    const planned = query(
      "SELECT json_extract(snapshot,'$.scope.build') build FROM proof_quality WHERE assignment=?",
    ).get(packet.assignment)
    check(
      !planned || planned.build === packet.build,
      'Import build differs from the approved scope. Check the application revision and use the exact scope.build for the same release. If it changed, pause for a new scope.',
    )
  }
  const digest = sha(JSON.stringify(packet))
  db.exec('BEGIN IMMEDIATE')
  try {
    const prior = query(
      "SELECT id FROM investigations WHERE state='imported' AND json_extract(scope,'$.digest')=?",
    ).get(digest)
    if (prior) {
      db.exec('COMMIT')
      return { id: prior.id, added: false }
    }
    const id = randomUUID()
    const scope = {
      site: { origin: packet.target, build: packet.build },
      goal: packet.goal,
      persona: 'visitor',
      destination: 'local',
      tool: packet.tool,
      digest,
      paths: [],
      reviews: [...new Set(packet.items.map((x) => x.stage))],
    }
    query(
      "INSERT INTO investigations(id,scope,demo,state,started,expires,heartbeat) VALUES(?,?,0,'imported',unixepoch(),unixepoch(),unixepoch())",
    ).run(id, JSON.stringify(scope))
    if (packet.assignment) {
      check(
        query(
          "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
        ).get(packet.assignment),
        'Unknown or closed assignment',
      )
      query(
        'INSERT INTO proof_members(investigation,group_id) VALUES(?,?)',
      ).run(id, packet.assignment)
    }
    for (const [index, item] of packet.items.entries()) {
      const seq = index + 1
      let corroborates
      if (item.corroborates) {
        const source = item.corroborates
        const prior = query(`SELECT 1 FROM visitor_findings f
          JOIN observations o ON f.id=o.id AND o.seq=f.seq
          JOIN investigations i ON i.id=f.id
          JOIN proof_members m ON m.investigation=f.id
          JOIN proof_quality q ON q.assignment=?
          WHERE f.id=? AND f.key=? AND (o.viewport='terminal' OR
            (i.state='imported' AND lower(json_extract(f.body,'$.steps')) GLOB 'code only[,.: ]*')) AND o.route=?
          AND json_extract(i.scope,'$.site.origin')=? AND json_extract(i.scope,'$.site.build')=?
          AND json_extract(q.snapshot,'$.scope.build')=?
          AND m.group_id IN(q.assignment,json_extract(q.snapshot,'$.followUpOf'))`).get(
          packet.assignment || '',
          source.id,
          source.key,
          item.route,
          packet.target,
          packet.build,
          packet.build,
        )
        check(
          prior &&
            packet.tool === 'playwright' &&
            item.viewport !== 'terminal' &&
            item.language,
          'Link only a new browser reproduction with matching proof, target, path and build',
        )
        corroborates = source.id + ':' + source.key
        check(
          !query(
            "select 1 from observations where json_extract(detail,'$.corroborates')=?",
          ).get(corroborates),
          'Browser reproduction already linked',
        )
      }
      check(
        !Object.hasOwn(item.finding, 'evidence'),
        'Use a private evidence label',
      )
      query(
        'INSERT INTO observations(id,seq,action,route,viewport,language,focus,blocked,at,detail) VALUES(?,?,?,?,?,?,?,0,unixepoch(),?)',
      ).run(
        id,
        seq,
        packet.tool,
        item.route,
        item.viewport,
        item.language || '',
        item.reference,
        JSON.stringify({ pageState: String(seq), corroborates }),
      )
      const saved = record(
        { id, scope: JSON.stringify(scope) },
        'finding',
        [String(seq)],
        item.finding,
      )
      check(saved.added, 'Duplicate finding in import')
      query(
        "INSERT INTO inspections VALUES(?,?,?,'candidate',?,unixepoch())",
      ).run(id, seq, item.stage, packet.tool + ' evidence: ' + item.reference)
    }
    query("INSERT INTO proof_log VALUES(?,'limited',?,unixepoch())").run(
      id,
      packet.limitations,
    )
    db.exec('COMMIT')
    return { id, added: true }
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

async function main([op, id, ...args]) {
  useNames(dbPath)
  if (op === 'reporting' || ['deliver', 'handoff'].includes(id)) {
    const { localProfile } = await import('./staff-profiles.mjs')
    const { monitored } = await import('./connections.mjs')
    localProfile(dbPath, process.env.PROOF_LOCAL_PROJECT, monitored)
  }
  if (op === 'link-preview' || op === 'link-check')
    return (await import('./link-check.mjs')).checkLinks(op, stdin())
  if (op === 'organization')
    return organization(dbPath, [id, ...args].filter(Boolean))
  if (op === 'integrations')
    return (await import('./integration-status.mjs')).integrations(
      dbPath,
      stdin(),
    )
  if (op === 'destinations')
    return (await import('./destinations.mjs')).destinations(dbPath, stdin())
  if (op === 'swarm')
    return (await import('./swarm.mjs')).swarm(dbPath, stdin(), 'cli')
  if (op === 'reporting') {
    const input = stdin()
    const { reporting } = await import('./reporting.mjs')
    if (input?.action !== 'project-link') return reporting(db, input, 'cli')
    const project = reporting(db, { action: 'catalog' }, 'cli').projects.find(
      (p) => p.id === input.id,
    )
    // Copied first, so the new workspace is never linked with looser settings.
    if (project?.sources.length)
      (await import('./integration-status.mjs')).inheritLinked(
        dbPath,
        project.sources[0].key,
        input.source,
      )
    return reporting(db, input, 'cli')
  }
  if (op === 'import') return importEvidence()
  if (op === 'preview') return preview(id)
  if (op === 'start') {
    const plan = await preview(id)
    check(
      plan.approval === args[0],
      'Preview and approve this exact scope first',
    )
    check(args.length <= 2, 'Use start SCOPE DIGEST [ASSIGNMENT]')
    const key = randomUUID()
    mkdirSync(dir(key), { recursive: true, mode: 0o700 })
    db.exec('BEGIN IMMEDIATE')
    try {
      query(
        "INSERT INTO investigations(id,scope,demo,state,started,expires,heartbeat) VALUES(?,?,?,'running',unixepoch(),?,unixepoch())",
      ).run(
        key,
        JSON.stringify(plan.scope),
        +plan.demo,
        now() + plan.scope.minutes * 60,
      )
      if (args[1]) {
        check(
          query(
            "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
          ).get(z.uuid().parse(args[1])),
          'Unknown or closed assignment',
        )
        query(
          'INSERT INTO proof_members(investigation,group_id) VALUES(?,?)',
        ).run(key, args[1])
      }
      db.exec('COMMIT')
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
    const child = spawn(
      process.execPath,
      [fileURLToPath(import.meta.url), '_worker', key],
      { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], detached: true },
    )
    try {
      await new Promise((ok, fail) => {
        const timer = setTimeout(() => {
          child.kill()
          fail(Error('Browser timeout'))
        }, 20000)
        child.once('message', () => {
          clearTimeout(timer)
          ok()
        })
        child.once('exit', () => {
          clearTimeout(timer)
          fail(
            Error(
              plan.scope.persona === 'visitor'
                ? 'Browser unavailable. Run doctor.'
                : 'Test session unavailable. Check adapter, scope and authorized credentials.',
            ),
          )
        })
      })
      child.unref()
      return {
        id: key,
        next: 'explore ' + key + ' open ' + plan.scope.paths[0],
        expires: row(key).expires,
      }
    } catch (e) {
      query("UPDATE investigations SET state='failed' WHERE id=?").run(key)
      if (plan.scope.persona !== 'visitor') blockAccess(key)
      throw Error(
        (plan.scope.persona === 'visitor'
          ? e.message
          : accessMessage + ' ' + e.message) +
          ' Investigation ' +
          key,
      )
    }
  }
  if (op === '_worker' && process.send) return serve(id)
  query(
    "UPDATE investigations SET state='interrupted' WHERE state='running' AND heartbeat<unixepoch()-45",
  ).run()
  if (op === 'list')
    return query(
      "SELECT id,state,started,expires,json_extract(scope,'$.goal') goal FROM investigations ORDER BY rowid DESC LIMIT 30",
    ).all()
  const key = op,
    action = id
  if (action === 'status') return summary(key)
  const r = row(key)
  check(r, 'Unknown investigation')
  if (action === 'compare') {
    check(args.length === 2, 'Use two observation numbers')
    const [before, after] = args.map((seq) => {
      const x = query(
        'SELECT seq,route,viewport,language,action,focus,detail,picture FROM observations WHERE id=? AND seq=?',
      ).get(key, Number(seq))
      check(x, 'Observation missing')
      const { input, scroll, dimensions, digest, pageState } = JSON.parse(
        x.detail,
      )
      return {
        ...x,
        detail: undefined,
        picture: x.picture ? join(dir(key), x.picture) : null,
        input,
        scroll,
        dimensions,
        digest,
        pageState,
      }
    })
    const delta = {}
    for (const name of ['width', 'height', 'artWidth', 'artHeight']) {
      if (
        Number.isFinite(before.dimensions?.[name]) &&
        Number.isFinite(after.dimensions?.[name])
      )
        delta[name] = after.dimensions[name] - before.dimensions[name]
    }
    return {
      before,
      after,
      delta,
      scrollDelta: after.scroll - before.scroll,
      focusChanged: before.focus !== after.focus,
      textChanged:
        before.digest && after.digest ? before.digest !== after.digest : null,
    }
  }
  if (action === 'brief') {
    const { coverage, completion, conclusion, outstanding, finishing } =
      progress(key)
    const { complete, reasons, next } = finishing()
    return {
      id: key,
      state: r.state,
      coverage,
      completion,
      conclusion,
      open: outstanding.length,
      next: outstanding.slice(0, 6),
      ...(['complete', 'limited'].includes(completion)
        ? {}
        : { finish: { complete, reasons, next } }),
      findings: query('SELECT count(*) n FROM visitor_findings WHERE id=?').get(
        key,
      ).n,
    }
  }
  if (
    [
      'finish',
      'progress',
      'finding',
      'review',
      'record',
      'validate-record',
      'credit',
    ].includes(action)
  ) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const fresh = row(key)
      const current = progress(key)
      check(
        !['complete', 'limited'].includes(current.completion),
        'Proof finalized. Start a follow-up proof.',
      )
      let result
      if (action === 'credit') {
        const token = args.shift(),
          outcome = z.enum(['clear', 'candidate']).parse(args.shift()),
          note = z.string().trim().min(3).max(450).parse(args.join(' '))
        const e = query(
          'SELECT * FROM playwright_evidence WHERE token=? AND id=? AND at BETWEEN ? AND ?',
        ).get(token, key, fresh.started, fresh.expires)
        check(
          e && JSON.parse(fresh.scope).independent && !current.accessBlock,
          'No matching verified evidence',
        )
        const journey = e.stage === 'journey'
        if (journey) {
          const contract = JSON.parse(fresh.scope).journeys?.find(
            (j) => j.name === e.workflow,
          )
          check(
            contract &&
              query(
                'SELECT 1 FROM observations WHERE id=? AND seq=? AND route=? AND viewport=?',
              ).get(key, e.seq, contract.from, contract.viewport),
            'Journey proof needs a matching scoped outcome',
          )
        }
        const stage =
          'playwright:' + e.stage + (journey ? ' · ' + e.workflow : '')
        check(
          !query(
            'SELECT 1 FROM inspections WHERE id=? AND seq=? AND stage=?',
          ).get(key, e.seq, stage),
          'Already credited',
        )
        const verdict = outcome === 'clear' ? 'independent' : 'candidate'
        query('INSERT INTO inspections VALUES(?,?,?,?,?,unixepoch())').run(
          key,
          e.seq,
          stage,
          verdict,
          [e.browser, e.digest.slice(0, 12), e.workflow, note]
            .filter(Boolean)
            .join(' · '),
        )
        query('INSERT INTO review_evidence VALUES(?,?,?,?)').run(
          key,
          e.seq,
          stage,
          JSON.stringify([e.seq]),
        )
        result = {
          recorded: true,
          seq: e.seq,
          stage: e.stage,
          outcome: verdict,
        }
      } else if (action === 'finish' || action === 'progress') {
        const kind =
          action === 'progress'
            ? 'progress'
            : z
                .enum(['complete', 'limited', 'follow-up', 'incomplete'])
                .parse(args.shift())
        const accept = kind === 'limited' && args[0] === '--accept-gaps'
        if (accept) args.shift()
        const note = z.string().trim().min(3).max(600).parse(args.join(' '))
        if (action === 'finish') {
          check(fresh.state !== 'running', 'Close the browser first')
          const c = current.coverage
          const { reasons, gaps, next } = current.finishing()
          const because = reasons.map((x) => '\n- ' + x).join('')
          if (kind === 'limited' && gaps.length)
            check(
              accept,
              `Not every planned check was done:${because}\nRetry what you can. To accept what is left, run: ${next}`,
            )
          if (kind === 'complete') check(!current.accessBlock, accessMessage)
          if (kind === 'limited')
            check(
              c.clear + c.independent + c.candidate > 0,
              'No reviewed evidence',
            )
          if (kind === 'complete')
            check(
              !reasons.length,
              `Complete needs every planned check done. Excluded checks count as not done.${because}\nRetry what you can. To finish with what is left, run: ${next}`,
            )
        } else check(fresh.state === 'running', 'Browser stopped')
        query('INSERT INTO proof_log VALUES(?,?,?,unixepoch())').run(
          key,
          kind,
          note,
        )
        result = { kind, note, coverage: current.coverage }
      } else if (action === 'record' || action === 'validate-record') {
        const entry = z.discriminatedUnion('type', [
          z.strictObject({
            type: z.literal('review'),
            seq: z.number().int(),
            stage: z.string(),
            outcome: z.string(),
            note: z.string(),
            evidence: z.array(z.number().int()).optional(),
          }),
          z.strictObject({
            type: z.literal('finding'),
            seq: z.number().int(),
            body: z.record(z.string(), z.unknown()),
          }),
        ])
        const entries = z.array(z.unknown()).min(1).max(50).parse(stdin())
        result = entries.map((raw, i) => {
          try {
            const x = entry.parse(raw)
            return x.type === 'finding'
              ? record(fresh, x.type, [x.seq], x.body)
              : record(
                  fresh,
                  x.type,
                  [x.seq, x.stage, x.outcome, x.note],
                  x.evidence,
                )
          } catch (e) {
            if (action === 'validate-record')
              return {
                item: i + 1,
                error:
                  e.name === 'ZodError'
                    ? 'Invalid fields'
                    : e.code?.startsWith('ERR_SQLITE')
                      ? 'Already recorded or unavailable'
                      : e.message,
              }
            throw Error(
              'Batch rolled back at item ' +
                (i + 1) +
                '. Nothing saved. Run validate-record with the same JSON, correct the errors and retry the entire batch before finish. ' +
                (e.name === 'ZodError' ? 'Invalid fields' : e.message),
            )
          }
        })
        if (action === 'validate-record') {
          db.exec('ROLLBACK')
          const errors = result.filter((x) => x.error)
          return { saved: false, valid: !errors.length, errors }
        }
      } else result = record(fresh, action, args)
      db.exec('COMMIT')
      return result
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  if (action === 'batch') {
    check(r.state === 'running', 'Browser stopped')
    const tasks = z
      .array(
        z
          .tuple([
            z.enum([
              'open',
              'inspect',
              'read',
              'shot',
              'key',
              'scroll',
              'follow',
              'click',
              'viewport',
              'back',
              'measure',
            ]),
          ])
          .rest(z.union([z.string().max(512), z.number().int()])),
      )
      .min(1)
      .max(15)
      .parse(stdin())
    check(
      tasks.every((t) => t.length <= 2),
      'One argument per action',
    )
    const completed = []
    for (const task of tasks) {
      try {
        completed.push(await call(key, task.map(String)))
      } catch (e) {
        if (e.message === accessMessage) process.exitCode = 1
        return { completed, stoppedAt: completed.length + 1, error: e.message }
      }
    }
    return { completed }
  }
  if (action === 'deliver' || action === 'handoff' || action === 'receipt')
    return record(r, action, args)
  check(r.state === 'running', 'Browser stopped. See status for retained work.')
  return call(key, [action, ...args])
}

function record(r, action, args, input) {
  const { id } = r,
    scope = JSON.parse(r.scope)
  const [first, stage, outcome, note] = args
  if (action === 'deliver' || action === 'handoff' || action === 'receipt') {
    check(
      scope.destination === TOOL,
      'Local only. No external destination authorized.',
    )
    const f = query('SELECT * FROM visitor_findings WHERE id=? AND key=?').get(
      id,
      first,
    )
    check(f, 'Unknown finding')
    if (action === 'deliver')
      check(
        !query(
          'SELECT 1 FROM proof_members WHERE investigation=? UNION ALL SELECT 1 FROM report_reviews WHERE id=? AND key=?',
        ).get(id, id, first),
        'Use explore reporting for reviewed findings and assignments',
      )
    const prior = query(
      'SELECT reference FROM visitor_findings WHERE key=? AND reference IS NOT NULL',
    ).get(first)?.reference
    if (action === 'receipt') {
      db.exec('BEGIN IMMEDIATE')
      const current = query(
        'SELECT reference FROM visitor_findings WHERE key=? AND reference IS NOT NULL',
      ).get(first)?.reference
      check(!current || current === stage, 'Conflicting receipt')
      check(
        /^[1-9]\d{0,11}$/.test(stage || '') && (!prior || prior === stage),
        'Use original ' + TOOL_NAME + ' report number',
      )
      query(
        'UPDATE visitor_findings SET reference=? WHERE key=? AND reference IS NULL',
      ).run(stage, first)
      db.exec('COMMIT')
      return {
        destination: TOOL,
        reference: stage,
        recordedLocally: true,
      }
    }
    const observation = query(
      'SELECT route,viewport,language,action FROM observations WHERE id=? AND seq=?',
    ).get(id, f.seq)
    const { evidence: privateEvidence, ...publicReport } = JSON.parse(f.body)
    const packet = {
      destination: TOOL,
      key: first,
      existing: prior || null,
      delivery: 'not sent',
      next: prior
        ? 'Follow up on original report only'
        : 'Check ' +
          TOOL_NAME +
          ' for duplicates before an authorized submission',
      site: scope.site,
      goal: scope.goal,
      persona: scope.persona,
      browser: scope.engine ?? 'chromium',
      observation,
      report: publicReport,
    }
    if (action === 'deliver')
      return deliver(
        db,
        packet,
        args.slice(1),
        stage === 'create' ? '' : readFileSync(0, 'utf8'),
      )
    return packet
  }
  const o = query('SELECT * FROM observations WHERE id=? AND seq=?').get(
    id,
    Number(first),
  )
  check(o, 'Unknown observation')
  const text = z
    .string()
    .trim()
    .min(1)
    .max(1500)
    .refine((v) => !v.includes('\0'))
  const evidence = (values) => {
    const ids = z
      .array(z.number().int().positive())
      .max(32)
      .parse(values || [])
    return [...new Set([o.seq, ...ids])].map((seq) => {
      const entry = query(
        'SELECT seq,route,viewport,language,action,focus,picture FROM observations WHERE id=? AND seq=?',
      ).get(id, seq)
      check(entry, 'Evidence must belong to this proof')
      return entry
    })
  }
  if (action === 'review') {
    const linked = evidence(input ?? args.slice(4).map(Number))
    const related = linked.filter(
      (x) =>
        x.route === o.route &&
        x.viewport === o.viewport &&
        x.language === o.language,
    )
    check(
      (scope.reviews.includes(stage) ||
        scope.journeys?.some((j) => stage === 'journey · ' + j.name)) &&
        ['clear', 'candidate', 'partial', 'blocked', 'excluded'].includes(
          outcome,
        ),
      'Invalid stage or outcome',
    )
    if (stage === 'journey' && outcome === 'clear') {
      const detail = JSON.parse(o.detail)
      check(
        detail.destinationReached !== false &&
          (o.action !== 'follow' || detail.destinationReached === true),
        'No verified destination for this link. Record a partial or blocked journey and retry.',
      )
    }
    if (outcome === 'clear' && scope.persona && scope.persona !== 'visitor') {
      check(
        !query('SELECT 1 FROM proof_blocks WHERE id=?').get(id),
        accessMessage,
      )
      check(JSON.parse(o.detail).identityVerified === true, accessMessage)
    }
    const planned = scope.journeys?.find((j) => stage === 'journey · ' + j.name)
    if (planned) {
      const observed = JSON.parse(o.detail).journeys?.find(
        (j) => j.name === planned.name,
      )
      check(
        o.viewport === planned.viewport &&
          (observed ||
            (['blocked', 'partial', 'excluded'].includes(outcome) &&
              o.route === planned.from)),
        'Use the actual scoped interaction',
      )
      if (outcome === 'clear')
        check(
          observed?.met === true,
          'The expected result was not observed. Record a concern or partial review.',
        )
    }
    if (!['blocked', 'excluded', 'partial'].includes(outcome)) {
      if (stage === 'visual') {
        if (outcome === 'clear')
          check(
            !scope.persona || scope.persona === 'visitor' || scope.synthetic,
            'A masked capture cannot verify visual content. Record partial or link reviewed evidence.',
          )
        check(o.picture, 'Capture and view the screenshot first')
        if (outcome === 'clear')
          check(
            !JSON.parse(o.detail).control,
            'An image crop cannot clear a viewport',
          )
      }
      if (stage === 'editorial') {
        check(o.action === 'read', 'Read the text first')
        const d = JSON.parse(o.detail)
        if (outcome === 'clear') {
          const offsets = new Set(
            query(
              "SELECT json_extract(detail,'$.start') offset FROM observations WHERE id=? AND seq<=? AND action='read' AND route=? AND viewport=? AND language=? AND json_extract(detail,'$.pageState') IS ? AND json_extract(detail,'$.digest')=?",
            )
              .all(
                id,
                o.seq,
                o.route,
                o.viewport,
                o.language,
                d.pageState ?? null,
                d.digest || '',
              )
              .map((x) => x.offset),
          )
          check(
            d.total > 0 && d.next === null && d.start % 6000 === 0,
            'Finish reading the entire page first',
          )
          for (let start = 0; start < d.total; start += 6000)
            check(
              offsets.has(start),
              'Missing section or page changed. Read every section of this version.',
            )
        }
      }
      if (stage === 'keyboard')
        check(
          o.action === 'key' ||
            (outcome === 'candidate' &&
              related.some(
                (x) => x.action === 'key' || (x.action === 'click' && x.focus),
              )),
          'Inspect keyboard focus first or link a related key observation',
        )
      if (stage === 'journey')
        check(
          ['follow', 'click', 'back'].includes(o.action) ||
            (o.action === 'key' &&
              ['Enter', 'Space'].includes(JSON.parse(o.detail).input)),
          'Perform the journey first',
        )
    }
    const was = query(
      'select outcome,note from inspections where id=? and seq=? and stage=?',
    ).get(id, o.seq, stage)
    if (was) {
      check(
        was.outcome === 'clear' &&
          ['partial', 'blocked'].includes(outcome) &&
          note?.trim().length >= 10,
        'Only downgrade a clear review to partial or blocked with a reason',
      )
      db.exec(
        'CREATE TABLE IF NOT EXISTS review_corrections(id TEXT, seq INTEGER, stage TEXT, original TEXT, reason TEXT, at INTEGER)',
      )
      const refs = query(
        'select refs from review_evidence where id=? and seq=? and stage=?',
      ).get(id, o.seq, stage)
      query('insert into review_corrections values(?,?,?,?,?,unixepoch())').run(
        id,
        o.seq,
        stage,
        JSON.stringify({ ...was, ...refs }),
        text.parse(note),
      )
      query(
        'update inspections set outcome=?,note=? where id=? and seq=? and stage=?',
      ).run(outcome, note, id, o.seq, stage)
      query("insert into proof_log values(?,'progress',?,unixepoch())").run(
        id,
        'Corrected ' +
          stage +
          ' ' +
          o.seq +
          ' from clear to ' +
          outcome +
          ' · ' +
          note,
      )
      return { recorded: true, corrected: true, stage, outcome }
    }
    query('INSERT INTO inspections VALUES(?,?,?,?,?,unixepoch())').run(
      id,
      o.seq,
      stage,
      outcome,
      text.parse(note),
    )
    query('INSERT INTO review_evidence VALUES(?,?,?,?)').run(
      id,
      o.seq,
      stage,
      JSON.stringify(linked.map((x) => x.seq)),
    )
    return { recorded: true, stage, outcome }
  }
  const body = z
    .strictObject({
      evidence: z.array(z.number().int()).max(32).optional(),
      title: text,
      observed: text,
      expected: text,
      steps: text,
      kind: z.enum(['defect', 'question', 'suggestion']),
      severity: z.enum(['low', 'medium', 'high', 'critical']),
      confidence: z.enum(['low', 'medium', 'high']),
    })
    .parse(input ?? stdin())
  body.evidence = evidence(body.evidence).map((x) => x.seq)
  const key = sha(
    JSON.stringify([
      sha(dbPath),
      scope.destination,
      scope.site.origin,
      ...(scope.persona === 'visitor' ? [] : [scope.persona]),
      o.route,
      o.language,
      body.title.trim().toLowerCase().replace(/\s+/g, ' '),
    ]),
  )
  const added = query(
    'INSERT OR IGNORE INTO visitor_findings(id,key,seq,body) VALUES(?,?,?,?)',
  ).run(id, key, o.seq, JSON.stringify(body)).changes
  const prior = query(
    'SELECT reference FROM visitor_findings WHERE key=? AND reference IS NOT NULL',
  ).get(key)
  if (prior)
    query('UPDATE visitor_findings SET reference=? WHERE id=? AND key=?').run(
      prior.reference,
      id,
      key,
    )
  return { key, added: !!added, destination: scope.destination, sent: false }
}
try {
  const result = await main(process.argv.slice(2))
  if (result !== undefined) console.log(JSON.stringify(result))
} catch (e) {
  console.error(problem(e) || e.message)
  process.exitCode = 1
}
