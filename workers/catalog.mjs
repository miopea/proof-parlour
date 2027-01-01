import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { TOOL } from './policy.mjs'

// Only metadata lives here. Opening a source still requires the native monitor allowlist.
const id = z.string().uuid(),
  label = z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\x00-\x1f]+$/)
const key = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/)
const note = z
  .string()
  .trim()
  .max(1000)
  .refine(
    (x) => !/(?:bearer\s|password\s*[:=]|token\s*[:=]|:\/\/[^/ ]+@)/i.test(x),
  )
const version = z.number().int().nonnegative()
const list = z.array(label.max(250)).max(50)
const details = {
  name: label,
  workspace: id.nullable(),
  aliases: list,
  domains: list,
  repositories: list,
  environments: list,
  auth: label.max(120).or(z.literal('')),
  instructions: note,
  firstUse: z.boolean().optional(),
  standards: z
    .strictObject({
      editorial: note.optional(),
      references: note.optional(),
      design: note.optional(),
      coverage: note.optional(),
      delivery: note.optional(),
    })
    .optional(),
  destination: z.enum(['local', 'swarm', TOOL, 'jira']),
}
export const catalogCommands = {
  catalog: {},
  'resolve-project': { hints: list.min(1), blind: z.boolean() },
  'workspace-save': {
    version,
    id: id.optional(),
    name: label,
    defaultDestination: details.destination.optional(),
  },
  'project-save': {
    version,
    id: id.optional(),
    ...details,
    source: key.optional(),
  },
  'project-link': { version, id, source: key, name: label },
  'project-archive': { version, id, archived: z.boolean() },
  'proof-archive': { version, id, proof: id, archived: z.boolean() },
}
function requireOK(ok) {
  if (!ok) throw Error('Check the project, name and catalog revision')
}
function normal(s) {
  return s
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\.git$/, '')
}
function host(s) {
  try {
    const url = new URL(s.includes('://') ? s : 'https://' + s)
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.password ||
      url.username ||
      url.search ||
      url.hash
    )
      return ''
    return url.host.toLowerCase() + url.pathname.replace(/\/+$/, '')
  } catch {
    return ''
  }
}
export function catalog(db, x, cli) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS studio_catalog(singleton INTEGER PRIMARY KEY CHECK(singleton=1),data TEXT NOT NULL)',
  )
  const c = JSON.parse(
    db.prepare('SELECT data FROM studio_catalog WHERE singleton=1').get()
      ?.data || 'null',
  ) || { version: 0, workspaces: [], projects: [] }
  if (x.action === 'catalog') return c
  if (x.action === 'resolve-project') {
    requireOK(cli)
    const matched = new Set()
    for (const h of x.hints) {
      const target = host(h)
      const domains = c.projects
        .flatMap((p) => p.domains.map((d) => ({ p, path: host(d) })))
        .filter(
          (t) =>
            t.path && (target === t.path || target.startsWith(t.path + '/')),
        )
      const longest = Math.max(0, ...domains.map((t) => t.path.length))
      for (const { p, path } of domains)
        if (path.length === longest) matched.add(p.id)
    }
    const matches = c.projects.filter(
      (p) =>
        !p.archived &&
        (matched.has(p.id) ||
          x.hints.some((h) =>
            [p.id, p.name, ...p.aliases, ...p.repositories].some(
              (v) => normal(v) === normal(h),
            ),
          )),
    )
    return {
      version: c.version,
      workspaces: c.workspaces,
      matches: matches.map((p) => {
        const { sources, proofs, ...profile } = p
        return {
          ...profile,
          primary: sources[0].key,
          ...(x.blind ? {} : { sources }),
        }
      }),
    }
  }
  requireOK(c.version === x.version)
  const uid = x.id || randomUUID()
  const project = c.projects.find((p) => p.id === uid)
  const free = (s) =>
    !c.projects.some((p) => p.sources.some((t) => t.key === s))
  if (x.action === 'workspace-save') {
    requireOK(
      !c.workspaces.some(
        (w) => w.id !== uid && normal(w.name) === normal(x.name),
      ),
    )
    if (x.id) {
      const w = c.workspaces.find((w) => w.id === uid)
      requireOK(w)
      w.name = x.name
      if (x.defaultDestination) w.defaultDestination = x.defaultDestination
    } else
      c.workspaces.push({
        id: uid,
        name: x.name,
        ...(x.defaultDestination && {
          defaultDestination: x.defaultDestination,
        }),
      })
  } else if (x.action === 'project-save') {
    const fields = z.object(details).parse(x)
    requireOK(!x.workspace || c.workspaces.some((w) => w.id === x.workspace))
    requireOK(x.domains.every((d) => host(d) && !/[\s\\]/.test(d)))
    requireOK(
      !/(?:bearer\s|password\s*[:=]|token\s*[:=]|:\/\/[^/ ]+@)/i.test(x.auth),
    )
    requireOK(x.repositories.every((r) => !/[?#]|:\/\/[^/ ]+@/.test(r)))
    requireOK(
      !c.projects.some(
        (p) =>
          p.id !== uid &&
          p.workspace === x.workspace &&
          normal(p.name) === normal(x.name),
      ),
    )
    if (x.id) {
      requireOK(project && !x.source)
      Object.assign(project, fields)
    } else {
      const source = x.source || 'project-' + uid
      requireOK(free(source))
      c.projects.push({
        ...fields,
        id: uid,
        sources: [{ key: source, name: 'Main' }],
        archived: false,
        proofs: [],
      })
    }
  } else {
    requireOK(project)
    if (x.action === 'project-link') {
      requireOK(cli && free(x.source) && !project.archived)
      project.sources.push({ key: x.source, name: x.name })
    } else if (x.action === 'project-archive') project.archived = x.archived
    else if (x.action === 'proof-archive') {
      project.proofs = project.proofs.filter((v) => v !== x.proof)
      if (x.archived) project.proofs.push(x.proof)
    } else throw Error('Unknown catalog action')
  }
  c.version++
  const text = JSON.stringify(c)
  requireOK(Buffer.byteLength(text) < 1000000)
  db.prepare('INSERT OR REPLACE INTO studio_catalog VALUES(1,?)').run(text)
  return {
    version: c.version,
    id: uid,
    primary: c.projects.find((p) => p.id === uid)?.sources[0].key,
  }
}
