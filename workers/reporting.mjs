import { reviewHints } from './triage.mjs'
import {
  policy,
  requireDelivery,
  TEXT_LIMIT,
  TOOL,
  TOOL_NAME,
} from './policy.mjs'
import { recoveryCommands, recover } from './recovery.mjs'
import {
  publishing,
  publishingCommands,
  publicationGaps,
  lastBudget,
} from './publishing.mjs'
import { catalog, catalogCommands } from './catalog.mjs'
import {
  readFileSync,
  readdirSync,
  mkdirSync,
  lstatSync,
  unlinkSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { randomUUID, createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { execFileSync, spawn } from 'node:child_process'
import { isAbsolute } from 'node:path'
import {
  qualityCommands,
  qualityScope,
  openQuality,
  qualityAction,
  reviewGaps,
} from './quality.mjs'
import { deliver } from './staff.mjs'
import { held, requireEnabled } from './integrations.mjs'

const uuid = z.string().uuid()
const hex = z.string().regex(/^[a-f0-9]{64}$/)
const line = z
  .string()
  .trim()
  .min(1)
  .max(1200)
  .refine((s) => !s.includes('\0'))
const build = z.string().regex(/^[\w.-]{1,64}$/)
// As long as a recorded finding's own fields.
const field = z
  .string()
  .trim()
  .min(1)
  .max(1500)
  .refine((s) => !s.includes('\0'))
const draft = z.strictObject({
  title: field,
  observed: field,
  expected: field,
  steps: field,
  kind: z.enum(['defect', 'question', 'suggestion']),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  confidence: z.enum(['low', 'medium', 'high']),
})
const page = z.strictObject({
  origin: z.string().max(253),
  route: z.string().max(300),
  language: z.string().max(12),
})
const item = { id: uuid, key: hex, version: z.number().int().nonnegative() }
const approved = { ...item, token: hex }
const command = z.discriminatedUnion(
  'action',
  Object.entries({
    ...qualityCommands,
    ...catalogCommands,
    ...publishingCommands,
    ...recoveryCommands,
    handoff: { assignment: uuid },
    reconcile: { assignment: uuid },
    'fresh-ready': {},
    'staff-connection': {},
    'capture-space': { assignment: uuid },
    'clear-captures': { assignment: uuid, confirmed: z.literal(true) },
    open: {
      followUpOf: uuid.optional(),
      scope: qualityScope,
      proofMode: z.enum(['fresh', 'regression', 'opportunity']).optional(),
      personas: z
        .array(z.enum(['member', 'nonmember', 'visitor']))
        .max(3)
        .default([]),
      destination: z.enum(['local', 'swarm', 'jira', TOOL]).optional(),
      title: line.max(160),
      checks: z
        .array(z.strictObject({ id: uuid, key: hex }))
        .min(1)
        .max(100)
        .optional(),
      mode: z.enum(['local', 'review']).default('review'),
    },
    progress: {
      coverage: z
        .strictObject({
          articles: z.number().int().min(0),
          desktop: z.number().int().min(0),
          phone: z.number().int().min(0),
        })
        .optional(),
      budget: z
        .strictObject({
          loads: z.number().int().min(0),
          limit: z.number().int().positive().nullable(),
          links: z.number().int().min(0).optional(),
          linkLimit: z.number().int().nonnegative().optional(),
          estimate: z.number().int().min(0).optional(),
          decision: z.enum(['extend', 'stop', 'complete']).optional(),
        })
        .optional(),
      acknowledge: hex.optional(),
      limitations: z
        .array(
          z.strictObject({
            gap: hex,
            reason: z.enum(['permission', 'dependency', 'budget', 'operator']),
            attempt: line.min(10).max(240),
            remaining: line.min(10).max(240),
          }),
        )
        .max(350)
        .optional(),
      assignment: uuid,
      note: line.max(300),
      members: z.array(uuid).max(50).default([]),
      phase: z
        .enum(['active', 'finished', 'limited', 'cancelled'])
        .default('active'),
    },
    list: { id: uuid },
    'resolve-hold': {
      ...item,
      choice: z.enum(['receipt', 'compare', 'distinct', 'dismiss', 'edit']),
    },
    'proof-guidance': {
      assignment: uuid,
      text: z.string().trim().max(200).optional(),
      version: z.number().int().nonnegative().optional(),
    },
    'draft-audit': { assignment: uuid },
    shorten: {
      ...item,
      title: field,
      observed: field,
      expected: field,
      steps: field,
    },
    history: { id: uuid, key: hex },
    save: {
      ...item,
      disposition: z.enum(['dismiss', 'keep']).optional(),
      decision: z.enum(['draft', 'approved', 'deferred', 'dismissed']),
      draft,
      page,
      note: z.string().trim().max(500).default(''),
    },
    'bulk-review': {
      items: z.array(z.strictObject(item)).min(1).max(100),
      decision: z.enum(['combine', 'dismiss', 'defer']),
      confirmed: z.literal(true),
    },
    'grant-set': {
      id: uuid,
      items: z
        .array(z.strictObject({ key: hex, version: item.version, token: hex }))
        .min(1)
        .max(100),
    },
    grant: approved,
    send: approved,
    'studio-create': {
      ...approved,
      // Older open Studio tabs may send this. Ignore it and never assert reviewer status.
      fluentReviewed: z.literal(true).optional(),
      privacyReviewed: z.literal(true),
      confirmed: z.literal(true),
    },
    'staff-route': {
      assignments: z.array(uuid).min(1).max(10),
      target: line,
      confirmed: z.literal(true),
    },
    revoke: item,
    sync: item,
    queue: {},
    'sync-set': {},
    'begin-check': {
      ...item,
      origin: page.shape.origin,
      build,
      role: line.max(80),
      buildSource: line.max(180),
    },
    'block-check': { ...item, reason: line.max(400) },
    'finish-check': {
      ...item,
      attempt: uuid,
      verdict: z.enum(['pass', 'fail']),
      observed: line.max(400),
      regression: line.max(400),
      evidence: z.strictObject({
        attempt: uuid,
        origin: page.shape.origin,
        build,
        viewport: line.max(25),
        language: page.shape.language,
        width: z.number().int().positive(),
        height: z.number().int().positive(),
        browser: line.max(50),
        captured: z.number().int(),
        digest: hex,
      }),
    },
    follow: {
      ...item,
      operation: z.enum(['answer', 'retest', 'passed']),
      build,
      note: line.max(400),
    },
  }).map(([action, shape]) =>
    z.strictObject({ action: z.literal(action), ...shape }),
  ),
)
function check(ok, msg) {
  if (!ok) throw Error(msg)
}
const hash = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const adapter = () => process.env.PROOF_STAFF_ADAPTER
export const sensitive =
  /@|\bbearer\s+|password|(?:cookie|token|secret|api[-_ ]?key)\s*[:=]\s*\S/i
// A deployment must opt in for a single imported site. Never trust page data for routing.
function studioMatch(row, site) {
  if (!site || row.demo) return false
  const origin = JSON.parse(row.scope).site.origin
  return row.state === 'imported'
    ? origin === site.target
    : row.state === 'closed' &&
        policy().current(origin) === site.origin &&
        !!process.env.PROOF_STAFF_STUDIO &&
        !!process.env.PROOF_STAFF_ADAPTER
}
function studioSite() {
  if (!isAbsolute(adapter() || '') || !process.env.PROOF_STAFF_STUDIO) return
  const { target, origin, prefix, language, app } = JSON.parse(
    process.env.PROOF_STAFF_STUDIO,
  )
  if (
    target &&
    /^https:\x2f\x2f[a-z0-9.-]+$/.test(origin) &&
    /^([/][a-z0-9_-]+)*$/.test(prefix) &&
    /^[a-z]{2,3}$/.test(language)
  )
    return { target, origin, prefix, language, ...(app ? { app } : {}) }
}
function matchingReceipt(db, row, draft) {
  const title = draft.title.toLowerCase().trim()
  return db
    .prepare(
      `SELECT f.reference,f.body,r.snapshot FROM visitor_findings f
    JOIN investigations i ON i.id=f.id LEFT JOIN report_reviews r ON f.id=r.id AND f.key=r.key
    WHERE f.reference IS NOT NULL AND json_extract(i.scope,'$.site.origin') IN (SELECT value FROM json_each(?))`,
    )
    .all(JSON.stringify(policy().addresses(JSON.parse(row.scope).site.origin)))
    .find((v) => {
      if (
        new RegExp('(?:report +|#)' + v.reference + '(?![0-9])', 'i').test(
          title,
        )
      )
        return true
      const review = JSON.parse(v.snapshot || '{}')
      const previous = review.draft || JSON.parse(v.body)
      if (title !== previous.title.toLowerCase().trim()) return false
      // A repeated heading is common across localized pages. Keep the hold
      // for missing locations, same-page titles and identical evidence.
      const path = review.page?.route
      return (
        !path ||
        !row.route ||
        path === row.route ||
        previous.observed.trim().toLowerCase() ===
          draft.observed.trim().toLowerCase()
      )
    })?.reference
}
// Answers and retest notes stay short, whatever a new report may hold.
const FOLLOW_LIMIT = 500
const tooLong = (text, limit) =>
  text?.length > limit &&
  `Shorten by ${text.length - limit} characters. ${TOOL_NAME} accepts ${limit}, attribution included.`
function preview(db, row, s) {
  const existing = row.reference
  const operation = s.follow?.operation || 'create'
  if (existing && !s.follow) return {}
  if (!existing && s.decision !== 'approved') return {}
  const { origin, route, language } = s.page
  const site = JSON.parse(row.scope).site
  const codeOnly = !existing && row.viewport === 'terminal'
  const packet = {
    destination: TOOL,
    key: row.key,
    existing,
    site: { origin, build: site.build },
    observation: {
      route,
      language,
      viewport: row.viewport,
      ...(codeOnly ? { evidence: 'code-only' } : {}),
    },
    report: s.draft,
  }
  const d = s.draft
  const body = existing
    ? s.follow.build + ' · ' + s.follow.note
    : staffText(row, s.draft, site.build)
  const byline = 'Percy (Proof Parlour)'
  const text = body
  if (!existing) packet.byline = byline
  const out = { text, operation }
  if (
    !existing &&
    row.state === 'imported' &&
    /^code only[,.: ]/i.test(JSON.parse(row.body).steps) &&
    !codeOnly
  )
    return {
      ...out,
      blocked:
        'Source review only. Keep this in engineering until browser reproduction or a code-only destination is available.',
    }
  if (
    codeOnly &&
    !(
      process.env.PROOF_STAFF_CODE_ORIGIN === origin &&
      studioSite()?.origin === origin &&
      studioMatch(row, studioSite()) &&
      route === '/' &&
      row.mode === 'review' &&
      ['limited', 'finished'].includes(row.phase) &&
      s.draft.title.startsWith('[Code only] ') &&
      s.draft.observed.startsWith('Source review only. ')
    )
  )
    return { ...out, blocked: TOOL_NAME + ' requires browser evidence.' }
  if (
    row.demo ||
    row.mode === 'local' ||
    (row.state !== 'imported' && JSON.parse(row.scope).destination !== TOOL)
  )
    return { ...out, blocked: 'Local proof only' }
  if (
    !existing &&
    (!/^https:\/\/[a-z0-9.-]+$/.test(origin) ||
      !/^\/(?!\/)[a-zA-Z0-9_./~-]*$/.test(route) ||
      !URL.canParse(origin) ||
      new URL(origin).origin !== origin ||
      new URL(route, origin).pathname !== route ||
      !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(language))
  )
    return {
      ...out,
      blocked: 'Confirm the HTTPS origin, exact public path and language.',
    }
  if (
    !existing &&
    row.state !== 'imported' &&
    (origin !== policy().current(site.origin) ||
      route !== row.route ||
      (!codeOnly && language !== row.language))
  )
    return { ...out, blocked: 'Use the approved browser location.' }
  const routeSite = studioSite()
  if (
    !existing &&
    routeSite?.app &&
    (origin !== routeSite.origin || !policy().accepts(routeSite.app, route))
  )
    return {
      ...out,
      blocked:
        'Check the page path and ' +
        TOOL_NAME +
        ' application. This route is outside ' +
        routeSite.app +
        '.',
    }
  const long = tooLong(text, existing ? FOLLOW_LIMIT : TEXT_LIMIT)
  if (long) return { ...out, blocked: long }
  if (sensitive.test(text))
    return { ...out, blocked: 'Remove sensitive text before sending.' }
  if (!policy().allows(site.origin, TOOL))
    return {
      ...out,
      blocked:
        'Install the organization settings for this site before sending.',
    }
  const off = held(process.env.PROOF_DB, TOOL)
  if (off) return { ...out, blocked: off }
  if (!isAbsolute(adapter() || ''))
    return { ...out, blocked: TOOL_NAME + ' adapter unavailable here.' }
  const input = existing
    ? JSON.stringify({ note: s.follow.note, build: s.follow.build })
    : ''
  const plan = deliver(db, packet, [operation], input)
  const token = hash([
    row.id,
    row.scope,
    plan.approval,
    ...(s.distinct ? [s.distinct] : []),
    s.remote ? { ...s.remote, gateway: undefined } : null,
  ])
  return {
    ...out,
    packet,
    input,
    approval: plan.approval,
    token,
    event: plan.event,
    authorized: s.grant === token,
  }
}
const remoteReport = z.object({
  reference: z.string().regex(/^[1-9]\d{0,11}$/),
  status: line.max(120),
  question: z.string().max(4000).nullable(),
  canReportFailure: z.boolean(),
  deployment: z.string().max(160).optional(),
  gateway: build.optional(),
  application: build.optional(),
})
const now = () => Math.floor(Date.now() / 1000)
const ready = (s) => ['live', 'fixed'].includes(s.remote?.status)
function activeCheck(db, id, key) {
  return db
    .prepare(
      "SELECT v.assignment FROM verification_members v JOIN proof_assignments a ON a.id=v.assignment WHERE v.id=? AND v.key=? AND a.phase='active'",
    )
    .get(id, key)?.assignment
}
function track(db, id, key, status, version, build) {
  const group = activeCheck(db, id, key)
  if (!group) return
  db.prepare(
    'UPDATE verification_members SET status=?,version=?,build=? WHERE assignment=? AND id=? AND key=?',
  ).run(status, version, build || null, group, id, key)
  const ref = db
    .prepare('SELECT reference FROM visitor_findings WHERE id=? AND key=?')
    .get(id, key).reference
  db.prepare(
    'UPDATE proof_assignments SET note=?,updated=unixepoch() WHERE id=?',
  ).run(
    '#' + ref + ' - ' + status + (build ? ' on ' + build.slice(0, 12) : ''),
    group,
  )
}
function syncStatus(db, id, key, s, remote, requestedAt) {
  s.lastReadStarted = requestedAt
  const relevant = ({ gateway, ...fields }) => JSON.stringify(fields)
  if (relevant(s.remote || {}) !== relevant(remote)) {
    if (s.verification)
      track(db, id, key, 'Recheck required', null, remote.deployment)
    delete s.grant
    delete s.follow
    delete s.retest
    delete s.verification
  }
  s.remote = remote
  s.checked = now()
}
function phase(s) {
  if (!s.remote) return 'Not checked'
  if (s.remote.status === 'not_changing') return 'Closed'
  if (s.remote.status === 'needs_info') return 'Needs information'
  if (
    s.verification?.state === 'Verification in progress' &&
    now() - s.verification.at > 3600
  )
    return 'Blocked'
  if (s.verification) return s.verification.state
  if (s.remote.status === 'fixed') return 'Closed'
  if (ready(s)) return 'Ready to retest'
  if (['new', 'working'].includes(s.remote.status)) return 'Awaiting deployment'
  return 'Blocked'
}
function verificationQueue(db, refresh, source) {
  const rows = db
    .prepare(
      `SELECT f.id,f.key,f.reference,f.seq,i.scope,i.demo,o.viewport,o.route,o.focus,r.version,r.snapshot,a.mode
 FROM visitor_findings f JOIN investigations i ON f.id=i.id JOIN observations o ON o.id=f.id AND o.seq=f.seq
 JOIN report_reviews r ON r.id=f.id AND r.key=f.key LEFT JOIN proof_members m ON m.investigation=f.id LEFT JOIN proof_assignments a ON a.id=m.group_id
 WHERE f.reference IS NOT NULL ORDER BY CAST(f.reference AS INTEGER) DESC`,
    )
    .all()
  let updated = 0
  const eligible = rows.filter((r) => !r.demo && r.mode !== 'local')
  if (refresh && eligible.length) {
    requireEnabled(process.env.PROOF_DB, TOOL)
    check(isAbsolute(adapter() || ''), TOOL_NAME + ' adapter required')
    for (const r of eligible)
      requireDelivery(JSON.parse(r.scope).site.origin, TOOL)
    const requestedAt = Date.now()
    const refs = [...new Set(eligible.map((r) => r.reference))]
    const responses = new Map()
    // No database lock during the remote read. Stale versions cannot overwrite edits.
    for (let i = 0; i < refs.length; i += 100) {
      const references = refs.slice(i, i + 100)
      const raw = execFileSync(adapter(), [], {
        input: JSON.stringify({
          operation: 'inbox-set',
          destination: TOOL,
          references,
        }),
        encoding: 'utf8',
        timeout: 26000,
        maxBuffer: 2000000,
        stdio: 'pipe',
      })
      for (const report of z
        .array(remoteReport)
        .max(100)
        .parse(JSON.parse(raw))) {
        check(
          references.includes(report.reference) &&
            !responses.has(report.reference),
          'Unexpected inbox response',
        )
        responses.set(report.reference, report)
      }
    }
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const r of eligible) {
        const remote = responses.get(r.reference)
        if (
          !remote ||
          db
            .prepare('SELECT version FROM report_reviews WHERE id=? AND key=?')
            .get(r.id, r.key)?.version !== r.version
        )
          continue
        const s = JSON.parse(r.snapshot)
        syncStatus(db, r.id, r.key, s, remote, requestedAt)
        const snapshot = JSON.stringify(s)
        if (
          db
            .prepare(
              'UPDATE report_reviews SET version=version+1,snapshot=? WHERE id=? AND key=? AND version=?',
            )
            .run(snapshot, r.id, r.key, r.version).changes
        ) {
          db.prepare(
            'INSERT INTO report_history VALUES(?,?,?,?,?,unixepoch(),?)',
          ).run(r.id, r.key, r.version + 1, 'sync', source, snapshot)
          updated++
        }
      }
      db.exec('COMMIT')
    } catch (e) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw e
    }
    return { updated, skipped: rows.length - updated }
  }
  if (refresh) return { updated, skipped: rows.length }
  const here = policy()
  const past = db.prepare(
    "SELECT h.snapshot FROM report_history h WHERE h.id=? AND h.key=? AND h.action IN ('verification verdict','verification blocked','verification correction') AND NOT EXISTS (SELECT 1 FROM report_history c WHERE c.id=h.id AND c.key=h.key AND c.action='verification correction' AND json_extract(c.snapshot,'$.verification.supersedes')=h.version) ORDER BY h.version DESC",
  )
  return {
    items: rows.map((r) => {
      const s = JSON.parse(r.snapshot),
        scope = JSON.parse(r.scope)
      return {
        id: r.id,
        key: r.key,
        version: r.version,
        reference: r.reference,
        seq: r.seq,
        viewport: r.viewport,
        originalBuild: scope.site.build,
        originalRoute: r.route,
        originalEvidence: scope.tool ? r.focus : undefined,
        persona: scope.tool ? null : scope.persona,
        page: { ...s.page, origin: here.current(s.page.origin) },
        draft: s.draft,
        remote: s.remote,
        checked: s.checked,
        phase: phase(s),
        assignment: activeCheck(db, r.id, r.key),
        current: s.verification,
        history: past
          .all(r.id, r.key)
          .map((h) => JSON.parse(h.snapshot).verification),
      }
    }),
  }
}
// Recompute under the same transaction as closure. A stale acknowledgement
// cannot cover a new batch or a change in identity or outstanding work.
const coverageSql = readFileSync(
  new URL('./coverage.sql', import.meta.url),
  'utf8',
)
function reconcile(db, id) {
  const plan = db
    .prepare('SELECT personas FROM proof_requirements WHERE assignment=?')
    .get(id)
  const roles = JSON.parse(plan?.personas || '[]')
  const rows = db
    .prepare(
      `SELECT i.id,i.state,coalesce(json_extract(i.scope,'$.persona'),'visitor') persona,
  b.reason accessBlock,(SELECT kind FROM proof_log WHERE id=i.id AND kind!='progress' ORDER BY rowid DESC LIMIT 1) conclusion,
  (SELECT count(*) FROM observations WHERE id=i.id AND json_extract(detail,'$.identityVerified')=1) verified,
  (SELECT max(blocked) FROM observations WHERE id=i.id) refused
  FROM proof_members m JOIN investigations i ON i.id=m.investigation LEFT JOIN proof_blocks b ON b.id=i.id
  WHERE m.group_id=? ORDER BY m.rowid`,
    )
    .all(id)
  const pending = new Set(roles)
  const gaps = [...reviewGaps(db, id), ...publicationGaps(db, id)]
  for (const row of rows) {
    if (row.state === 'imported') {
      gaps.push({
        id: row.id,
        reason: 'Imported findings alone do not establish full coverage',
      })
      continue
    }
    if (row.persona !== 'visitor' && !row.verified)
      row.accessBlock ||= 'Identity never verified'
    if (
      !row.accessBlock &&
      row.state === 'closed' &&
      ['limited', 'complete'].includes(row.conclusion)
    )
      pending.delete(row.persona)
    const checks = db.prepare(coverageSql).all(row.id)
    const missing = checks.filter(
      (c) => !['clear', 'independent', 'candidate'].includes(c.outcome),
    )
    if (
      row.accessBlock ||
      row.state !== 'closed' ||
      row.conclusion !== 'complete' ||
      (row.refused &&
        (!checks.length ||
          !checks.every((c) => c.outcome === 'independent'))) ||
      missing.length
    )
      gaps.push({ ...row, outstanding: missing.length, checks: missing })
  }
  for (const persona of pending)
    gaps.push({ persona, reason: 'Required session missing or unverified' })
  const publication =
    db
      .prepare("select 1 from sqlite_master where name='publication_plans'")
      .get() &&
    db.prepare('select signoff from publication_plans where id=?').get(id)
  if (publication?.signoff && !publicationGaps(db, id).length) {
    for (let i = gaps.length - 1; i >= 0; i--)
      if (
        [
          'Imported findings alone do not establish full coverage',
          'Agent notes only. No browser batch or verification attached.',
        ].includes(gaps[i].reason)
      )
        gaps.splice(i, 1)
  }
  const count =
    (publication?.signoff ? 1 : 0) +
    rows.length +
    db
      .prepare('SELECT count(*) n FROM verification_members WHERE assignment=?')
      .get(id).n
  // Count engines only from actions actually recorded by managed browsers.
  const managed = db
    .prepare(
      `SELECT json_extract(o.detail,'$.engine') engine,
    count(distinct o.id) sessions, count(*) observations,
    count(distinct case when json_extract(o.detail,'$.identityVerified')=1 then o.id end) verifiedSessions
    FROM proof_members m JOIN observations o ON o.id=m.investigation
    WHERE m.group_id=? AND json_extract(o.detail,'$.engine') IN ('chromium','firefox','webkit')
    GROUP BY 1 ORDER BY 1`,
    )
    .all(id)
  return {
    count,
    browserCoverage: {
      managed,
      importedBatches: rows.filter((r) => r.state === 'imported').length,
      ...(managed.length
        ? {}
        : {
            notice:
              'No managed engine recorded. Explain any independent browser work, engines used and remaining gaps.',
          }),
    },
    gaps,
    retry: gaps
      .filter((g) => g.unit || g.publication)
      .map((g) => ({
        gap: hash([id, g]),
        area: g.area || 'publication',
        unit: g.unit || g.reason,
        status: g.status || 'pending',
        constraint: g.constraint,
        note: g.note,
        action:
          'Continue within budget. If impossible record the attempt, constraint and remaining work.',
      })),
    acknowledge: gaps.length ? hash([id, gaps]) : undefined,
  }
}
// Fit the exact wire format. Never trim evidence or worker instructions to make a report fit.
function draftAudit(db, assignment) {
  const rows = db
    .prepare(
      `SELECT f.id,f.key,f.body,f.reference,o.viewport,i.scope,i.demo,r.version,r.snapshot
    FROM proof_members m JOIN visitor_findings f ON m.investigation=f.id
    JOIN observations o ON o.id=f.id AND o.seq=f.seq JOIN investigations i ON i.id=f.id
    LEFT JOIN report_reviews r ON r.id=f.id AND r.key=f.key
    WHERE m.group_id=? AND f.reference IS NULL AND i.demo=0
      AND NOT EXISTS(SELECT 1 FROM staff_events e WHERE e.key=f.key)`,
    )
    .all(assignment)
  const rewrite = [],
    held = []
  for (const row of rows) {
    const s = JSON.parse(row.snapshot || '{}')
    if (
      s.grant ||
      s.blocked ||
      (s.decision && !['pending', 'draft'].includes(s.decision))
    )
      continue
    const d = s.draft || JSON.parse(row.body)
    const text = staffText(row, d, JSON.parse(row.scope).site.build)
    const ref = { id: row.id, key: row.key, version: row.version || 0 }
    if (row.viewport === 'terminal' || sensitive.test(text)) {
      held.push({
        ...ref,
        reason:
          row.viewport === 'terminal'
            ? 'Requires browser evidence'
            : 'Review private text',
      })
      continue
    }
    if (text.length > TEXT_LIMIT) {
      const fields = {
        title: d.title,
        observed: d.observed,
        expected: d.expected,
        steps: d.steps.split('\nWorker instructions: ')[0],
      }
      const excess = text.length - TEXT_LIMIT
      rewrite.push({
        ...ref,
        excess,
        maxFieldCharacters: Object.values(fields).join('').length - excess,
        ...fields,
      })
    }
  }
  return { limit: TEXT_LIMIT, rewrite, held, sent: false }
}
function staffText(row, d, build) {
  return [
    '[PP-' + row.key.slice(0, 20) + ']',
    d.title,
    'Observed ' + d.observed,
    'Expected ' + d.expected,
    'Steps ' + d.steps,
    [build, row.viewport, d.kind, d.severity, d.confidence].join(' / '),
    'Percy (Proof Parlour)',
  ].join('\n')
}
export function reporting(db, input, source) {
  const x = command.parse(input)
  const sql = (q) => db.prepare(q)
  const cli = source === 'cli'
  db.exec('PRAGMA busy_timeout=5000')
  if (!cli && ['publication-summary', 'publication-status'].includes(x.action))
    return publishing(db, x, false)
  if (x.action === 'queue' || x.action === 'sync-set')
    return verificationQueue(db, x.action === 'sync-set', source)
  db.exec('BEGIN IMMEDIATE')
  try {
    if (Object.hasOwn(recoveryCommands, x.action)) return recover(db, x, cli)
    if (Object.hasOwn(publishingCommands, x.action))
      return publishing(db, x, cli)
    if (Object.hasOwn(catalogCommands, x.action)) return catalog(db, x, cli)
    if (Object.hasOwn(qualityCommands, x.action))
      return qualityAction(db, x, cli)
    if (x.action === 'handoff') {
      const plan = sql(
        'SELECT destination,phase FROM proof_requirements JOIN proof_assignments ON id=assignment WHERE assignment=?',
      ).get(x.assignment)
      check(
        cli &&
          ['swarm', 'jira'].includes(plan?.destination) &&
          ['finished', 'limited'].includes(plan.phase),
        'Use a finished Swarm or Jira assignment from your terminal',
      )
      requireEnabled(process.env.PROOF_DB, plan.destination)
      const items = sql(
        `SELECT f.id,f.key,i.scope,r.version,r.snapshot FROM proof_members m JOIN visitor_findings f ON f.id=m.investigation JOIN investigations i ON i.id=f.id JOIN report_reviews r ON r.id=f.id AND r.key=f.key WHERE m.group_id=? AND f.reference IS NULL AND json_extract(r.snapshot,'$.decision')='approved' ORDER BY m.rowid,f.seq`,
      )
        .all(x.assignment)
        .map(({ id, key, version, scope, snapshot }) => ({
          id,
          key,
          version,
          build: JSON.parse(scope).site.build,
          report: draft.parse(JSON.parse(snapshot).draft),
        }))
      return {
        assignment: x.assignment,
        destination: plan.destination,
        sent: false,
        items,
      }
    }
    if (x.action === 'reconcile') {
      check(
        cli &&
          sql(
            "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
          ).get(x.assignment),
        'Reconcile an active assignment in your agent',
      )
      const result = reconcile(db, x.assignment)
      if (
        sql(
          'SELECT destination FROM proof_requirements WHERE assignment=?',
        ).get(x.assignment)?.destination === TOOL
      ) {
        const drafts = draftAudit(db, x.assignment)
        return {
          ...result,
          drafts,
          ...(drafts.rewrite.length
            ? {
                draftAction:
                  'Rewrite oversized local drafts with shorten and repeat draft-audit before handoff.',
              }
            : {}),
        }
      }
      return result
    }
    const freshReady = () =>
      !sql(
        'SELECT EXISTS(SELECT 1 FROM proof_assignments) OR EXISTS(SELECT 1 FROM investigations) OR EXISTS(SELECT 1 FROM runs) OR EXISTS(SELECT 1 FROM jobs) AS occupied',
      ).get().occupied
    if (x.action === 'staff-connection') {
      check(cli, 'Check routing from the project CLI')
      const site = studioSite()
      return { configured: !!site, site, sent: false }
    }
    if (x.action === 'fresh-ready') {
      check(cli, 'Check readiness in the terminal')
      // Do not disclose even the names of private files to the interviewer.
      const clean =
        !process.env.PROOF_LOCAL_PROJECT ||
        readdirSync(join(dirname(process.env.PROOF_DB), 'private'), {
          withFileTypes: true,
        }).every(
          (f) =>
            f.isFile() && ['staff-bridge.mjs', 'visitor.mjs'].includes(f.name),
        )
      return { ready: clean && freshReady() }
    }
    if (x.action === 'open') {
      const proofMode = x.proofMode ?? (x.checks ? 'regression' : undefined)
      check(
        !x.checks || proofMode === 'regression',
        'Use regression for receipt checks',
      )
      if (proofMode === 'fresh')
        check(
          freshReady(),
          'Fresh proof requires an empty reporting workspace. Choose a new project.',
        )
      check(cli, 'Start assignments in your agent')
      const destination =
        x.destination || (x.mode === 'local' ? 'local' : TOOL)
      requireEnabled(process.env.PROOF_DB, destination)
      const assignment = randomUUID()
      sql(
        "INSERT INTO proof_assignments VALUES(?,?,?,'active','Scope approved',unixepoch())",
      ).run(
        assignment,
        x.title,
        x.destination && x.destination !== TOOL ? 'local' : x.mode,
      )
      check(
        !(x.mode === 'local' && x.destination && x.destination !== 'local'),
        'Local-only scope',
      )
      sql('INSERT INTO proof_requirements VALUES(?,?,?)').run(
        assignment,
        JSON.stringify(x.personas),
        destination,
      )
      if (x.scope) openQuality(db, assignment, x.scope, x.followUpOf)
      if (x.followUpOf) {
        const prior = sql(
          "SELECT q.snapshot FROM proof_quality q JOIN proof_assignments a ON a.id=q.assignment WHERE a.id=? AND a.phase IN ('finished','limited')",
        ).get(x.followUpOf)
        check(
          x.scope &&
            proofMode !== 'fresh' &&
            prior &&
            JSON.parse(prior.snapshot).scope.build === x.scope.build,
          'Choose a completed proof on this build',
        )
        if (JSON.parse(prior.snapshot).limitations?.length)
          check(
            x.scope.prerequisites,
            'Check access, test records and permissions for each follow-up unit before opening',
          )
        sql(
          "UPDATE proof_quality SET snapshot=json_set(snapshot,'$.followUpOf',?) WHERE assignment=?",
        ).run(x.followUpOf, assignment)
      }
      if (proofMode)
        sql('INSERT INTO proof_modes VALUES(?,?)').run(assignment, proofMode)
      for (const i of x.checks || []) {
        check(
          !activeCheck(db, i.id, i.key),
          'Resume the existing verification assignment',
        )
        const found = sql(
          'SELECT f.reference,r.snapshot FROM visitor_findings f JOIN report_reviews r ON r.key=f.key AND r.id=f.id WHERE f.id=? AND f.key=?',
        ).get(i.id, i.key)
        check(
          found?.reference && ready(JSON.parse(found.snapshot)),
          'Refresh the original receipt before verification',
        )
        sql(
          'INSERT INTO verification_members(assignment,id,key) VALUES(?,?,?)',
        ).run(assignment, i.id, i.key)
      }
      return {
        assignment,
        proofMode,
        browserGuidance:
          'For browser checks start a managed session per engine and persona with ./parlour explore start FILE DIGEST ' +
          assignment +
          '. Keep private text and images out of all output. Record any independent fallback and limitations.',
      }
    }
    if (x.action === 'draft-audit') {
      check(cli, 'Use the local proofing worker')
      return draftAudit(db, x.assignment)
    }
    if (x.action === 'progress') {
      check(cli, 'Update assignments in your agent')
      let warning
      if (x.budget || x.coverage) {
        const { budget: b, coverage: v } = x
        const prior = lastBudget(db, x.assignment)
        if (b) {
          b.links ??= prior?.links ?? 0
          b.linkLimit ??= prior?.linkLimit
          if (prior) {
            check(
              b.loads >= prior.loads && b.links >= prior.links,
              'Retain cumulative browser and link counts',
            )
            const extended =
              b.limit !== prior.limit ||
              (prior.linkLimit !== undefined && b.linkLimit !== prior.linkLimit)
            if (extended)
              check(
                b.decision === 'extend' &&
                  (b.limit === null ||
                    (prior.limit !== null && b.limit >= prior.limit)) &&
                  (prior.linkLimit === undefined ||
                    b.linkLimit >= prior.linkLimit),
                'Confirm an extension before raising an allowance',
              )
          }
          check(
            b.linkLimit === undefined || b.links <= b.linkLimit,
            'Approved link allowance exceeded',
          )
        }
        if (
          v &&
          sql(
            "select 1 from sqlite_master where name='publication_plans'",
          ).get()
        ) {
          const sample = sql(
            "select count(*) n from publication_pages where id=? and state!='sampled-out'",
          ).get(x.assignment).n
          check(
            !sample || Object.values(v).every((n) => n <= sample),
            'Inspected counts exceed the selected sample',
          )
        }
        const signal = sql(
          "insert or ignore into proof_activity(assignment,at,kind,label) values(?,unixepoch(),'milestone',?)",
        )
        if (v)
          signal.run(
            x.assignment,
            'Coverage [articles=' +
              v.articles +
              ', desktop=' +
              v.desktop +
              ', phone=' +
              v.phone +
              '].',
          )
        if (b) {
          check(
            b.limit === null || b.loads <= b.limit,
            'Approved page budget exceeded',
          )
          const low =
            b.limit !== null &&
            (b.loads >= b.limit * 0.85 || b.loads + (b.estimate ?? 0) > b.limit)
          const linkLow =
            b.linkLimit !== undefined && b.links >= b.linkLimit * 0.85
          if (low || linkLow)
            warning = {
              remaining: b.limit === null ? null : b.limit - b.loads,
              remainingLinks:
                b.linkLimit === undefined ? undefined : b.linkLimit - b.links,
              next: 'Review remaining work. Pause the affected checks when their allowance runs out. Ask before extending.',
            }
          signal.run(
            x.assignment,
            'Budget · ' +
              b.loads +
              ' of ' +
              (b.limit ?? 'uncapped') +
              ' loads · ' +
              b.links +
              (b.linkLimit === undefined ? '' : ' of ' + b.linkLimit) +
              ' link checks' +
              (b.estimate === undefined
                ? ''
                : ' · ' + b.estimate + ' estimated loads') +
              (low || linkLow ? ' · Review remaining scope' : ''),
          )
        }
      }
      check(
        sql(
          "UPDATE proof_assignments SET phase=?,note=?,updated=unixepoch() WHERE id=? AND phase='active'",
        ).run(x.phase, x.note, x.assignment).changes,
        'Unknown or closed assignment',
      )
      for (const id of x.members) {
        check(
          sql('SELECT 1 FROM investigations WHERE id=?').get(id),
          'Unknown investigation',
        )
        sql('INSERT OR IGNORE INTO proof_members VALUES(?,?)').run(
          id,
          x.assignment,
        )
        check(
          sql(
            'SELECT 1 FROM proof_members WHERE investigation=? AND group_id=?',
          ).get(id, x.assignment),
          'Investigation belongs to another assignment',
        )
      }
      if (x.phase !== 'active')
        check(
          !sql(
            "SELECT 1 FROM proof_members m JOIN investigations i ON i.id=m.investigation WHERE group_id=? AND state='running' AND expires>unixepoch() AND heartbeat>=unixepoch()-45",
          ).get(x.assignment),
          'Close the browser investigation first',
        )
      if (['finished', 'limited'].includes(x.phase)) {
        const audit = reconcile(db, x.assignment)
        check(
          !audit.retry.some(
            (g) => g.status === 'pending' && g.area !== 'publication',
          ),
          'Assess every remaining check or record a concrete blocker before closure',
        )
        check(
          audit.count ||
            (x.phase === 'limited' &&
              sql(
                "SELECT 1 FROM proof_quality WHERE assignment=? AND json_array_length(snapshot,'$.reviews')>0",
              ).get(x.assignment)),
          'Attach evidence or verification checks first',
        )
        check(
          !audit.gaps.length || x.phase === 'limited',
          'Unverified access or incomplete evidence. Run reconcile and resolve gaps before finishing.',
        )
        check(
          !audit.gaps.length || x.acknowledge === audit.acknowledge,
          'Run reconcile, review the gaps and retry missing work. For unavoidable limitations include the current acknowledge digest and explain why.',
        )
        if (audit.retry.length) {
          const reasons = x.limitations || []
          check(
            reasons.length === audit.retry.length &&
              audit.retry.every((g) => reasons.some((r) => r.gap === g.gap)),
            'Retry recoverable checks first. Each remaining gap from reconcile.retry needs a specific limitation, attempt and remaining work.',
          )
          sql(
            "UPDATE proof_quality SET snapshot=json_set(snapshot,'$.limitations',json(?)) WHERE assignment=?",
          ).run(
            JSON.stringify(
              audit.retry.map((g) => ({
                ...g,
                ...reasons.find((r) => r.gap === g.gap),
              })),
            ),
            x.assignment,
          )
        }
        const members = sql(
          'SELECT status FROM verification_members WHERE assignment=?',
        ).all(x.assignment)
        check(
          members.every((m) =>
            ['Verified by Percy', 'Still broken', 'Blocked'].includes(m.status),
          ),
          'Every selected report needs a verdict or blocker',
        )
        check(
          x.phase === 'limited' || !members.some((m) => m.status === 'Blocked'),
          'Finish with limitations when blocked',
        )
      }
      if (warning && x.phase === 'active') return { phase: x.phase, ...warning }
      if (x.phase === 'finished' || x.phase === 'limited') {
        const dest = sql(
          'SELECT destination FROM proof_requirements WHERE assignment=?',
        ).get(x.assignment)?.destination
        if (dest === TOOL) {
          const audit = draftAudit(db, x.assignment)
          if (audit.rewrite.length)
            return {
              phase: x.phase,
              next: 'Shorten the listed drafts locally now, then repeat draft-audit before reporting completion.',
              ...audit,
            }
        }
      }
      return { phase: x.phase }
    }
    if (['capture-space', 'clear-captures'].includes(x.action)) {
      check(
        cli &&
          sql('SELECT 1 FROM proof_assignments WHERE id=?').get(x.assignment),
        'Use the assignment workspace',
      )
      const parent = join(dirname(process.env.PROOF_DB), 'private')
      mkdirSync(parent, { mode: 0o700, recursive: true })
      check(lstatSync(parent).isDirectory(), 'Check private folder')
      const dir = join(parent, 'proof-captures-' + x.assignment)
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      const stat = lstatSync(dir)
      check(
        stat.isDirectory() &&
          stat.uid === process.getuid() &&
          !(stat.mode & 0o077),
        'Unsafe capture folder',
      )
      if (
        x.action === 'capture-space' &&
        sql(
          "select 1 from proof_assignments where id=? and phase='active'",
        ).get(x.assignment)
      ) {
        // The observer starts reading after this command releases its transaction.
        const helper = spawn(
          process.execPath,
          [
            fileURLToPath(new URL('./activity.mjs', import.meta.url)),
            '--captures',
            x.assignment,
          ],
          {
            detached: true,
            stdio: 'ignore',
            env: { PROOF_DB: process.env.PROOF_DB },
          },
        )
        helper.on('error', () =>
          console.error(
            'Capture activity unavailable. Continue posting milestones.',
          ),
        )
        helper.unref()
      }
      let removed = 0
      if (x.action === 'clear-captures') {
        for (const file of readdirSync(dir, { withFileTypes: true })) {
          if (
            !file.isFile() ||
            !/^[a-zA-Z0-9_-]+[.](png|jpe?g|webp)$/i.test(file.name)
          )
            continue
          unlinkSync(join(dir, file.name))
          removed++
        }
      }
      return {
        dir,
        removed,
        remaining: readdirSync(dir).length,
        ...(x.action === 'capture-space'
          ? { activityModule: new URL('./activity.mjs', import.meta.url).href }
          : {}),
      }
    }
    if (x.action === 'staff-route') {
      requireEnabled(process.env.PROOF_DB, TOOL)
      const site = studioSite()
      check(
        source === 'studio' && site && site.target === x.target,
        'Check Studio routing',
      )
      db.exec(
        'CREATE TABLE IF NOT EXISTS staff_route_history(assignment TEXT PRIMARY KEY, target TEXT, changed INTEGER)',
      )
      for (const id of x.assignments) {
        const batches = sql(
          `SELECT i.scope,i.demo,i.state FROM proof_members m JOIN investigations i ON i.id=m.investigation WHERE m.group_id=?`,
        ).all(id)
        check(
          batches.length &&
            batches.every((b) => !b.demo && studioMatch(b, site)),
          'Wrong site or evidence',
        )
        check(
          !sql(`SELECT 1 FROM proof_members m JOIN visitor_findings f ON f.id=m.investigation
          LEFT JOIN report_reviews r ON f.id=r.id AND f.key=r.key
          WHERE m.group_id=? AND (f.reference IS NOT NULL OR json_extract(r.snapshot,'$.grant') IS NOT NULL OR EXISTS (SELECT 1 FROM staff_events e WHERE e.key=f.key))`).get(
            id,
          ),
          'Resolve previous delivery first',
        )
        check(
          sql(
            "UPDATE proof_assignments SET mode='review' WHERE id=? AND mode='local' AND phase IN ('finished','limited')",
          ).run(id).changes === 1,
          'Requires closed local proof',
        )
        check(
          sql(
            "UPDATE proof_requirements SET destination=? WHERE assignment=? AND destination='local'",
          ).run(TOOL, id).changes === 1,
          'Not local',
        )
        sql('INSERT INTO staff_route_history VALUES(?,?,unixepoch())').run(
          id,
          site.target,
        )
      }
      return { sent: false }
    }
    if (x.action === 'proof-guidance') {
      check(
        sql('SELECT 1 FROM proof_assignments WHERE id=?').get(x.assignment),
        'Unknown assignment',
      )
      const current = sql(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='proof_guidance'",
      ).get()
        ? sql('SELECT text,version FROM proof_guidance WHERE assignment=?').get(
            x.assignment,
          )
        : null
      if (x.text === undefined) return current ?? { text: '', version: 0 }
      check(
        x.version === (current?.version ?? 0) &&
          !sensitive.test(x.text) &&
          !/[\r\n\0]/.test(x.text),
        'Check instruction version and privacy',
      )
      db.exec(
        'CREATE TABLE IF NOT EXISTS proof_guidance(assignment TEXT PRIMARY KEY REFERENCES proof_assignments(id),text TEXT NOT NULL,version INTEGER NOT NULL)',
      )
      sql('INSERT OR REPLACE INTO proof_guidance VALUES(?,?,?)').run(
        x.assignment,
        x.text,
        x.version + 1,
      )
      return { text: x.text, version: x.version + 1 }
    }
    const here = policy()
    if (x.action === 'bulk-review') {
      check(
        new Set(x.items.map((i) => i.id + ':' + i.key)).size === x.items.length,
        'Repeated selection',
      )
      const combine = x.decision === 'combine'
      const chosen = x.items.map((i) => {
        const row = sql(
          `SELECT r.snapshot,coalesce(r.version,0) version,f.body,f.reference,o.route,o.language,i.scope,i.state,m.group_id,a.phase FROM visitor_findings f JOIN observations o ON o.id=f.id AND o.seq=f.seq JOIN investigations i ON i.id=f.id JOIN proof_members m ON m.investigation=f.id JOIN proof_assignments a ON a.id=m.group_id LEFT JOIN report_reviews r ON r.id=f.id AND r.key=f.key WHERE f.id=? AND f.key=?`,
        ).get(i.id, i.key)
        check(
          row &&
            row.version === i.version &&
            !row.reference &&
            ['limited', 'finished'].includes(row.phase) &&
            !sql('SELECT 1 FROM staff_events WHERE key=?').get(i.key),
          'Refresh unfiled findings',
        )
        const { s } = read(row)
        check(
          !s.blocked &&
            !s.grant &&
            !s.combined &&
            ['approved', 'pending', 'draft'].includes(s.decision),
          'Resolve blocked or grouped reports first',
        )
        return { i, s, row, site: JSON.parse(row.scope).site }
      })
      const first = chosen[0]
      if (combine) {
        check(
          chosen.length > 1 &&
            chosen.every(
              ({ site, s, row }) =>
                row.group_id === first.row.group_id &&
                site.origin === first.site.origin &&
                site.build === first.site.build &&
                s.draft.kind === first.s.draft.kind &&
                row.language === first.row.language &&
                (!s.page.origin ||
                  !first.s.page.origin ||
                  s.page.origin === first.s.page.origin),
            ),
          'Choose one site, build, language and report type',
        )
        const paths = [
          ...new Set(chosen.map(({ s, row }) => s.page.route || row.route)),
        ]
        check(
          paths.every((v) => /^\/(?!\/)[a-zA-Z0-9_./~-]*$/.test(v)),
          'Use public paths',
        )
        first.s.combined = chosen
          .slice(1)
          .map(({ i, row, s }) => ({ ...i, route: s.page.route || row.route }))
        if (paths.length > 1)
          first.s.draft.steps += '\nAlso affected: ' + paths.slice(1).join(', ')
        draft.parse(first.s.draft)
      }
      chosen.forEach(({ s, i }, n) => {
        delete s.distinct
        s.decision =
          x.decision === 'defer'
            ? 'deferred'
            : combine && !n
              ? 'draft'
              : 'dismissed'
        if (combine && n) s.combinedInto = first.i
        const body = JSON.stringify(s)
        sql('INSERT OR REPLACE INTO report_reviews VALUES(?,?,?,?)').run(
          i.id,
          i.key,
          i.version + 1,
          body,
        )
        sql('INSERT INTO report_history VALUES(?,?,?,?,?,unixepoch(),?)').run(
          i.id,
          i.key,
          i.version + 1,
          'bulk ' + x.decision,
          source,
          body,
        )
      })
      return { updated: chosen.length, sent: false }
    }
    if (x.action === 'history')
      return sql(
        'SELECT version,action,source,at,snapshot FROM report_history WHERE id=? AND key=? ORDER BY version',
      ).all(x.id, x.key)
    const rows = sql(
      'SELECT f.*,o.detail,o.route,o.language,o.viewport,i.scope,i.demo,i.state,r.version,r.snapshot,a.mode,a.phase,m.group_id FROM visitor_findings f JOIN observations o ON o.id=f.id AND o.seq=f.seq JOIN investigations i ON f.id=i.id LEFT JOIN report_reviews r ON r.id=f.id AND r.key=f.key LEFT JOIN proof_members m ON m.investigation=f.id LEFT JOIN proof_assignments a ON a.id=m.group_id WHERE f.id=? ORDER BY f.seq',
    ).all(x.id)
    function read(row) {
      const original = JSON.parse(row.body)
      delete original.evidence
      const s = row.snapshot
        ? JSON.parse(row.snapshot)
        : {
            draft: original,
            decision: 'pending',
            note: '',
            page: {
              origin:
                row.state === 'imported'
                  ? ''
                  : JSON.parse(row.scope).site.origin,
              route: row.state === 'imported' ? '' : row.route,
              language: row.language,
            },
          }
      s.page.origin = here.current(s.page.origin)
      // Suggest only canonical app paths for bound imports. Keep the evidence immutable.
      const profile = studioSite()
      if (
        row.state === 'imported' &&
        studioMatch(row, profile) &&
        !row.reference &&
        !s.page.origin &&
        !s.page.route &&
        !s.page.language &&
        ['draft', 'pending'].includes(s.decision)
      ) {
        const page = policy().resolvePage(profile, row.route)
        if (page) s.page = { ...page, language: row.language || page.language }
      }
      return { s, original }
    }
    if (x.action === 'grant-set') {
      check(
        cli && new Set(x.items.map((i) => i.key)).size === x.items.length,
        'Authorize distinct previews in the terminal',
      )
      for (const i of x.items) {
        const r = rows.find((row) => row.key === i.key)
        check(r && !r.reference && r.version === i.version, 'Refresh the batch')
        const { s } = read(r)
        const plan = preview(db, r, s)
        check(
          plan.operation === 'create' && plan.token === i.token,
          'Preview changed',
        )
        s.grant = i.token
        const body = JSON.stringify(s)
        sql(
          'UPDATE report_reviews SET version=?,snapshot=? WHERE id=? AND key=?',
        ).run(i.version + 1, body, x.id, i.key)
        sql('INSERT INTO report_history VALUES(?,?,?,?,?,unixepoch(),?)').run(
          x.id,
          i.key,
          i.version + 1,
          'authorized create',
          source,
          body,
        )
      }
      return { authorized: x.items.length, sent: false }
    }
    const hints =
      x.action === 'list' &&
      !cli &&
      rows.every((r) => ['finished', 'limited'].includes(r.phase))
        ? reviewHints(db, rows)
        : null
    const retryAt = () =>
      sql(
        "SELECT max(CAST(substr(action,13) AS INTEGER)) AS until FROM report_history WHERE action LIKE 'retry after %' AND at >= unixepoch()-86400",
      ).get().until || 0
    if (x.action === 'list')
      return {
        retryAt: retryAt(),
        studioSite:
          source === 'studio' &&
          rows.length &&
          rows.every(
            (r) =>
              !r.demo &&
              studioMatch(r, studioSite()) &&
              ['finished', 'limited'].includes(r.phase),
          )
            ? studioSite()
            : undefined,
        items: rows.map((row) => {
          const { s, original } = read(row)
          const { packet, input, approval, ...plan } = preview(db, row, s)
          if (!row.reference && ['draft', 'pending'].includes(s.decision)) {
            const local = preview(db, row, { ...s, decision: 'approved' })
            plan.text = local.text
            if (local.blocked?.startsWith('Source review only.'))
              plan.blocked = local.blocked
            const long = tooLong(local.text, TEXT_LIMIT)
            if (long) plan.blocked = long
          }
          const events = sql(
            'SELECT operation,state,reference,at FROM staff_events WHERE key=? ORDER BY at DESC',
          ).all(row.key)
          return {
            ...s,
            ...hints?.(row, s.draft),
            corroborates: JSON.parse(row.detail || '{}').corroborates,
            key: row.key,
            version: row.version || 0,
            seq: row.seq,
            route: row.route,
            viewport:
              /^code only[,.: ]/i.test(original.steps) &&
              row.state === 'imported'
                ? 'terminal'
                : row.viewport,
            reference: row.reference,
            original,
            duplicate:
              !row.reference && source === 'studio'
                ? matchingReceipt(db, row, s.draft)
                : undefined,
            plan,
            events,
          }
        }),
      }
    const row = rows.find((r) => r.key === x.key)
    check(
      row && (row.version || 0) === x.version,
      'Finding changed. Refresh before editing.',
    )
    const { s } = read(row)
    const save = (action) => {
      const body = JSON.stringify(s)
      sql('INSERT OR REPLACE INTO report_reviews VALUES(?,?,?,?)').run(
        x.id,
        x.key,
        x.version + 1,
        body,
      )
      sql('INSERT INTO report_history VALUES(?,?,?,?,?,unixepoch(),?)').run(
        x.id,
        x.key,
        x.version + 1,
        action,
        source,
        body,
      )
      if (action.startsWith('verification '))
        track(
          db,
          x.id,
          x.key,
          s.verification.state,
          x.version + 1,
          s.verification.build,
        )
      return { version: x.version + 1, action }
    }
    if (['begin-check', 'finish-check', 'block-check'].includes(x.action)) {
      check(
        cli &&
          row.reference &&
          !row.demo &&
          row.mode !== 'local' &&
          (ready(s) || x.action === 'block-check'),
        'Use the agent on an eligible live report',
      )
      const assignment = activeCheck(db, x.id, x.key)
      check(assignment, 'Open a verification assignment with checks first')
      const prior = s.verification
      if (x.action === 'block-check') {
        check(!sensitive.test(x.reason), 'Remove sensitive details')
        s.verification = {
          assignment,
          state: 'Blocked',
          reason: x.reason,
          at: now(),
          build: s.remote?.deployment || prior?.build,
        }
        return save('verification blocked')
      }
      check(
        now() - s.checked <= 3600,
        'Refresh ' + TOOL_NAME + ' before retesting',
      )
      if (x.action === 'begin-check') {
        check(
          !/^(unknown|latest|unspecified)$/i.test(x.build),
          'Confirm the deployed build',
        )
        check(
          prior?.assignment !== assignment ||
            phase(s) !== 'Verification in progress',
          'Resume the open check',
        )
        check(!s.follow && !s.grant, 'Resolve the existing handoff first')
        check(
          x.origin === s.page.origin && new URL(x.origin).protocol === 'https:',
          'Wrong environment',
        )
        check(
          ![x.build, x.buildSource, x.role].some((v) => sensitive.test(v)),
          'Use safe build and role labels',
        )
        check(
          !s.remote.deployment || s.remote.deployment === x.build,
          'Deployment mismatch',
        )
        const scope = JSON.parse(row.scope)
        check(
          scope.tool || !scope.persona || scope.persona === x.role,
          'Wrong persona',
        )
        delete s.retest
        s.verification = {
          state: 'Verification in progress',
          assignment,
          startedAt: Date.now(),
          attempt: randomUUID(),
          at: now(),
          build: x.build,
          buildSource: x.buildSource,
          role: x.role,
          origin: x.origin,
          language: s.page.language,
          viewport: row.viewport,
        }
        return {
          ...save('verification started'),
          check: s.verification,
          steps: s.draft.steps,
          expected: s.draft.expected,
        }
      }
      const e = x.evidence
      check(
        phase(s) === 'Verification in progress' &&
          prior?.assignment === assignment &&
          prior?.attempt === x.attempt &&
          e.attempt === x.attempt,
        'Stale verification attempt',
      )
      check(
        e.captured >= prior.startedAt &&
          e.captured <= s.lastReadStarted &&
          e.build === prior.build &&
          e.origin === prior.origin &&
          e.viewport === prior.viewport &&
          e.language === prior.language,
        'Check evidence and refresh the receipt after browser capture',
      )
      check(
        !sensitive.test(x.observed + ' ' + x.regression),
        'Remove sensitive details',
      )
      s.verification = {
        ...prior,
        state: x.verdict === 'pass' ? 'Verified by Percy' : 'Still broken',
        at: now(),
        observed: x.observed,
        regression: x.regression,
        evidence: e,
      }
      return save('verification verdict')
    }
    if (x.action === 'sync') {
      check(row.mode !== 'local' && !row.demo, 'Local proof only')
      check(
        row.reference && isAbsolute(adapter() || ''),
        'A linked ' + TOOL_NAME + ' report is required',
      )
      requireDelivery(JSON.parse(row.scope).site.origin, TOOL)
      requireEnabled(process.env.PROOF_DB, TOOL)
      const request = {
        operation: 'inbox',
        destination: TOOL,
        reference: row.reference,
        key: x.key,
        event: hash(['inbox', x.key, row.reference]),
      }
      const requestedAt = Date.now()
      const raw = execFileSync(adapter(), [], {
        input: JSON.stringify(request),
        encoding: 'utf8',
        timeout: 12000,
        maxBuffer: 16384,
        stdio: 'pipe',
      })
      const remote = remoteReport.parse(JSON.parse(raw))
      check(remote.reference === row.reference, 'Wrong receipt')
      syncStatus(db, x.id, x.key, s, remote, requestedAt)
      return save('sync')
    }
    if (x.action === 'shorten') {
      check(
        cli &&
          !row.reference &&
          !row.demo &&
          !s.grant &&
          !s.blocked &&
          ['pending', 'draft', 'approved'].includes(s.decision) &&
          !sql('SELECT 1 FROM staff_events WHERE key=?').get(row.key) &&
          !matchingReceipt(db, row, s.draft),
        'Only unfiled drafts without prior attempts can be shortened',
      )
      const render = () => preview(db, row, { ...s, decision: 'approved' }).text
      const before = render()
      const label = '\nWorker instructions: '
      const suffix = s.draft.steps.includes(label)
        ? s.draft.steps.slice(s.draft.steps.lastIndexOf(label))
        : ''
      check(
        before?.length > TEXT_LIMIT && !x.steps.includes(label),
        'Only shorten over-limit previews. Instructions are retained automatically.',
      )
      s.beforeShorten ??= s.draft
      s.draft = draft.parse({
        ...s.draft,
        title: x.title,
        observed: x.observed,
        expected: x.expected,
        steps: x.steps + suffix,
      })
      s.decision = 'draft'
      const after = render()
      check(
        after && after.length <= TEXT_LIMIT && !sensitive.test(after),
        'Check length or sensitive text',
      )
      return {
        ...save('shortened for review'),
        length: after.length,
        sent: false,
      }
    }
    if (x.action === 'resolve-hold') {
      const site = studioSite()
      check(
        source === 'studio' &&
          site &&
          row.mode === 'review' &&
          !row.demo &&
          studioMatch(row, site) &&
          ['limited', 'finished'].includes(row.phase) &&
          s.page.origin === site.origin &&
          (!site.prefix ||
            s.page.route === site.prefix ||
            s.page.route.startsWith(site.prefix + '/')) &&
          !row.reference &&
          (x.choice === 'receipt'
            ? sql(
                "SELECT 1 FROM staff_events WHERE key=? AND operation='create' AND state='unconfirmed'",
              ).get(row.key)
            : s.blocked === 'duplicate' &&
              !sql('SELECT 1 FROM staff_events WHERE key=?').get(row.key)),
        'Refresh the held report',
      )
      const plan = preview(db, row, s)
      check(
        plan.token && plan.operation === 'create',
        'Check the original preview',
      )
      if (x.choice === 'receipt') {
        db.exec('COMMIT')
        return deliver(db, plan.packet, ['create', plan.approval], plan.input, {
          receiptOnly: true,
        })
      }
      if (x.choice === 'compare') {
        db.exec('COMMIT')
        const result = deliver(
          db,
          plan.packet,
          ['create', plan.approval],
          plan.input,
          { lookupOnly: true },
        )
        db.exec('BEGIN IMMEDIATE')
        check(
          sql('SELECT version FROM report_reviews WHERE id=? AND key=?').get(
            x.id,
            x.key,
          )?.version === x.version &&
            !sql('SELECT 1 FROM staff_events WHERE key=?').get(row.key),
          'Refresh the draft',
        )
        s.matches = result.matches
        return save('compared potential duplicates')
      }
      delete s.grant
      delete s.distinct
      if (x.choice === 'distinct') {
        check(
          s.matches?.length && s.matches.every((m) => !m.exact),
          'Compare each near match first',
        )
        s.distinct = s.matches
        s.decision = 'approved'
      } else s.decision = x.choice === 'edit' ? 'draft' : 'dismissed'
      if (s.decision === 'dismissed')
        s.note =
          'Dismissed as a duplicate of ' +
          TOOL_NAME +
          ' ' +
          (s.matches || []).map((m) => '#' + m.reference).join(', ') +
          '.'
      delete s.matches
      delete s.blocked
      return save('duplicate review ' + x.choice)
    }
    if (x.action === 'save') {
      if (x.disposition) {
        check(
          x.decision === 'dismissed' &&
            (x.disposition === 'dismiss' ||
              row.viewport === 'terminal' ||
              (row.state === 'imported' &&
                /^code only[,.: ]/i.test(JSON.parse(row.body).steps))) &&
            !s.blocked &&
            !s.grant &&
            !s.combined &&
            !row.reference &&
            !sql('SELECT 1 FROM staff_events WHERE key=?').get(row.key) &&
            !matchingReceipt(db, row, s.draft),
          'Resolve the delivery or combined review first',
        )
        s.disposition = x.disposition
        s.decision = 'dismissed'
        return save(x.disposition === 'keep' ? 'kept locally' : 'dismissed')
      }
      if (s.disposition) {
        check(
          x.decision === 'draft' &&
            !row.reference &&
            !sql('SELECT 1 FROM staff_events WHERE key=?').get(row.key),
          'Restore to drafts before editing',
        )
        delete s.disposition
        s.decision = 'draft'
        return save('restored to drafts')
      }
      delete s.matches
      delete s.distinct
      check(!row.reference, 'Already filed. Follow up on the original.')
      Object.assign(s, {
        draft: x.draft,
        page: x.page,
        decision: x.decision,
        note: x.note,
      })
      delete s.grant
      delete s.blocked
      return save(x.decision)
    }
    if (x.action === 'revoke') {
      delete s.grant
      delete s.follow
      return save('revoked')
    }
    if (x.action === 'follow') {
      check(row.reference && s.remote, 'Refresh ' + TOOL_NAME + ' first')
      delete s.grant
      if (x.operation === 'retest' && s.verification)
        check(
          s.verification.state === 'Still broken' &&
            s.verification.build === x.build,
          'Use the failed verification build',
        )
      if (x.operation === 'passed')
        check(
          !s.verification,
          'Record an evidence-backed verdict through verification',
        )
      const note = x.note
      if (x.operation === 'passed') {
        s.retest = { build: x.build, note, at: Math.floor(Date.now() / 1000) }
        delete s.follow
        return save('passed locally')
      }
      check(
        x.operation === 'answer'
          ? s.remote.status === 'needs_info' && s.remote.question
          : s.remote.canReportFailure && note.startsWith('Still wrong: '),
        'Check the current question or retest instructions',
      )
      s.follow = { operation: x.operation, build: x.build, note }
      return save('prepared ' + x.operation)
    }
    const plan = preview(db, row, s)
    check(
      plan.token && plan.token === x.token,
      plan.blocked || 'Review the current preview first',
    )
    if (x.action === 'grant') {
      check(cli, 'Authorize the exact preview in the terminal')
      s.grant = x.token
      return save('authorized ' + plan.operation)
    }
    if (x.action === 'studio-create') {
      const site = studioSite()
      check(
        source === 'studio' &&
          site &&
          plan.operation === 'create' &&
          row.mode === 'review' &&
          studioMatch(row, site) &&
          ['limited', 'finished'].includes(row.phase) &&
          sql(
            'SELECT destination FROM proof_requirements WHERE assignment=?',
          ).get(row.group_id)?.destination === TOOL &&
          s.page.origin === site.origin &&
          (!site.prefix ||
            s.page.route === site.prefix ||
            s.page.route.startsWith(site.prefix + '/')) &&
          !matchingReceipt(db, row, s.draft) &&
          !s.blocked &&
          !row.reference,
        'Review site, duplicate and routing before delivery',
      )
    } else
      check(
        x.action === 'send' && plan.authorized,
        'Terminal authorization required',
      )
    if (plan.operation === 'create') {
      const until = retryAt()
      if (until > Date.now() / 1000) return { sent: false, retryAt: until }
    }
    delete s.grant
    delete s.blocked
    save('requested ' + plan.operation)
    db.exec('COMMIT')
    const result = deliver(
      db,
      plan.packet,
      [plan.operation, plan.approval],
      plan.input,
      { distinct: plan.operation === 'create' ? s.distinct : undefined },
    )
    db.exec('BEGIN IMMEDIATE')
    if (result.retryAt) {
      if (
        sql('SELECT version FROM report_reviews WHERE id=? AND key=?').get(
          x.id,
          x.key,
        )?.version ===
        x.version + 1
      ) {
        x.version++
        save('retry after ' + result.retryAt)
      }
      return result
    }
    if (
      (result.confirmed || result.blocked) &&
      sql('SELECT version FROM report_reviews WHERE id=? AND key=?').get(
        x.id,
        x.key,
      )?.version ===
        x.version + 1
    ) {
      x.version++
      delete s.follow
      s.blocked = result.blocked
      s.matches = result.matches
      if (result.blocked) delete s.distinct
      save(
        result.blocked
          ? 'held ' + result.blocked
          : 'confirmed ' + plan.operation,
      )
    }
    return result
  } catch (e) {
    if (db.isTransaction) db.exec('ROLLBACK')
    if (x.action === 'sync')
      throw Error(
        'Status unavailable. Check the adapter and original reference.',
      )
    throw e
  } finally {
    if (db.isTransaction) db.exec('COMMIT')
  }
}
