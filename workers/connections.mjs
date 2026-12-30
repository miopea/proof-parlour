import { linkedSites, checkedBridge } from './staff-profiles.mjs'
import { readFileSync, realpathSync, statSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const staff = z.strictObject({
  target: key,
  origin: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
  prefix: z.string().regex(/^(\/[a-z0-9_-]+)*$/),
  language: z.string().regex(/^[a-z]{2,3}$/),
})
const allow = new Set([
  'bulk-review',
  'list',
  'proof-guidance',
  'staff-route',
  'save',
  'resolve-hold',
  'studio-create',
  'queue',
  'sync-set',
  'publication-summary',
  'publication-status',
])
export function sites(home) {
  const file = join(dirname(home), 'private/reporting-projects.json')
  const allowed = monitored(home)
  const shared = Object.fromEntries(
    [...linkedSites(home, allowed)].map(([key, e]) => [key, e.site]),
  )
  if (!existsSync(file)) return shared
  if (realpathSync(file) !== file || statSync(file).mode & 0o077)
    throw Error('Protect reporting configuration')
  const data = z
    .record(key, staff)
    .parse(JSON.parse(readFileSync(file, 'utf8')))
  return {
    ...Object.fromEntries(
      Object.entries(data).filter(([name]) => allowed.includes(name)),
    ),
    ...shared,
  }
}
export function connection(home, storage, action) {
  const list = sites(home)
  if (!allow.has(action) || !Object.hasOwn(list, storage))
    throw Error('Reporting unavailable')
  const dir = join(dirname(dirname(home)), key.parse(storage))
  const database = join(dir, 'proof.sqlite'),
    adapter = checkedBridge(
      linkedSites(home, [storage]).get(storage)?.adapter ||
        join(dir, 'private/staff-bridge.mjs'),
    )
  if (
    realpathSync(database) !== database ||
    realpathSync(adapter) !== adapter ||
    statSync(adapter).mode & 0o077
  )
    throw Error('Invalid reporting installation')
  return { database, adapter, site: list[storage] }
}

export function monitored(home, local = process.env.PROOF_LOCAL_PROJECT) {
  const monitor = join(dirname(home), 'private/monitors.txt')
  const names = [
    ...(process.env.PROOF_MONITORS || '').split(','),
    ...(existsSync(monitor)
      ? readFileSync(monitor, 'utf8').split(/\r?\n/)
      : []),
  ]
  const allowed = [
    ...new Set(names.filter((n) => key.safeParse(n).success && n !== local)),
  ].slice(0, 12)

  return allowed
}
export function publicationReader(home, storage) {
  if (!process.env.PROOF_LOCAL_PROJECT || !monitored(home).includes(storage))
    throw Error('Select a monitored project')
  const path = join(dirname(dirname(home)), key.parse(storage), 'proof.sqlite')
  if (realpathSync(path) !== path) throw Error('Invalid storage')
  return path
}
