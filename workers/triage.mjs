import { policy } from './policy.mjs'
// Advisory only. Never infer a receipt or dismiss evidence from wording.
const themes = [
  [
    'date format',
    /\bdates?\b/,
    'date',
    'month',
    'magazine',
    'issue',
    'style',
    'format',
  ],
  [
    'video frame',
    /\bvideo\b/,
    'image',
    'frame',
    'fill',
    'bars',
    'featured',
    'spacing',
  ],
  [
    'author credit',
    /\b(byline|credit.line|prepared by)\b/,
    'by',
    'author',
    'credit',
    'prepared',
  ],
  ['keyboard focus', /\bfocus\b/, 'keyboard', 'focus', 'lost', 'tab'],
  [
    'language metadata',
    /\b(alternates?|translations?|languages?|translated)\b/,
    'language',
    'translated',
    'translation',
    'english',
    'canonical',
    'alternate',
  ],
]
function words(value) {
  return new Set(
    value
      .toLowerCase()
      .replace(
        /\b(dates|formats|styles|images|titles|links|cards|pages|videos|letters|issues|languages)\b/g,
        (t) => t.slice(0, -1),
      )
      .split(/[^\p{L}\p{N}]+/u)
      .filter(
        (w) =>
          w.length > 2 &&
          !/^(and|the|with|from|has|are|for|this|that|when|but|its|does|not|small|text|corrections|page|show|shows|same|one|two|open|read|find|each|should|use|only|into|other|than|where|was|can|after)$/.test(
            w,
          ),
      ),
  )
}
export function describe(d, route) {
  const title = d.title.toLowerCase(),
    terms = words(title),
    body = words(d.observed + ' ' + d.expected)
  const theme = themes.find(
    ([, pattern, ...keys]) =>
      pattern.test(title) &&
      keys.filter((k) => terms.has(k) || body.has(k)).length >= 3,
  )?.[0]
  const path = route.replace(/^\/[a-z]{2}(?=\/|$)/, '') || '/'
  const series = path
    .replace(/[-_/](deel|part|teil|parte|partie)[-_]?\d+\/?$/i, '')
    .replace(/^(\/[^/]+\/)\d{6,8}-/, '$1')
  const duration =
    /\b(duration|durations|lengths?|runtime|running time|minutes?|timings?)\b/i.test(
      title + ' ' + d.observed + ' ' + d.expected,
    )
  const clocks = [
    ...d.observed.matchAll(/\b(?:(\d{1,2}):)?(\d{1,2}):([0-5]\d)\b/g),
  ].map((m) => Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]))
  const drift =
    duration &&
    clocks.some((v, i) => i > 0 && Math.abs(v - clocks[i - 1]) === 1)
  return { terms, body, path, theme, title, series, duration, drift }
}
export function related(a, b) {
  if (a.drift && b.drift) return 'one-second player discrepancy'
  if (
    a.duration &&
    b.duration &&
    a.series === b.series &&
    a.path !== b.path &&
    a.series.length > 8
  )
    return 'series duration across parts'
  if (a.path === b.path && a.theme && a.theme === b.theme) return a.theme
  const overlap = (x, y) => [...x].filter((w) => y.has(w)).length
  const same = overlap(a.terms, b.terms)
  if (
    same >= 2 &&
    same / Math.max(a.terms.size, b.terms.size) >= 0.6 &&
    (a.path === b.path || overlap(a.body, b.body) >= 3)
  )
    return 'similar wording'
  if (
    a.path === b.path &&
    Math.min(a.body.size, b.body.size) >= 5 &&
    overlap(a.body, b.body) / Math.max(a.body.size, b.body.size) > 0.55
  )
    return 'similar evidence'
}
export function reviewHints(db, batch) {
  if (!batch.length) return () => ({})
  const scope = JSON.parse(batch[0].scope)
  const target = scope.site.origin
  const all = db
    .prepare(
      "SELECT f.id,f.key,f.body,f.reference,r.snapshot,o.route,o.viewport,json_extract(o.detail,'$.corroborates') link,m.group_id proof FROM visitor_findings f JOIN investigations i ON f.id=i.id JOIN observations o ON f.id=o.id AND f.seq=o.seq JOIN proof_members m ON m.investigation=f.id LEFT JOIN report_reviews r ON f.id=r.id AND f.key=r.key WHERE json_extract(i.scope,'$.site.origin') IN (SELECT value FROM json_each(?)) AND i.demo=0 ORDER BY f.rowid DESC LIMIT 5000",
    )
    .all(JSON.stringify(policy().addresses(target)))
    .flatMap((v) => {
      const review = JSON.parse(v.snapshot || '{}')
      if (review.decision === 'dismissed') return []
      const d = review.draft || JSON.parse(v.body)
      return [{ ...v, title: d.title, desc: describe(d, v.route) }]
    })
  return (row, draft) => {
    const desc = describe(draft, row.route)
    const similar = []
    for (const b of all) {
      if (b.id === row.id && b.key === row.key) continue
      const why =
        b.link === row.id + ':' + row.key
          ? 'linked browser evidence'
          : related(desc, b.desc)
      if (why)
        similar.push({
          why,
          source: b.id + ':' + b.key,
          title: b.title,
          route: b.route,
          reference: b.reference,
          earlier: row.group_id !== b.proof,
          code: b.viewport === 'terminal',
        })
      if (similar.length === 5) break
    }
    return { similar }
  }
}
