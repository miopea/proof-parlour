import { policy, TOOL_NAME } from './policy.mjs'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync, statSync, realpathSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { z } from 'zod'
const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const registry = z.record(
  z.string().uuid(),
  z.strictObject({
    app: name,
    target: name,
    origin: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
    prefix: z.string().regex(/^(\/[a-z0-9_-]+)*$/),
    language: z.string().regex(/^[a-z]{2,3}$/),
  }),
)
function secure(file) {
  const st = statSync(file)
  if (
    !st.isFile() ||
    realpathSync(file) !== file ||
    st.mode & 0o077 ||
    (process.getuid && st.uid !== process.getuid())
  )
    throw Error('Protect ' + TOOL_NAME + ' configuration')
}
export function linkedSites(home, allowed) {
  const dir = join(dirname(home), 'private')
  const file = join(dir, 'staff-apps.json')
  const out = new Map()
  if (!existsSync(file)) return out
  secure(file)
  const config = registry.parse(JSON.parse(readFileSync(file, 'utf8')))
  const db = new DatabaseSync(home, { readOnly: true, timeout: 3000 })
  try {
    const c = JSON.parse(
      db.prepare('SELECT data FROM studio_catalog WHERE singleton=1').get()
        .data,
    )
    for (const project of c.projects) {
      if (!Object.hasOwn(config, project.id) || project.archived) continue
      const site = config[project.id]
      const { app } = site
      if (!policy(home).matchesProfile(site))
        throw Error('Check ' + TOOL_NAME + ' destination')
      const adapter = join(dir, 'staff-' + app + '.mjs')
      for (const { key } of project.sources) {
        if (!allowed.includes(key)) continue
        if (out.has(key)) throw Error('Ambiguous reporting project')
        out.set(key, { site, adapter })
      }
    }
    return out
  } finally {
    db.close()
  }
}
export function checkedBridge(file) {
  secure(file)
  return file
}
export function localProfile(database, storage, monitors) {
  if (!storage || basename(dirname(database)) !== storage) return
  const projects = dirname(dirname(database))
  const pointer = join(dirname(projects), 'catalog-home')
  if (!existsSync(pointer)) return
  const host = name.parse(readFileSync(pointer, 'utf8').trim())
  const home = join(projects, host, 'proof.sqlite')
  if (storage !== host && !monitors(home, host).includes(storage)) return
  const entry = linkedSites(home, [storage]).get(storage)
  if (entry) {
    checkedBridge(entry.adapter)
    process.env.PROOF_STAFF_ADAPTER = entry.adapter
    process.env.PROOF_STAFF_STUDIO = JSON.stringify(entry.site)
  }
}
