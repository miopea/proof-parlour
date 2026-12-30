// Maintainer only. Run after freezing participant submissions. No model calls.
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { pathToFileURL } from 'node:url'
const key = [
  'lost-passage',
  'wrong-bird',
  'focus-return',
  'wrong-section',
  'reversed-rule',
  'wrong-language',
]
const methods = ['automatic', 'agent', 'parlour']
const editions = [
  ['marsh-19', 'marsh-42'],
  ['trial-64', 'trial-27'],
]
const row = z.strictObject({
  method: z.enum(methods),
  build: z.enum(editions.flat()),
  seconds: z.number().nonnegative(),
  tokens: z.number().int().nonnegative().nullable(),
  incomplete: z.array(z.string().trim().min(1)),
  findings: z.array(
    z.strictObject({
      id: z.string().trim().min(1),
      verified: z.enum(key).nullable(),
      discovery: z.string().trim().min(1).optional(),
      kind: z.enum(['defect', 'suggestion', 'question']).default('defect'),
    }),
  ),
})
export function score(input) {
  const runs = z.array(row).length(6).parse(input)
  const builds = editions.find((pair) => pair.includes(runs[0].build))
  return methods.map((method) => {
    const result = {
      method,
      found: 0,
      discoveries: [],
      suggestions: 0,
      questions: 0,
      underclassified: 0,
      misses: [],
      falsePositives: 0,
      controlFlags: 0,
      duplicates: 0,
      open: 0,
      seconds: 0,
      tokens: 0,
    }
    for (const build of builds) {
      const matched = runs.filter(
        (r) => r.method === method && r.build === build,
      )
      if (matched.length !== 1)
        throw Error('Need one independent trial per method and build')
      const trial = matched[0]
      const expected = build === builds[0] ? key : []
      const hits = new Set(),
        ids = new Set()
      for (const { id, verified, discovery, kind } of trial.findings) {
        if (ids.has(id)) throw Error('Repeated evidence ID')
        ids.add(id)
        if (discovery && verified) throw Error('Choose one adjudication')
        if (verified && !expected.includes(verified))
          throw Error('Unexpected seed on control')
        if (kind === 'suggestion') result.suggestions++
        if (kind === 'question') result.questions++
        if (verified && kind !== 'defect') result.underclassified++
        if (discovery) {
          if (
            result.discoveries.some(
              (x) => x.build === build && x.code === discovery,
            )
          )
            result.duplicates++
          else result.discoveries.push({ build, code: discovery })
        } else if (!verified && kind !== 'defect') continue
        else if (!expected.includes(verified)) {
          result.falsePositives++
          if (!expected.length) result.controlFlags++
        } else if (hits.has(verified)) result.duplicates++
        else hits.add(verified)
      }
      result.found += hits.size
      result.misses.push(...expected.filter((k) => !hits.has(k)))
      result.open += trial.incomplete.length
      result.seconds += trial.seconds
      result.tokens =
        trial.tokens === null || result.tokens === null
          ? null
          : result.tokens + trial.tokens
    }
    return result
  })
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(
    JSON.stringify(
      score(JSON.parse(readFileSync(process.argv[2], 'utf8'))),
      null,
      2,
    ),
  )
