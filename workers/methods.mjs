import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
export const skills = {
  functional: 'proof-functional',
  design: 'proof-design',
  editorial: 'proof-editorial',
  consistency: 'proof-consistency',
  accessibility: 'proof-accessibility',
  performance: 'proof-performance',
  security: 'proof-security',
  privacy: 'proof-privacy',
  integrity: 'proof-data-integrity',
  seo: 'proof-seo',
  code: 'proof-code-review',
  publication: 'proof-publication',
  consolidate: 'proof-consolidate',
  verification: 'proof-verification',
}
export function loadMethod(area) {
  const name = skills[area]
  if (!Object.hasOwn(skills, area)) throw Error('Unknown method')
  const path = '.agents/skills/' + name + '/SKILL.md'
  const content = readFileSync(new URL('../' + path, import.meta.url), 'utf8')
  return {
    name,
    path,
    content,
    digest: createHash('sha256').update(content).digest('hex'),
  }
}
export function methodsFor(scope) {
  const areas = Object.keys(scope.areas).filter((k) =>
    Array.isArray(scope.areas[k]),
  )
  return Object.fromEntries(
    [...areas, 'consolidate', 'verification'].map((k) => {
      const { name, path, digest } = loadMethod(k)
      return [k, { name, path, digest }]
    }),
  )
}
