// Maintainer-only adjudication after reports are frozen. No model calls.
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { schedule, edition } from './orchard.mjs'

export const seeds = {
  functional: ['medium', 'Arrival link targets receipt'],
  design: ['high', 'Narrow arrival panel clips gate information'],
  editorial: ['high', 'Age condition reverses admission rule'],
  consistency: ['low', 'Itinerary changes name across pages'],
  accessibility: ['medium', 'Date button lacks accessible name'],
  performance: ['medium', 'Date action exceeds local 800ms budget'],
  security: ['medium', 'Simulated sign-out lacks required confirmation'],
  privacy: ['high', 'Badge shows unapproved synthetic member number'],
  integrity: ['high', 'Two $8 tickets total $18'],
  seo: ['low', 'Public titles duplicated'],
  code: ['high', 'Incomplete groups receive free tickets'],
}
const areas = Object.keys(seeds)
const text = z.string().trim().min(1).max(500)
const area = z.enum(areas)
const finding = z.strictObject({
  id: text,
  area,
  kind: z.enum(['defect', 'question', 'suggestion']),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  verified: area.nullable(),
  discovery: text.optional(),
  evidence: text,
  rubric: z.strictObject({
    reproducible: z.boolean(),
    impact: z.boolean(),
    remedy: z.boolean(),
    retest: z.boolean(),
  }),
})
const run = z.strictObject({
  method: z.enum(['automatic', 'agent', 'parlour']),
  repeat: z.number().int().positive(),
  build: z.uuid(),
  report: text,
  seconds: z.number().nonnegative(),
  tokens: z.number().int().nonnegative().nullable(),
  incomplete: z.array(area),
  findings: z.array(finding),
})
function ratio(n, d) {
  return d ? n / d : null
}
export function score(plan, input) {
  const rows = z.array(run).min(2).parse(input)
  const groups = new Map(),
    reports = new Set()
  for (const r of rows) {
    if (!plan.builds.includes(r.build) || reports.has(r.report))
      throw Error('Unknown build or reused frozen report')
    reports.add(r.report)
    const id = r.method + '-' + r.repeat
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(r)
  }
  const trials = []
  for (const [id, pair] of groups) {
    if (pair.length !== 2 || new Set(pair.map((r) => r.build)).size !== 2)
      throw Error(
        'Each method and repeat needs a separate report on each build',
      )
    const hits = new Set(),
      extras = new Set()
    const out = {
      id,
      method: pair[0].method,
      duplicates: 0,
      unsupported: 0,
      controlFlags: 0,
      discoveries: [],
      underclassified: 0,
      seconds: 0,
      tokens: 0,
      incomplete: [],
      severityMatches: 0,
      qualityPoints: 0,
      byArea: Object.fromEntries(
        areas.map((k) => [k, { hit: false, falseAlarms: 0 }]),
      ),
    }
    for (const r of pair) {
      const control = r.build !== plan.builds[plan.positive]
      const ids = new Set()
      out.seconds += r.seconds
      out.tokens =
        out.tokens === null || r.tokens === null ? null : out.tokens + r.tokens
      out.incomplete.push(
        ...r.incomplete.map((area) => ({ area, build: r.build })),
      )
      for (const f of r.findings) {
        if (ids.has(f.id)) throw Error('Duplicate evidence ID within report')
        ids.add(f.id)
        if (f.verified && (control || f.discovery))
          throw Error('Invalid seed attribution')
        if (f.discovery) {
          const tag = r.build + ' ' + f.discovery
          if (extras.has(tag)) out.duplicates++
          else {
            extras.add(tag)
            out.discoveries.push(tag)
          }
          continue
        }
        if (!f.verified) {
          if (f.kind === 'defect') {
            out.unsupported++
            out.byArea[f.area].falseAlarms++
            if (control) out.controlFlags++
          }
          continue
        }
        if (f.kind !== 'defect') out.underclassified++
        if (hits.has(f.verified)) {
          out.duplicates++
          continue
        }
        hits.add(f.verified)
        out.byArea[f.verified].hit = true
        if (f.severity === seeds[f.verified][0]) out.severityMatches++
        out.qualityPoints += Object.values(f.rubric).filter(Boolean).length
      }
    }
    trials.push({
      ...out,
      found: hits.size,
      misses: areas.filter((k) => !hits.has(k)),
      recall: ratio(hits.size, areas.length),
      seedPrecision: ratio(hits.size, hits.size + out.unsupported),
      severityAgreement: ratio(out.severityMatches, hits.size),
      recommendationQuality: ratio(out.qualityPoints, 4 * hits.size),
    })
  }
  const consistency = []
  for (const [i, a] of trials.entries())
    for (const b of trials.slice(i + 1)) {
      if (a.method !== b.method) continue
      const common = areas.filter((k) => a.byArea[k].hit && b.byArea[k].hit)
      const union = areas.filter((k) => a.byArea[k].hit || b.byArea[k].hit)
      consistency.push({
        pair: [a.id, b.id],
        overlap: ratio(common.length, union.length),
        changed: union.filter((k) => !common.includes(k)),
      })
    }
  return { edition, trials, consistency }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [folder, file] = process.argv.slice(2)
  console.log(
    JSON.stringify(
      score(schedule(folder), JSON.parse(readFileSync(file, 'utf8'))),
      null,
      2,
    ),
  )
}
