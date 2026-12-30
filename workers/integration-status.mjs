// The command behind Studio's Connections panel and `explore integrations`.
// Studio may switch, pick a provider and name it. Addresses and tokens stay in operator files.
import { DatabaseSync } from 'node:sqlite'
import { basename, dirname, join } from 'node:path'
import { z } from 'zod'
import { DEFAULT_NAME, TOOL, policy } from './policy.mjs'
import {
  displayName,
  held,
  inherit,
  kind,
  kinds,
  load,
  revision,
  save,
} from './integrations.mjs'
import { connection, monitored } from './connections.mjs'
import { localProfile } from './staff-profiles.mjs'
import { checkDestination, connectionStatus } from './destinations.mjs'
import { checkSwarm, swarmStatus } from './swarm.mjs'
import { checkAdapter } from './staff.mjs'

const names = {
  [TOOL]: DEFAULT_NAME,
  github: 'GitHub Issues',
  http: 'HTTP receiver',
  swarm: 'Swarm',
  jira: 'Jira',
}
const target = { storage: z.string().max(64).optional() }
const command = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status'), ...target }),
  z.strictObject({ action: z.literal('check'), kind, ...target }),
  z.strictObject({
    action: z.literal('set'),
    kind,
    enabled: z.boolean(),
    provider: z.string().max(64),
    name: displayName.optional(),
    revision: z.string().max(64).optional(),
    project: z.uuid().optional(),
    ...target,
  }),
  z.strictObject({
    action: z.literal('reset'),
    kind,
    revision: z.string().max(64).optional(),
    project: z.uuid().optional(),
    ...target,
  }),
])
const local = (home) =>
  process.env.PROOF_LOCAL_PROJECT || basename(dirname(home))
