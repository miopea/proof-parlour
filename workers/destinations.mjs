// One operator-owned binding per workspace. Never accept an endpoint or credential from a report.
import { DatabaseSync } from 'node:sqlite'
import { realpathSync, statSync, existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { policy } from './policy.mjs'
import { credential, held, protectedFile, secret } from './integrations.mjs'
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const check = (ok, msg) => {
  if (!ok) throw Error(msg)
}
const base = {
  version: z.literal(1),
  project: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  origin: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
  assignments: z.array(z.uuid()).min(1),
  importTarget: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/)
    .optional(),
  codeOnly: z.boolean().default(false),
  instructions: z.string().max(500).default(''),
  credential: credential.optional(),
}
const config = z.discriminatedUnion('provider', [
  z.strictObject({
    ...base,
    provider: z.literal('github'),
    repository: z.string().regex(/^[\w-]+\/[\w-][\w.-]*$/),
    labels: z.array(z.string().min(1).max(50)).max(10).default([]),
  }),
  z.strictObject({
    ...base,
    provider: z.literal('http'),
    endpoint: z.string().regex(/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_/-]+$/),
  }),
])
const tokenOf = (c, root) =>
  secret(c.credential ?? { file: 'destination.token' }, join(root, 'private'))
function hasToken(c, root) {
  try {
    return !!tokenOf(c, root)
  } catch {
    return false
  }
}
export function connectionStatus(root) {
  try {
    const c = binding(root, [])
    if (!c) return undefined
    return {
      label: c.label,
      origin: c.origin,
      count: c.assignments.length,
      codeOnly: c.codeOnly,
      credential: hasToken(c, root),
      provider: c.provider,
    }
  } catch {
    return { error: true }
  }
}
function binding(root, assignments) {
  const path = join(root, 'private', 'destination.json')
  if (!existsSync(path)) return
  try {
    const c = config.parse(JSON.parse(protectedFile(path)))
    check(
      c.project === basename(root) &&
        assignments.every((a) => c.assignments.includes(a)),
      'Workspace not bound',
    )
    return {
      ...c,
      label:
        c.provider === 'github'
          ? 'GitHub Issues · ' + c.repository
          : 'HTTP · ' + c.endpoint,
    }
  } catch {
    throw Error(
      'Check the private destination profile and approved assignments',
    )
  }
}
// Reads the destination's answer to an ordinary request. No report leaves this machine.
export async function checkDestination(root, transport = fetch) {
  const c = binding(root, []),
    github = c.provider === 'github'
  const response = await transport(
    github ? 'https://api.github.com/repos/' + c.repository : c.endpoint,
    {
      method: github ? 'GET' : 'HEAD',
      signal: AbortSignal.timeout(10000),
      redirect: 'error',
      headers: {
        Authorization: 'Bearer ' + tokenOf(c, root),
        'User-Agent': 'ProofParlour',
      },
    },
  )
  if ([401, 403].includes(response.status))
    return { ok: false, message: 'The destination refused this token.' }
  if (github) {
    if (!response.ok)
      return {
        ok: false,
        message: 'GitHub shows no such repository to this token.',
      }
    const { has_issues } = await response.json()
    return has_issues
      ? {
          ok: true,
          message:
            'GitHub accepted the token for this repository. Permission to create issues shows only when you send.',
        }
      : { ok: false, message: 'Issues are turned off in this repository.' }
  }
  // Many receivers accept only POST, so 405 still shows that one is there.
  return response.ok || response.status === 405
    ? {
        ok: true,
        message:
          'The receiver answered. Whether it accepts reports shows only when you send.',
      }
    : { ok: false, message: 'The receiver answered ' + response.status + '.' }
}
const unsafe =
  /\bBearer\s+\S+|(?:password|cookie|token|secret|api[-_ ]?key)\s*[:=]\s*\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|-----BEGIN .*PRIVATE KEY|github_pat_|gh[porsu]_/i
