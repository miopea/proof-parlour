// The organization supplies the trusted executable separately. No URL, token,
// task system or fallback is accepted from page evidence or a manifest.
import { execFileSync } from 'node:child_process'
import { isAbsolute } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { requireDelivery, TOOL, TOOL_NAME } from './policy.mjs'
import { requireEnabled } from './integrations.mjs'

const digest = (value) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const number = z.string().regex(/^[1-9]\d{0,11}$/)
const reply = z.strictObject({
  destination: z.literal(TOOL),
  key: z.string(),
  reference: number.nullable(),
  acknowledged: z.boolean(),
  notSent: z.literal(true).optional(),
  retryAfter: z.number().int().min(1).max(86400).optional(),
  matches: z
    .array(
      z.strictObject({
        reference: number,
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        exact: z.boolean(),
      }),
    )
    .max(100)
    .optional(),
  blocked: z.enum(['routing', 'duplicate']).optional(),
  // The adapter could not finish. With notSent the receiver wrote nothing.
  failed: z.literal(true).optional(),
  // The receiver answers a repeated key with its first report and writes nothing.
  retrySafe: z.literal(true).optional(),
  // Null means no answer arrived.
  http: z
    .array(
      z.strictObject({
        call: z.string().regex(/^[a-z0-9/-]{1,80}$/),
        status: z.number().int().min(100).max(599).nullable(),
      }),
    )
    .max(20)
    .optional(),
})
const run = (adapter, payload) =>
  reply.parse(
    JSON.parse(
      execFileSync(adapter, [], {
        input: JSON.stringify(payload),
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 12000,
        maxBuffer: 16384,
      }),
    ),
  )