// The workspaces this Studio may show.
export const shown = (home) => [local(home), ...monitored(home)]
const installed = (home) => basename(dirname(dirname(home))) === 'projects'
function databaseOf(home, storage) {
  if (!storage || storage === local(home)) return home
  if (!installed(home))
    throw Error('Other workspaces need the installed version of Proof Parlour')
  return join(dirname(dirname(home)), storage, 'proof.sqlite')
}
// The reporting adapter this workspace would use, and the site it is bound to.
function adapterFor(home, storage) {
  if (storage && storage !== local(home)) {
    try {
      const { adapter, site } = connection(home, storage, 'list')
      return { adapter, site }
    } catch {
      return
    }
  }
  const kept = {
    adapter: process.env.PROOF_STAFF_ADAPTER,
    site: process.env.PROOF_STAFF_STUDIO,
  }
  try {
    localProfile(home, process.env.PROOF_LOCAL_PROJECT, monitored)
    const { PROOF_STAFF_ADAPTER: adapter, PROOF_STAFF_STUDIO: site } =
      process.env
    return adapter ? { adapter, site: site && JSON.parse(site) } : undefined
  } catch {
    return
  } finally {
    for (const [k, v] of [
      ['PROOF_STAFF_ADAPTER', kept.adapter],
      ['PROOF_STAFF_STUDIO', kept.site],
    ])
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
  }
}
function describe(database, provider, adapter) {
  if (provider === TOOL) {
    const { site } = adapter || {}
    return adapter
      ? {
          connected: true,
          destination: site
            ? (site.app ? site.app + ' · ' : '') + site.origin + site.prefix
            : 'Adapter set up for the terminal only',
          origin: site?.origin,
          credential: 'Kept by the adapter',
        }
      : { problem: 'Ask your operator to set up the reporting adapter.' }
  }
  if (provider === 'jira')
    return {
      connected: true,
      destination: 'Manual handoff',
      credential: 'Not needed',
    }
  const swarm = provider === 'swarm'
  const s = swarm
    ? swarmStatus(database)
    : connectionStatus(dirname(database))
  if (s?.error)
    return { problem: 'Check the private connection file and its permissions.' }
  if (!s)
    return {
      problem: swarm
        ? 'Ask your operator to allow this workspace in the Swarm connection.'
        : 'Ask your operator to add the private destination file.',
    }
  if (!swarm && s.provider !== provider)
    return {
      problem:
        'The private destination file is for ' + names[s.provider] + '.',
    }
  return {
    connected: s.credential,
    destination: s.label,
    origin: s.origin,
    credential: s.credential ? 'Token found' : 'Token missing',
    ...(s.credential
      ? {}
      : { problem: 'Ask your operator to add the private token.' }),
  }
}
export function statusOf(home, storage) {
  const database = databaseOf(home, storage)
  const adapter = adapterFor(home, storage)
  let saved,
    current = ''
  try {
    saved = load(database)
    current = revision(database)
  } catch {}
  const states = Object.entries(kinds).map(([which, k]) => {
    const chosen = saved?.[which]
    // Without a choice, show the connection an operator already set up.
    const found =
      which === 'tasks'
        ? swarmStatus(database) && 'swarm'
        : connectionStatus(dirname(database))?.provider || (adapter && TOOL)
    const provider = chosen?.provider ?? found ?? ''
    const { origin, ...details } = provider
      ? describe(database, provider, adapter)
      : {}
    const refused =
      origin &&
      !policy(database).allows(origin, provider === TOOL ? TOOL : 'custom')
    return [
      which,
      {
        category: k.category,
        automatic: !chosen,
        found: !!found,
        enabled: chosen ? chosen.enabled : !!provider,
        provider,
        name: chosen?.name || names[provider] || k.category,
        customName: chosen?.name || '',
        providers: k.providers.map((id) => ({
          id,
          name:
            id === 'team-reports' ? 'Your reporting tool (adapter)' : names[id],
        })),
        connected: false,
        ...details,
        ...(refused
          ? {
              connected: false,
              problem: 'Your organization does not send reports there.',
            }
          : {}),
        ...(saved
          ? {}
          : {
              enabled: false,
              connected: false,
              problem: held(database, k.providers[0]),
            }),
      },
    ]
  })
  return { ...Object.fromEntries(states), revision: current }
}
async function test(home, x, transport) {
  const database = databaseOf(home, x.storage)
  const s = statusOf(home, x.storage)[x.kind]
  const no = (message) => ({ ok: false, message, sent: false })
  if (!s.provider) return no('Choose a provider first.')
  if (!s.enabled) return no(s.category + ' is turned off. Nothing contacted.')
  if (!s.connected) return no(s.problem)
  if (s.provider === 'jira')
    return {
      ok: true,
      message: 'Manual handoff. There is no connection to check.',
      sent: false,
    }
  try {
    const result =
      s.provider === TOOL
        ? checkAdapter(adapterFor(home, x.storage).adapter)
        : s.provider === 'swarm'
          ? await checkSwarm(database)
          : await checkDestination(dirname(database), transport)
    return { ...result, sent: false }
  } catch {
    return no('No usable answer. Check the address, the network and the token.')
  }
}
// Every workspace of a project follows the same choice, Fresh proofs included.
function workspaces(home, x) {
  if (!x.project) return [x.storage]
  const db = new DatabaseSync(home, { readOnly: true, timeout: 3000 })
  try {
    const row = db
      .prepare('SELECT data FROM studio_catalog WHERE singleton=1')
      .get()
    const p = JSON.parse(row.data).projects.find((p) => p.id === x.project)
    if (!p?.sources.length) throw Error('Unknown project')
    return p.sources.map((s) => s.key)
  } finally {
    db.close()
  }
}
export async function integrations(home, request, transport) {
  const x = command.parse(request)
  if (x.action === 'check') return test(home, x, transport)
  if (x.action !== 'status') {
    const files = workspaces(home, x).map((s) => databaseOf(home, s))
    if (x.revision !== undefined && x.revision !== revision(files[0]))
      throw Error('These settings changed. Check them and save again.')
    if (x.action === 'set' && !kinds[x.kind].providers.includes(x.provider))
      throw Error('Choose a provider for ' + kinds[x.kind].category)
    // Read them all first, so one unreadable file changes none of them.
    files.forEach(load)
    for (const file of files)
      save(
        file,
        x.kind,
        x.action === 'set' && {
          enabled: x.enabled,
          provider: x.provider,
          ...(x.name ? { name: x.name } : {}),
        },
      )
    return { ...statusOf(home, x.project ? undefined : x.storage), sent: false }
  }
  return { ...statusOf(home, x.storage), sent: false }
}
export function inheritLinked(home, from, to) {
  inherit(databaseOf(home, from), databaseOf(home, to))
}
