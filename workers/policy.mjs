// An organization's rules live in one settings file beside the installed releases.
// The lock remembers which sites those rules cover, so a missing or changed file refuses
// delivery for them instead of falling back to the open defaults.
import {
  existsSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'

const name = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/)
const host = z.string().regex(/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/)
const path = z.string().regex(/^(?:\/|(?:\/[a-z0-9_-]+)+)$/)
const tool = z.strictObject({
  key: name,
  name: z.string().regex(/^[\w][\w .&-]{0,39}$/),
})
const settings = z.strictObject({
  version: z.literal(1),
  id: name,
  // The tool where an organization's own staff report problems. Saved records keep the key.
  // textLimit is the longest report text that tool accepts, attribution included.
  reportingTool: tool.extend({
    textLimit: z.number().int().min(500).max(5000).optional(),
  }),
  hosts: z.array(host).min(1).max(50),
  destinations: z.array(name).min(1),
  apps: z.record(
    name,
    z.strictObject({
      sites: z
        .array(
          z.strictObject({
            origin: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
            prefix: z.string().regex(/^(\/[a-z0-9_-]+)*$/),
            target: name,
            // Addresses this site had before. Saved reports from them belong to this site.
            formerly: z
              .array(z.string().regex(/^https:\/\/[a-z0-9.-]+$/))
              .max(10)
              .default([]),
            // Address prefixes such as /fr that lead to the same page in another language.
            languages: z
              .array(z.string().regex(/^[a-z]{2,3}$/))
              .max(20)
              .default([]),
          }),
        )
        .min(1),
      // The longest matching path decides which app owns a page. "exact" pages win over any path.
      paths: z.array(path).min(1),
      exact: z.array(path).default([]),
      // Only lower-case letters, digits, "_" and "-" in each part of the address.
      plain: z.boolean().default(false),
    }),
  ),
  instructions: z.string().max(12000).default(''),
})
const lock = z.strictObject({
  id: name,
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  hosts: z.array(host),
  targets: z.array(name),
  tool,
})
const digest = (text) => createHash('sha256').update(text).digest('hex')
const targetsOf = (s) =>
  Object.values(s.apps).flatMap((a) => a.sites.map((x) => x.target))
const covers = (hosts, value) => {
  const h = new URL(value).hostname
  return hosts.some((x) => h === x || h.endsWith('.' + x))
}
function parse(text) {
  const s = settings.parse(JSON.parse(text))
  for (const { sites } of Object.values(s.apps))
    for (const { origin } of sites)
      if (!covers(s.hosts, origin))
        throw Error('List the host of every site in the settings file')
  const sites = Object.values(s.apps).flatMap((a) => a.sites)
  for (const { origin, formerly } of sites)
    for (const old of formerly)
      if (
        !covers(s.hosts, old) ||
        sites.some(
          (x) =>
            x.origin === old ||
            (x.formerly.includes(old) && x.origin !== origin),
        )
      )
        throw Error('Check the former addresses in the settings file')
  const known = ['local', 'swarm', 'jira', 'custom', s.reportingTool.key]
  if (
    known.indexOf(s.reportingTool.key) !== 4 ||
    s.destinations.some((d) => !known.includes(d))
  )
    throw Error('Check the destinations in the settings file')
  return s
}
function secure(file) {
  const st = statSync(file)
  if (
    !st.isFile() ||
    realpathSync(file) !== file ||
    st.mode & 0o077 ||
    (process.getuid && st.uid !== process.getuid())
  )
    throw Error('Protect the organization settings')
  return readFileSync(file, 'utf8')
}
function base(database) {
  const projects = dirname(dirname(database || ''))
  return basename(projects) === 'projects' ? dirname(projects) : undefined
}
// Named apps cannot work without settings, so their sites count as covered before
// the settings are first installed.
function linked(dir) {
  const pointer = join(dir, 'catalog-home')
  if (!existsSync(pointer)) return []
  const file = join(
    dir,
    'projects',
    name.parse(readFileSync(pointer, 'utf8').trim()),
    'private/staff-apps.json',
  )
  return existsSync(file)
    ? Object.values(JSON.parse(readFileSync(file, 'utf8')))
    : []
}
function load(database) {
  const dir = base(database)
  if (!dir) return { hosts: [], targets: [] }
  const file = join(dir, 'organization.json'),
    lockFile = join(dir, 'organization.lock')
  const out = { hosts: [], targets: [] }
  try {
    for (const site of linked(dir)) {
      out.hosts.push(new URL(site.origin).hostname)
      out.targets.push(site.target)
    }
    if (existsSync(lockFile)) {
      const kept = lock.parse(JSON.parse(secure(lockFile)))
      out.hosts.push(...kept.hosts)
      out.targets.push(...kept.targets)
      out.sha256 = kept.sha256
      out.tool = kept.tool
    }
  } catch {
    // Which sites are covered is unknown, so all of them are.
    return { ...out, unknown: true }
  }
  if (!existsSync(file)) return out
  try {
    const text = secure(file),
      s = parse(text)
    out.hosts.push(...s.hosts)
    out.targets.push(...targetsOf(s))
    if (digest(text) === out.sha256) out.settings = s
  } catch {
    if (!out.sha256) return { ...out, unknown: true }
  }
  return out
}
// Read once for each command. A missing settings file keeps the name and key from the lock.
const loaded = load(process.env.PROOF_DB)
export const TEXT_LIMIT = loaded.settings?.reportingTool.textLimit ?? 500
const installed = loaded.tool ?? {
  key: 'team-reports',
  name: 'Issue Reporting',
}
export const TOOL = installed.key
export const DEFAULT_NAME = installed.name
// The name shown for one workspace. nameTool changes it when that workspace has its own.
export let TOOL_NAME = DEFAULT_NAME
export const nameTool = (name) => {
  TOOL_NAME = name || DEFAULT_NAME
}
const under = (route, p) =>
  p === '/' || route === p || route.startsWith(p + '/')