function findings(db, assignments) {
  const query = db.prepare(
    "SELECT f.id,f.key,f.body,o.route,o.language,o.viewport,i.scope,r.snapshot,r.version,p.destination,a.mode FROM proof_members m JOIN proof_assignments a ON a.id=m.group_id JOIN proof_requirements p ON p.assignment=a.id JOIN investigations i ON i.id=m.investigation JOIN visitor_findings f ON f.id=i.id JOIN observations o ON o.id=f.id AND o.seq=f.seq LEFT JOIN report_reviews r ON r.id=f.id AND r.key=f.key WHERE a.id=? AND a.phase IN ('limited','finished') AND i.demo=0 AND f.reference IS NULL ORDER BY m.rowid,f.seq,f.key",
  )
  const seen = new Set()
  return assignments
    .flatMap((a) => query.all(a))
    .flatMap((r) => {
      const review = JSON.parse(r.snapshot || '{}'),
        scope = JSON.parse(r.scope),
        site = scope.site,
        original = JSON.parse(r.body)
      const id = hash([r.id, r.key])
      if (
        seen.has(id) ||
        review.blocked ||
        review.combinedInto ||
        review.grant ||
        !['draft', 'pending', 'approved'].includes(review.decision ?? 'draft')
      )
        return []
      seen.add(id)
      const d = review.draft || original
      const code =
        r.viewport === 'terminal' || /^code only[,.: ]/i.test(original.steps)
      const report = {
        version: 1,
        id,
        title: d.title,
        observed: d.observed,
        expected: d.expected,
        steps: d.steps,
        severity: d.severity,
        language: r.language,
        build: site.build,
        route: r.route,
        evidence: code
          ? 'Code only — browser impact unverified'
          : scope.tool
            ? 'Imported ' + scope.tool
            : 'Browser',
      }
      return [
        {
          report,
          origin: site.origin,
          local: r.destination === 'local',
          revision: r.version ?? 0,
        },
      ]
    })
}
export function markdown(r) {
  return [
    '## ' + r.title,
    r.evidence + ' · ' + r.severity + ' · ' + r.language,
    'Build ' + r.build + ' · ' + r.route,
    'Observed\n' + r.observed,
    'Expected\n' + r.expected,
    'Steps\n' + r.steps,
    r.instructions && 'Instructions\n' + r.instructions,
    'Proof Parlour ' + r.id,
  ]
    .filter(Boolean)
    .join('\n\n')
}
const input = z.strictObject({
  action: z.enum(['list', 'preview', 'send']),
  assignments: z.array(z.uuid()).min(1).max(40),
  ids: z
    .array(z.string().regex(/^[0-9a-f]{64}$/))
    .min(1)
    .max(100)
    .optional(),
  approval: z.uuid().optional(),
  confirmed: z.literal(true).optional(),
})
export async function destinations(database, request, transport = fetch) {
  const x = input.parse(request),
    root = dirname(database),
    { allows } = policy(database)
  const db = new DatabaseSync(database, { readOnly: true, timeout: 3000 })
  let rows
  try {
    rows = findings(db, x.assignments)
  } finally {
    db.close()
  }
  let c, error
  try {
    c = binding(root, x.assignments)
  } catch (e) {
    error = e.message
  }
  const off = c && held(database, c.provider)
  const ledger = join(root, 'destination-receipts.sqlite')
  if (c && existsSync(ledger))
    check(
      realpathSync(ledger) === ledger &&
        statSync(ledger).isFile() &&
        statSync(ledger).uid === process.getuid(),
      'Protect receipt storage',
    )
  const records = c ? new DatabaseSync(ledger, { timeout: 3000 }) : undefined
  try {
    records?.exec(
      'CREATE TABLE IF NOT EXISTS receipts(k TEXT PRIMARY KEY,ref TEXT);CREATE TABLE IF NOT EXISTS previews(id TEXT PRIMARY KEY,digest TEXT,expires INTEGER)',
    )
    const list = rows.map(({ report, origin: site, local, revision }) => {
      const k = hash([c?.provider, c?.repository ?? c?.endpoint, report.id])
      const receipt = records
        ?.prepare('SELECT ref FROM receipts WHERE k=?')
        .get(k)
      const packet = { ...report, instructions: c?.instructions || '' }
      const blocked = receipt
        ? receipt.ref
          ? 'Filed #' + receipt.ref
          : 'Delivery uncertain. Check the destination before retrying.'
        : !c
          ? 'Local export only'
          : off
            ? off
          : !allows(site, 'custom')
            ? 'This organization does not send its reports here'
            : !local ||
                (site !== c.origin &&
                  (!c.importTarget || site !== c.importTarget))
              ? 'Outside this connection'
              : report.evidence.startsWith('Code') && !c.codeOnly
                ? 'Browser evidence required'
                : unsafe.test(Object.values(packet).join(' '))
                  ? 'Remove sensitive text'
                  : null
      return {
        k,
        revision,
        packet,
        blocked,
        text: markdown(packet),
        filed: !!receipt,
      }
    })
    if (x.action === 'list')
      return {
        label: c?.label,
        error,
        off: off || undefined,
        codeOnly: c?.codeOnly,
        labels: c?.labels,
        items: list.map(({ packet, blocked, text, filed }) => ({
          report: packet,
          blocked,
          text,
          filed,
        })),
      }
    check(!off, off + ' Nothing sent.')
    check(
      c && records && x.ids && new Set(x.ids).size === x.ids.length,
      'Choose distinct reports and a configured connection',
    )
    const batch = x.ids.map((id) => list.find((i) => i.packet.id === id))
    check(
      batch.every((i) => i && !i.blocked),
      'Refresh the selected reports',
    )
    const digest = hash([c, x.assignments, batch])
    if (x.action === 'preview') {
      const approval = randomUUID()
      records.prepare('DELETE FROM previews WHERE expires<=?').run(Date.now())
      records
        .prepare('INSERT INTO previews VALUES(?,?,?)')
        .run(approval, digest, Date.now() + 600000)
      return {
        approval,
        label: c.label,
        labels: c.labels,
        items: batch.map((i) => ({ report: i.packet, text: i.text })),
      }
    }
    check(x.confirmed && x.approval, 'Confirm the preview')
    const token = tokenOf(c, root)
    check(
      records
        .prepare('DELETE FROM previews WHERE id=? AND digest=? AND expires>?')
        .run(x.approval, digest, Date.now()).changes === 1,
      'Review the current preview',
    )
    const github = c.provider === 'github',
      results = []
    for (const { packet, text, k } of batch) {
      if (
        !records.prepare('INSERT OR IGNORE INTO receipts VALUES(?,NULL)').run(k)
          .changes
      )
        break
      try {
        const response = await transport(
          github
            ? 'https://api.github.com/repos/' + c.repository + '/issues'
            : c.endpoint,
          {
            method: 'POST',
            signal: AbortSignal.timeout(10000),
            redirect: 'error',
            headers: {
              Authorization: 'Bearer ' + token,
              'Content-Type': 'application/json',
              'User-Agent': 'ProofParlour',
              'Idempotency-Key': k,
            },
            body: JSON.stringify(
              github
                ? { title: packet.title, body: text, labels: c.labels }
                : packet,
            ),
          },
        )
        check(response.ok, 'Destination rejected report')
        const data = await response.json()
        const ref = github
          ? String(z.number().int().positive().parse(data.number))
          : z
              .string()
              .regex(/^[a-zA-Z0-9_-]{1,80}$/)
              .parse(data.reference)
        records.prepare('UPDATE receipts SET ref=? WHERE k=?').run(ref, k)
        results.push({ id: packet.id, reference: ref })
      } catch {
        results.push({ id: packet.id, uncertain: true })
        break
      }
    }
    return { results, unsent: batch.length - results.length }
  } finally {
    records?.close()
  }
}
