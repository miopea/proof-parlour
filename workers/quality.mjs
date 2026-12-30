import { methodsFor, loadMethod, skills } from './methods.mjs'
import { z } from 'zod'

const keys = [
  'functional',
  'design',
  'editorial',
  'consistency',
  'accessibility',
  'performance',
  'security',
  'privacy',
  'integrity',
  'seo',
  'code',
]
const standards = {
  functional: 'Complete the main journey and confirm its visible result',
  design: 'Inspect key screens and mobile layouts',
  editorial: 'Read headings, instructions, errors and empty states',
  consistency: 'Compare the same controls and language across screens',
  accessibility: 'Use keyboard, focus and enlarged text on key paths',
  performance: 'Measure loading and responsiveness on the main path',
  security: 'Confirm approved role boundaries and sign-out behavior',
  privacy: 'Check intended disclosure and evidence handling',
  integrity: 'Verify expected data across views and reloads',
  seo: 'Review titles, descriptions and indexing intent',
  code: 'Review the approved implementation after browser work',
}
function expectedAreas(level) {
  return level === 'deep'
    ? keys
    : level === 'standard'
      ? keys.slice(0, 6)
      : ['functional']
}
const depth = z.enum(['quick', 'standard', 'deep'])
const safe = z
  .string()
  .trim()
  .min(3)
  .max(300)
  .refine(
    (s) =>
      !/[\x00-\x1f@]|\bbearer\s+|password=|cookie=|token=|https?:\/\/|\/home\//i.test(
        s,
      ),
    'Use short redacted notes and local evidence labels',
  )