function owner(apps, app, route) {
  const mine = new Set(apps[app].sites.map((s) => s.origin))
  let best
  for (const [key, a] of Object.entries(apps)) {
    if (!a.sites.some((s) => mine.has(s.origin))) continue
    if (a.exact.includes(route)) return key
    for (const p of a.paths)
      if (under(route, p) && (!best || p.length > best.path.length))
        best = { key, path: p }
  }
  // "/fr/members" and "/Members" belong to nobody rather than to the app at the root.
  if (best?.path === '/') {
    const lower = route.toLowerCase()
    const local = lower.replace(/^\/[a-z]{2,3}(-[a-z]+)?(?=\/)/, '')
    for (const a of Object.values(apps))
      if (
        a.sites.some((s) => mine.has(s.origin)) &&
        a.paths.some((p) => p !== '/' && (under(lower, p) || under(local, p)))
      )
        return
  }
  return best?.key
}
export function policy(database = process.env.PROOF_DB) {
  const { settings: s, hosts, targets, unknown } = load(database)
  const moved = Object.values(s?.apps ?? {}).flatMap((a) => a.sites)
  // A report that names no site is covered as soon as any site is.
  const covered = (site) =>
    unknown ||
    (!site && hosts.length > 0) ||
    (/^https?:/.test(site) ? covers(hosts, site) : targets.includes(site ?? ''))
  return {
    settings: s,
    covered,
    allows: (site, destination) =>
      !covered(site) || !!s?.destinations.includes(destination),
    matchesProfile: (site) =>
      !!s &&
      Object.hasOwn(s.apps, site.app) &&
      s.apps[site.app].sites.some(
        (x) =>
          x.origin === site.origin &&
          x.prefix === site.prefix &&
          x.target === site.target,
      ),
    // Where a page saved under a former address is now.
    current: (address) =>
      moved.find((x) => x.formerly.includes(address))?.origin ?? address,
    // Every address, past and present, of the same site.
    addresses: (address) => [
      address,
      ...moved
        .filter((x) => x.origin === address || x.formerly.includes(address))
        .flatMap((x) => [x.origin, ...x.formerly]),
    ],
    accepts(app, route) {
      if (
        !s ||
        !Object.hasOwn(s.apps, app) ||
        !/^\/(?!\/)[a-zA-Z0-9_.~/-]*$/.test(route) ||
        new URL(route, 'https://page.invalid').pathname !== route
      )
        return false
      const p = route.replace(/\/$/, '') || '/'
      return (
        (!s.apps[app].plain ||
          /^\/(?:[a-z0-9_-]+(?:\/[a-z0-9_-]+)*)?$/.test(p)) &&
        owner(s.apps, app, p) === app
      )
    },
    // A page address with its language prefix taken off, for sites that list languages.
    resolvePage(site, route) {
      const known = s?.apps[site?.app]?.sites.find(
        (x) =>
          x.languages.length &&
          x.origin === site.origin &&
          x.prefix === site.prefix &&
          x.target === site.target,
      )
      const match = /^(?:\/([a-z]{2,3}))?((?:\/[a-z0-9_-]+)+\/?)$/.exec(route)
      if (!known || !match) return
      const language = known.languages.includes(match[1]) ? match[1] : undefined
      const page = language ? match[2] : route
      if (!under(page.replace(/\/$/, ''), known.prefix || '/')) return
      return { origin: known.origin, route: page, language: language || 'en' }
    },
  }
}
export function requireDelivery(site, destination, database) {
  const p = policy(database)
  if (p.allows(site, destination)) return
  throw Error(
    p.settings
      ? 'This organization does not send reports for this site there. Nothing sent.'
      : 'The organization settings for this site are missing or changed. Install them again. Nothing sent.',
  )
}
export function organization(database, [action = 'status', source] = []) {
  const dir = base(database)
  if (action === 'install') {
    if (!dir) throw Error('Select an installed project')
    if (!isAbsolute(source || '')) throw Error('Give the full path of the file')
    const text = readFileSync(source, 'utf8'),
      s = parse(text)
    const lockFile = join(dir, 'organization.lock')
    if (
      existsSync(lockFile) &&
      lock.parse(JSON.parse(secure(lockFile))).id !== s.id
    )
      throw Error('Another organization is installed here')
    const write = (file, body) => {
      const next = file + '.next-' + process.pid
      writeFileSync(next, body, { mode: 0o600, flag: 'wx' })
      renameSync(next, file)
    }
    // The lock goes first: stopping between the two refuses delivery.
    write(
      lockFile,
      JSON.stringify({
        id: s.id,
        sha256: digest(text),
        hosts: s.hosts,
        targets: [...new Set(targetsOf(s))],
        // Only the name and key: earlier versions read this file too.
        tool: { key: s.reportingTool.key, name: s.reportingTool.name },
      }),
    )
    write(join(dir, 'organization.json'), text)
  } else if (action !== 'status')
    throw Error('Use organization status or organization install FILE')
  const { settings: s, hosts, unknown } = load(database)
  if (s)
    return {
      state: 'ready',
      id: s.id,
      reportingTool: s.reportingTool,
      hosts: s.hosts,
      destinations: s.destinations,
      instructions: s.instructions,
    }
  return unknown || hosts.length
    ? {
        state: 'refusing',
        next: 'The organization settings are missing or changed. Reports for its sites cannot be sent until they are installed again.',
      }
    : { state: 'none' }
}