// Looks up a receipt that cannot exist. Lookups write nothing at the receiver.
export function checkAdapter(adapter) {
  const [key, event] = [0, 0].map(() => randomBytes(32).toString('hex'))
  const answer = run(adapter, {
    destination: TOOL,
    key,
    event,
    operation: 'lookup',
    reference: null,
  })
  return answer.key === key && !answer.failed && !answer.reference
    ? {
        ok: true,
        message:
          'The adapter answered a receipt lookup. Nothing was filed or changed.',
      }
    : { ok: false, message: 'The adapter could not finish a receipt lookup.' }
}
function recordCalls(db, event, key, http) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS staff_calls(event TEXT NOT NULL,key TEXT NOT NULL,call TEXT NOT NULL,status INTEGER,at INTEGER NOT NULL)',
  )
  const add = db.prepare('INSERT INTO staff_calls VALUES(?,?,?,?,unixepoch())')
  for (const h of http) add.run(event, key, h.call, h.status)
}
export function deliver(
  db,
  packet,
  [operation, approval],
  input,
  { lookupOnly = false, receiptOnly = false, distinct = [] } = {},
) {
  const { key, existing } = packet
  const adapter = process.env.PROOF_STAFF_ADAPTER
  if (!isAbsolute(adapter || ''))
    throw Error(
      'No approved ' + TOOL_NAME + ' adapter configured. Nothing sent.',
    )
  requireDelivery(packet.site?.origin, TOOL)
  requireEnabled(process.env.PROOF_DB, TOOL)
  const mode = z.enum(['create', 'answer', 'retest']).parse(operation)
  const content =
    mode === 'create'
      ? packet
      : z
          .strictObject({
            note: z.string().trim().min(1).max(1500),
            build: z.string().regex(/^[\w.-]{1,64}$/),
          })
          .parse(JSON.parse(input))
  if (mode !== 'create' && !existing)
    throw Error('Original ' + TOOL_NAME + ' reference required')
  if (mode === 'create' && existing) return { existing, created: false }
  const request = {
    destination: TOOL,
    key,
    operation: mode,
    reference: existing,
    content,
  }
  const event = digest(mode === 'create' ? [key, mode] : request)
  const token = digest([adapter, request, event])
  if (!approval) return { request, event, approval: token, sent: false }
  if (approval !== token)
    throw Error('Preview the exact handoff before sending')
  function call(payload) {
    let result
    try {
      result = run(adapter, payload)
    } catch {
      throw Error(
        TOOL_NAME +
          ' unavailable or uncertain. Reconcile the original event. No fallback.',
      )
    }
    if (result.http) recordCalls(db, event, key, result.http)
    if (
      result.key !== key ||
      (existing && !result.failed && result.reference !== existing)
    )
      throw Error('Mismatched ' + TOOL_NAME + ' reference')
    if (
      result.failed &&
      (result.reference ||
        result.acknowledged ||
        result.blocked ||
        result.retryAfter ||
        result.matches)
    )
      throw Error('Inconsistent failure response')
    if (
      result.retryAfter &&
      (mode !== 'create' ||
        !result.notSent ||
        result.acknowledged ||
        result.blocked ||
        result.reference ||
        result.matches)
    )
      throw Error('Inconsistent rate limit response')
    return result
  }
  const paused = (result) => ({
    sent: false,
    retryAt: Math.ceil(Date.now() / 1000) + result.retryAfter,
  })
  const lookup = call({
    destination: TOOL,
    key,
    event,
    operation: 'lookup',
    ...(mode === 'create' && !receiptOnly ? { candidate: packet } : {}),
    reference: existing,
  })
  if (lookup.failed)
    throw Error(TOOL_NAME + ' lookup failed. Nothing sent by this attempt.')
  if (lookup.retryAfter) {
    if (receiptOnly || lookupOnly)
      throw Error(TOOL_NAME + ' lookup temporarily limited')
    return paused(lookup)
  }
  if (
    receiptOnly &&
    (mode !== 'create' || lookup.blocked || lookup.acknowledged)
  )
    throw Error('Unable to verify receipt')
  if (lookupOnly) {
    if (
      mode !== 'create' ||
      lookup.reference ||
      lookup.acknowledged ||
      lookup.blocked !== 'duplicate' ||
      !lookup.matches?.length
    )
      throw Error('No current comparison available')
    return { matches: lookup.matches, sent: false }
  }
  if (lookup.blocked) {
    if (lookup.reference || lookup.acknowledged || mode !== 'create')
      throw Error('Invalid preflight response')
    const reviewed =
      lookup.blocked === 'duplicate' &&
      lookup.matches?.length &&
      lookup.matches.every(
        (m) =>
          !m.exact &&
          distinct.some(
            (d) =>
              d.reference === m.reference &&
              d.fingerprint === m.fingerprint &&
              !d.exact,
          ),
      )
    if (!reviewed)
      return {
        event,
        blocked: lookup.blocked,
        matches: lookup.matches,
        sent: false,
      }
  }
  const save = (reference) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const prior = db
        .prepare(
          'SELECT reference FROM visitor_findings WHERE key=? AND reference IS NOT NULL',
        )
        .get(key)
      if (prior && prior.reference !== reference)
        throw Error('Conflicting receipt')
      db.prepare('UPDATE visitor_findings SET reference=? WHERE key=?').run(
        reference,
        key,
      )
      db.prepare(
        "INSERT OR REPLACE INTO staff_events VALUES(?,?,?,'confirmed',?,unixepoch())",
      ).run(event, key, mode, reference)
      db.exec('COMMIT')
      return { destination: TOOL, event, reference, confirmed: true }
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  if (lookup.reference && (mode === 'create' || lookup.acknowledged))
    return save(lookup.reference)
  const release = () =>
    db
      .prepare(
        "DELETE FROM staff_events WHERE event=? AND key=? AND state='unconfirmed' AND reference IS NULL",
      )
      .run(event, key)
  if (receiptOnly) {
    // A repeat with the same key cannot file twice, so the operator may send again.
    if (!lookup.retrySafe) return { confirmed: false, sent: false }
    release()
    return { confirmed: false, sent: false, released: true }
  }
  if (lookup.acknowledged) throw Error(TOOL_NAME + ' returned no reference')
  const started = db
    .prepare(
      "INSERT OR IGNORE INTO staff_events VALUES(?,?,?,'unconfirmed',NULL,unixepoch())",
    )
    .run(event, key, mode)
  if (!started.changes)
    throw Error(
      'Prior attempt recorded. Reconcile in ' +
        TOOL_NAME +
        ' without resending.',
    )
  const result = call({
    ...request,
    event,
    ...(mode === 'create' && distinct.length ? { distinct } : {}),
  })
  // Only a trusted adapter's explicit pre-write refusal can release a reservation.
  if (
    mode === 'create' &&
    result.notSent &&
    (result.blocked || result.retryAfter) &&
    !result.reference &&
    !result.acknowledged
  ) {
    release()
    if (result.retryAfter) return paused(result)
    return {
      event,
      blocked: result.blocked,
      matches: result.matches,
      sent: false,
    }
  }
  if (result.failed) {
    if (mode === 'create' && result.notSent) {
      release()
      throw Error(TOOL_NAME + ' did not accept this report. Nothing was filed.')
    }
    throw Error(
      TOOL_NAME +
        ' unavailable or uncertain. Reconcile the original event. No fallback.',
    )
  }
  if (result.blocked || result.notSent)
    throw Error('Inconsistent acknowledgement')
  if (!result.acknowledged || !result.reference)
    throw Error(TOOL_NAME + ' acknowledgement missing. Reconcile before retry.')
  return save(result.reference)
}
