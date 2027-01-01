// Local specialist operations. Only the native router can select these operations.
import { readFileSync } from 'node:fs'
import { connect } from '../database.ts'
import { local } from '../queue.ts'
import { openStore } from '../core.ts'
import { decode } from '../settings.ts'
import { safeReason } from './problem.mjs'
const { path, headers = {}, data } = JSON.parse(readFileSync(0, 'utf8'))
const db = await connect(process.env.PROOF_DB)
const queue = local(db, 'studio')
async function call() {
  const { id, item, value, action, expected, approval, yaml } = data || {}
  if (path === '/destinations')
    return (await import('./destinations.mjs')).destinations(
      data.database,
      data.request,
    )
  if (path === '/swarm')
    return (await import('./swarm.mjs')).swarm(
      data.database,
      data.request,
      'studio',
    )
  if (path === '/integrations') {
    if (action === 'check-stable-release' && Object.keys(data).length === 1)
      return (await import('../manage.mjs')).checkStableRelease()
    const { integrations, shown } = await import('./integration-status.mjs')
    const home = process.env.PROOF_DB
    if (data.storage !== undefined && !shown(home).includes(data.storage))
      throw Error('Select a monitored project')
    return integrations(home, data)
  }
  if (path === '/reporting') {
    const { DatabaseSync } = await import('node:sqlite')
    const { sites, connection, publicationReader } =
      await import('./connections.mjs')
    const home = process.env.PROOF_DB
    const { storage, ...payload } = data
    if (
      storage !== undefined &&
      ['publication-summary', 'publication-status'].includes(action)
    ) {
      const reader = new DatabaseSync(publicationReader(home, storage), {
        readOnly: true,
        timeout: 3000,
      })
      try {
        return (await import('./reporting.mjs')).reporting(
          reader,
          payload,
          'studio',
        )
      } finally {
        reader.close()
      }
    }
    if (storage !== undefined) {
      const selected = connection(home, storage, action)
      process.env.PROOF_DB = selected.database
      process.env.PROOF_LOCAL_PROJECT = storage
      process.env.PROOF_STAFF_ADAPTER = selected.adapter
      process.env.PROOF_STAFF_STUDIO = JSON.stringify(selected.site)
    }
    if (
      storage === undefined &&
      process.env.PROOF_LOCAL_PROJECT &&
      process.env.PROOF_STAFF_STUDIO
    ) {
      const { localProfile } = await import('./staff-profiles.mjs')
      const { monitored } = await import('./connections.mjs')
      localProfile(home, process.env.PROOF_LOCAL_PROJECT, monitored)
    }
    const { useNames } = await import('./integrations.mjs')
    useNames(process.env.PROOF_DB)
    const localDb = new DatabaseSync(process.env.PROOF_DB)
    try {
      const result = (await import('./reporting.mjs')).reporting(
        localDb,
        payload,
        'studio',
      )
      if (action === 'catalog') {
        const { monitored } = await import('./connections.mjs')
        const { configuredTargets } = await import('./swarm.mjs')
        const { DEFAULT_NAME, TEXT_LIMIT, TOOL } = await import('./policy.mjs')
        let swarmTargets
        try {
          swarmTargets = configuredTargets(
            home,
            [process.env.PROOF_LOCAL_PROJECT, ...monitored(home)].filter(
              Boolean,
            ),
          )
        } catch {
          swarmTargets = null
        }
        const { connectionStatus } = await import('./destinations.mjs')
        const { join, dirname } = await import('node:path')
        const ticketProviders = {}
        const { shown, statusOf } = await import('./integration-status.mjs')
        const keys = shown(home).filter((key) => /^[a-zA-Z0-9_-]+$/.test(key))
        for (const key of keys) {
          const state = connectionStatus(join(dirname(dirname(home)), key))
          if (state) ticketProviders[key] = state
        }
        const integrations = Object.fromEntries(
          keys.map((key) => [key, statusOf(home, key)]),
        )
        const staffSites = {}
        let staffError = false
        try {
          for (const name of Object.keys(sites(home))) {
            try {
              const { site } = connection(home, name, 'list')
              staffSites[name] =
                (site.app ? site.app + ' · ' : '') + site.origin + site.prefix
            } catch {
              staffError = true
            }
          }
        } catch {
          staffError = true
        }
        return {
          ...result,
          reportingTool: {
            key: TOOL,
            name: DEFAULT_NAME,
            textLimit: TEXT_LIMIT,
          },
          ticketProviders,
          integrations,
          staffSites,
          staffError,
          connections: Object.keys(staffSites),
          swarmProjects: swarmTargets ? Object.keys(swarmTargets) : null,
          swarmTargets,
        }
      }
      return result
    } finally {
      localDb.close()
    }
  }
  if (path === '/proposal') {
    const { previewPublication } = await import('../publication.ts')
    const { plan } = previewPublication(value)
    if (plan.designs.length) throw Error('Use local CLI for designs')
    return JSON.stringify(plan)
  }
  if (path === '/assignment') return queue.replay(id, approval)
  if (path === '/journeys') {
    const view = await queue.inspect(id)
    return view.report.config.environment === 'publication'
      ? view.publicationPaths
      : view.proposals
  }
  if (path.startsWith('/summary/')) return queue.summary(path.slice(9))
  if (path.startsWith('/runs/')) return queue.inspect(path.slice(6))
  if (path === '/publication' && action === 'preview') {
    const { publicationPlan } = await import('../publication.ts')
    return {
      ...publicationPlan(value, await queue.configuration()),
      allowed: true,
    }
  }
  if (path === '/contract')
    return (await import('../api-check.ts')).studioContract(data)
  if (path === '/decode') return decode(yaml)
  if (path === '/segments') {
    const { segments } = await import('../segments.ts')
    const { digest } = await import('../reference.ts')
    const bytes = Buffer.from(data, 'base64'),
      len = Number(headers['x-reference-length']),
      format = headers['x-proof-format']
    if (
      !['html', 'email', 'md', 'json', 'docx', 'pdf'].includes(format) ||
      !Number.isSafeInteger(len) ||
      len < 1 ||
      len > 8388608 ||
      bytes.length < len ||
      bytes.length - len > 8388608
    )
      throw Error()
    const left = bytes.subarray(0, len),
      right = bytes.subarray(len)
    if (digest(left) !== headers['x-reference-sha256']) throw Error()
    return {
      format,
      reference: digest(left),
      current: digest(right),
      before: await segments(format, left),
      after: await segments(format, right),
    }
  }
  if (path === '/report-links')
    return queue.reportLinks(id, action, value, approval)
  if (path === '/issues') return queue.triage(id, item, action, value, expected)
  if (path === '/reconcile') {
    if (action === 'preview') return queue.reconcile(value, id)
    if (action === 'record' && typeof approval === 'string' && approval)
      return queue.reconcile(value, id, approval)
  }
  if (path === '/passages' && action === 'import') {
    const store = openStore(process.env.PROOF_DB)
    try {
      return store.add(value)
    } finally {
      store.close()
    }
  }
  if (path === '/rules') {
    const editor = (await import('../editorial.ts')).rules(process.env.PROOF_DB)
    try {
      if (action === 'approve') editor.approve(id, value)
      else if (action === 'withdraw') editor.withdraw(id, value)
      else if (action === 'propose') {
        if (value.kind === 'repetition') editor.propose(value.term)
        else editor.phrase(value.kind, value.term, value.replacement)
      } else if (action !== 'list') throw Error()
      return editor.list()
    } finally {
      editor.close()
    }
  }
  if (path === '/discover') {
    const bytes = Buffer.from(data, 'base64')
    return (await import('../discovery.ts')).discover(
      headers['x-discovery-origin'],
      new TextDecoder('utf-8', { fatal: true }).decode(bytes),
      headers['x-discovery-base'] || undefined,
    )
  }
  if (path === '/document' || path === '/reference') {
    const format = headers['x-proof-format'],
      content = headers['x-proof-content'],
      bytes = Buffer.from(data, 'base64')
    if (
      !['html', 'email', 'md', 'json', 'docx', 'pdf'].includes(format) ||
      !(
        path === '/reference'
          ? ['transcription', 'translation']
          : ['literature', 'interface']
      ).includes(content)
    )
      throw Error()
    if (path === '/reference') {
      const len = Number(headers['x-reference-length']),
        hash = headers['x-reference-sha256']
      if (
        !Number.isSafeInteger(len) ||
        len < 1 ||
        len > 8388608 ||
        bytes.length < len ||
        bytes.length - len > 8388608 ||
        !/^[a-f0-9]{64}$/.test(hash)
      )
        throw Error()
      const result = await (
        await import('../reference.ts')
      ).compareReference(
        format,
        bytes.subarray(0, len),
        hash,
        bytes.subarray(len),
        content,
      )
      return {
        ...result,
        total: result.findings.length,
        findings: result.findings.slice(0, 500),
      }
    }
    const parts = await (await import('../segments.ts')).segments(format, bytes)
    const editor = (await import('../editorial.ts')).rules(process.env.PROOF_DB)
    try {
      const result = editor.check(parts, content)
      return { ...result, active: result.active.length }
    } finally {
      editor.close()
    }
  }
  throw Error('Unknown operation')
}
try {
  console.log(JSON.stringify(await call()))
} catch (e) {
  console.log(JSON.stringify({ reason: safeReason(e) }))
  process.exitCode = 1
} finally {
  await db.close()
}
