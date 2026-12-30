import './browser-runtime.mjs'
import { readFileSync } from 'node:fs'
import { reportSchema } from '../archive.ts'
import { run } from '../campaign.ts'
import { settings } from '../settings.ts'
import { comparePublication, publicationPlan } from '../publication.ts'

const job = JSON.parse(readFileSync(0, 'utf8'))
const { id, kind, approval, yaml } = job
const assignment = {
  ...job.assignment,
  settings: settings.parse(job.assignment.settings),
}
const write = (data) => console.log(JSON.stringify(data))
const progress = (checked, viewport) =>
  write({ progress: { checked, viewport } })
const pairs = new Map()
let routes
function excerpt(route, side, text) {
  const pair = routes?.find((p) => p[side] === route) || [route, route]
  const row = pairs.get(pair[0]) || { source: pair[0], target: pair[1] }
  const paragraphs = text.slice(0, 12).map((s, i) => ({
    paragraph: i + 1,
    text: /@|https?:|password|secret|token|\bbearer\b|api.key|\d[\d ().+-]{6,}\d|[A-Za-z0-9_-]{32,}/i.test(
      s,
    )
      ? '[withheld]'
      : s.slice(0, 400),
  }))
  row[side ? 'after' : 'before'] = {
    paragraphs,
    limited:
      text.length > 12 ||
      text.some((s) => s.length > 400) ||
      paragraphs.some((p) => p.text === '[withheld]'),
  }
  pairs.set(pair[0], row)
}
const capture = job.agentReview ? excerpt : undefined
let report
if (kind === 'publication') {
  const preview = publicationPlan(yaml, assignment)
  if (preview.sha256 !== approval || assignment.revision !== job.expected)
    throw Error('Preview and approve the current scope')
  routes = preview.plan.routes.map((p) => [
    preview.plan.old.origin + p.old,
    preview.plan.new.origin + p.new,
  ])
  report = await comparePublication(
    yaml,
    approval,
    assignment,
    undefined,
    undefined,
    true,
    progress,
    capture,
  )
} else {
  if (!['sample', 'rehearsal', 'replay'].includes(kind))
    throw Error('Unsupported campaign')
  report = await run('local database', assignment, true, progress, capture)
}
report.id = id
const output = JSON.parse(JSON.stringify(report))
reportSchema.parse(output)
write({
  report: output,
  pairs: [...pairs.values()].filter(
    (p) => p.before?.paragraphs.length || p.after?.paragraphs.length,
  ),
})