const build = z.string().regex(/^[a-zA-Z0-9][\w.-]{0,63}$/)
const label = safe.max(120)
const discipline = z.enum(keys)
const target = z.union([z.array(label).min(1).max(100), safe])
const scope = z.strictObject({
  depth,
  build,
  brief: safe,
  privateProduction: z.literal(true).optional(),
  sourceFollowUp: z.literal(true).optional(),
  prerequisites: z
    .array(
      z.strictObject({
        area: discipline,
        unit: label,
        needs: z
          .array(
            z.enum([
              'role',
              'fixture',
              'season',
              'approval',
              'repository',
              'tooling',
              'budget',
            ]),
          )
          .min(1),
        state: z.enum(['ready', 'unknown', 'unavailable', 'unapproved']),
      }),
    )
    .max(300)
    .optional(),
  references: z.array(label).max(16).optional(),
  areas: z.partialRecord(discipline, target),
  repository: z
    .strictObject({ approved: z.literal(true), revision: build, scope: safe })
    .optional(),
})
const numeric = z.number().nonnegative().max(1e12).nullable()
const metrics = z.strictObject(
  Object.fromEntries(
    [
      'actionMs',
      'ttfbMs',
      'loadMs',
      'lcpMs',
      'inpMs',
      'cls',
      'resources',
      'transferBytes',
      'largestImageBytes',
      'slowestRequestMs',
      'overflowPx',
      'headingSkips',
      'missingAlt',
      'buttonStyles',
      'missingLanguage',
      'missingTitle',
      'missingDescription',
      'missingCanonical',
      'unlabelledFields',
    ].map((k) => [k, numeric.optional()]),
  ),
)
const review = z.strictObject({
  area: discipline,
  unit: label,
  status: z.enum(['reviewed', 'concern', 'partial', 'blocked']),
  note: safe,
  evidence: label.optional(),
  constraint: z
    .strictObject({
      reason: z.enum(['permission', 'dependency', 'budget', 'operator']),
      attempt: safe.min(10),
      remaining: safe.min(10),
    })
    .optional(),
  metrics: metrics.optional(),
  findings: z
    .array(
      z.strictObject({ id: z.uuid(), key: z.string().regex(/^[a-f0-9]{64}$/) }),
    )
    .max(32)
    .default([]),
})
export const qualityCommands = {
  'scope-template': {
    depth,
    proofMode: z.enum(['fresh', 'regression', 'opportunity']).optional(),
  },
  'scope-preview': { scope },
  method: { assignment: z.uuid(), area: z.enum(Object.keys(skills)) },
  quality: { assignment: z.uuid() },
  assess: {
    assignment: z.uuid(),
    build,
    items: z.array(review).min(1).max(100),
  },
}
export const qualityScope = scope.optional()
function requireThat(ok, msg) {
  if (!ok) throw Error(msg)
}
export function previewScope(s) {
  const expected = expectedAreas(s.depth)
  for (const area of expected)
    requireThat(s.areas[area], 'Plan units or explain exclusion for ' + area)
  const areas = Object.entries(s.areas)
  requireThat(
    s.sourceFollowUp
      ? !!s.repository &&
          s.repository.revision === s.build &&
          areas.every(
            ([area, value]) => area === 'code' || typeof value === 'string',
          )
      : areas.some(([area, value]) => area !== 'code' && Array.isArray(value)),
    'Plan browser work first',
  )
  requireThat(
    Array.isArray(s.areas.code) === !!s.repository,
    'Repository review needs explicit approval, revision and boundaries',
  )
  requireThat(
    !areas.some(([k, v]) => v === standards[k]),
    'Replace the template with review units or exclusions',
  )
  const units = areas.flatMap(([area, labels]) =>
    typeof labels === 'string' ? [] : labels.map((unit) => ({ area, unit })),
  )
  requireThat(
    units.length <= 300 &&
      new Set(units.map((x) => x.area + ' ' + x.unit.toLowerCase())).size ===
        units.length,
    'Use unique review units, at most 300 per assignment',
  )
  const prereqs = s.prerequisites
  requireThat(
    !(s.privateProduction || s.sourceFollowUp) || !!prereqs,
    'Record readiness for every private production or source follow-up check',
  )
  if (prereqs)
    requireThat(
      prereqs.length === units.length &&
        units.every((u) =>
          prereqs.some((p) => p.area === u.area && p.unit === u.unit),
        ),
      'Match each planned check to exactly one prerequisite decision',
    )
  const unresolved = prereqs?.filter((p) => p.state !== 'ready') ?? []
  return {
    scope: s,
    planned: units.length,
    methods: methodsFor(s),
    ...(prereqs
      ? { runnable: units.length - unresolved.length, unresolved }
      : {}),
  }
}
export function openQuality(db, id, s, parent) {
  if (s.sourceFollowUp) {
    const prior = parent && read(db, parent)
    requireThat(
      prior?.scope?.build === s.build &&
        prior.scope.repository?.approved &&
        unitsOf(prior)
          .filter((u) => u.area !== 'code')
          .every(resolved) &&
        s.areas.code.every((unit) =>
          prior.reviews.some(
            (r) =>
              r.area === 'code' &&
              r.unit === unit &&
              r.constraint &&
              !['reviewed', 'concern'].includes(r.status),
          ),
        ),
      'Use only outstanding code checks from the same reviewed build',
    )
  }
  const { methods, unresolved } = previewScope(s)
  requireThat(
    !unresolved?.length,
    'Resolve unmet prerequisites or move these checks to the deferred list before opening',
  )
  db.prepare('INSERT INTO proof_quality VALUES(?,?)').run(
    id,
    JSON.stringify({ scope: s, methods, reviews: [] }),
  )
}
function read(db, id) {
  const row = db
    .prepare('SELECT snapshot FROM proof_quality WHERE assignment=?')
    .get(id)
  return row && JSON.parse(row.snapshot)
}
function resolved(r) {
  return ['reviewed', 'concern'].includes(r.status) || !!r.constraint
}
function unitsOf(q) {
  return Object.entries(q.scope.areas).flatMap(([area, units]) =>
    Array.isArray(units)
      ? units.map(
          (unit) =>
            q.reviews.find((r) => r.area === area && r.unit === unit) ?? {
              area,
              unit,
              status: 'pending',
            },
        )
      : [],
  )
}
export function reviewGaps(db, id) {
  const q = read(db, id)
  if (!q) return []
  const gaps = unitsOf(q).filter(
    (r) => !['reviewed', 'concern'].includes(r.status),
  )
  for (const row of db
    .prepare(
      "SELECT i.id FROM investigations i JOIN proof_members m ON i.id=m.investigation WHERE m.group_id=? AND json_extract(i.scope,'$.site.build') IS NOT ?",
    )
    .all(id, q.scope.build))
    gaps.push({ id: row.id, reason: 'Batch build differs from approved build' })
  if (
    !q.scope.sourceFollowUp &&
    !db
      .prepare(
        'SELECT 1 FROM proof_members WHERE group_id=? UNION SELECT 1 FROM verification_members WHERE assignment=?',
      )
      .get(id, id)
  )
    gaps.push({
      reason: 'Agent notes only. No browser batch or verification attached.',
    })
  return gaps
}
export function qualityAction(db, x, cli) {
  requireThat(cli, 'Manage the interview in the CLI')
  if (x.action === 'scope-template')
    return {
      depth: x.depth,
      ...(expectedAreas(x.depth).includes('accessibility')
        ? { suggestedReferences: ['WCAG 2.2 AA'] }
        : {}),
      ...(x.proofMode === 'opportunity'
        ? {
            coverageAdvice: [
              'Revisit representative previously checked journeys at the chosen depth.',
              'Add release changes and missed roles, states and screens where relevant.',
              'Limit coverage to gaps only on explicit request. Prioritize extra depth after planning the baseline.',
            ],
          }
        : {}),
      areas: Object.fromEntries(
        expectedAreas(x.depth).map((k) => [k, standards[k]]),
      ),
      instructions:
        'Replace each suggestion with a list of concrete units or a specific exclusion reason. Add the application build and brief. Use the operator or current project standard over suggested references. Save only agreed references. Repository scope requires separate permission.',
    }
  if (x.action === 'scope-preview') return previewScope(x.scope)
  const q = read(db, x.assignment)
  requireThat(q, 'No interview scope for this assignment')
  if (x.action === 'method') {
    const saved = q.methods?.[x.area]
    requireThat(saved, 'Method outside the approved scope or legacy assignment')
    if (x.area === 'code')
      requireThat(
        q.scope.repository &&
          unitsOf(q)
            .filter((u) => u.area !== 'code')
            .every(resolved),
        'Retry incomplete browser checks before code review. Record constraint with reason, attempt and remaining for unavoidable limitations.',
      )
    const guide = loadMethod(x.area)
    requireThat(
      guide.digest === saved.digest,
      'Method changed since scope approval. Review with operator before resuming.',
    )
    return guide
  }
  if (x.action === 'quality')
    return { ...q, gaps: reviewGaps(db, x.assignment) }
  requireThat(
    db
      .prepare("SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'")
      .get(x.assignment),
    'Assignment closed',
  )
  requireThat(
    x.build === q.scope.build,
    'Build changed. Preserve this evidence and scope a new run.',
  )
  const units = unitsOf(q)
  const code = x.items.some((r) => r.area === 'code')
  if (code)
    requireThat(
      q.scope.repository &&
        units.filter((r) => r.area !== 'code').every(resolved),
      'Retry incomplete browser checks before code review. Record constraint with reason, attempt and remaining for unavoidable limitations.',
    )
  const touched = new Set()
  for (const item of x.items) {
    const match = (r) => r.area === item.area && r.unit === item.unit
    const target = units.find(match)
    requireThat(
      target && !touched.has(target),
      target
        ? 'Repeated scope unit: ' + target.unit
        : 'Unknown scope unit. Approved units for ' +
            item.area +
            ': ' +
            (units
              .filter((r) => r.area === item.area)
              .map((r) => r.unit)
              .join(', ') || 'none'),
    )
    touched.add(target)
    requireThat(
      (item.area === 'code') === code &&
        (code || !q.reviews.some((r) => r.area === 'code')),
      'Keep repository review separate and last',
    )
    requireThat(
      item.status === 'blocked' || item.evidence,
      'Give a redacted evidence reference',
    )
    if (
      item.area === 'performance' &&
      ['reviewed', 'concern'].includes(item.status)
    )
      requireThat(
        [
          'ttfbMs',
          'loadMs',
          'lcpMs',
          'inpMs',
          'cls',
          'slowestRequestMs',
          'actionMs',
        ].some((k) => typeof item.metrics?.[k] === 'number'),
        'Record a timing sample or mark partial',
      )
    requireThat(
      !item.findings.length ||
        item.status === 'concern' ||
        item.status === 'partial',
      'Only concerns or partial reviews can link findings',
    )
    for (const f of item.findings)
      requireThat(
        db
          .prepare(
            "SELECT 1 FROM visitor_findings f JOIN proof_members m ON m.investigation=f.id JOIN investigations i ON i.id=f.id WHERE m.group_id=? AND f.id=? AND f.key=? AND json_extract(i.scope,'$.site.build')=?",
          )
          .get(x.assignment, f.id, f.key, x.build),
        'Link a finding in this assignment and build',
      )
    const i = q.reviews.findIndex(match)
    if (i >= 0) {
      const previous = q.reviews[i]
      requireThat(
        previous.findings.every((old) =>
          item.findings.some((f) => f.key === old.key && f.id === old.id),
        ),
        'Preserve previously linked findings',
      )
      q.reviews[i] = item
    } else q.reviews.push(item)
  }
  db.prepare('UPDATE proof_quality SET snapshot=? WHERE assignment=?').run(
    JSON.stringify(q),
    x.assignment,
  )
  const reviewed = q.reviews.filter((r) =>
    ['reviewed', 'concern'].includes(r.status),
  ).length
  const note =
    [...new Set(x.items.map((r) => r.area))].join(', ') +
    ' · ' +
    reviewed +
    ' of ' +
    units.length +
    ' scope items reviewed'
  db.prepare(
    'UPDATE proof_assignments SET note=?,updated=unixepoch() WHERE id=?',
  ).run(note, x.assignment)
  const remaining = unitsOf(q).filter((r) => !resolved(r))
  const next =
    remaining.find((r) => r.area !== 'code' && r.status !== 'pending') ||
    remaining.find((r) => r.area !== 'code') ||
    remaining[0]
  return {
    recorded: x.items.length,
    reviewed,
    planned: units.length,
    remaining: remaining.length,
    next: next
      ? {
          area: next.area,
          unit: next.unit,
          status: next.status,
          action: next.status === 'pending' ? 'continue' : 'retry',
        }
      : undefined,
  }
}
