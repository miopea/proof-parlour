// Local assignment activity. Claude log monitoring requires explicit opt-in.
// Only static event labels and event times leave this process.
import { openSync, readSync, fstatSync, constants, closeSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { randomUUID } from 'node:crypto'
import { lstatSync, readdirSync, realpathSync } from 'node:fs'
import { join, dirname, basename } from 'node:path'

// Monitor only the assignment's dedicated image directory. No content or paths in events.
export function scanCaptures(
  db,
  id,
  root,
  now = Math.floor(Date.now() / 1000),
) {
  const start = db
    .prepare(
      "select min(at) at from proof_activity where assignment=? and kind='start'",
    )
    .get(id)?.at
  if (
    !start ||
    !db
      .prepare("select 1 from proof_assignments where id=? and phase='active'")
      .get(id)
  )
    return false
  if (!/^[a-f0-9-]{36}$/i.test(id)) throw Error('Invalid assignment')
  const parent = join(root, 'private'),
    dir = join(parent, 'proof-captures-' + id)
  const stat = lstatSync(dir, { throwIfNoEntry: false })
  if (
    !stat ||
    !stat.isDirectory() ||
    !lstatSync(parent).isDirectory() ||
    stat.uid !== process.getuid() ||
    stat.mode & 0o077
  )
    return false
  let newest = 0,
    count = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile() || !/[.](png|jpe?g|webp)$/i.test(entry.name)) continue
    const f = lstatSync(join(dir, entry.name), { throwIfNoEntry: false })
    if (!f?.isFile() || !f.size || f.uid !== stat.uid) continue
    const at = Math.floor(f.mtimeMs / 1000)
    if (at < start || at > now) continue
    count++
    newest = Math.max(newest, at)
  }
  if (newest)
    db.prepare(
      `insert or ignore into proof_activity(assignment,at,kind,label)
 select id,?,'capture',? from proof_assignments where id=? and phase='active'
 and not exists(select 1 from proof_activity where assignment=? and kind='capture' and at>=?)`,
    ).run(
      newest,
      count +
        (count === 1 ? ' capture saved locally' : ' captures saved locally'),
      id,
      id,
      newest,
    )
  return true
}
export async function watchCaptures(id) {
  const db = new DatabaseSync(process.env.PROOF_DB, { open: false })
  db.open()
  try {
    db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF')
    const token = randomUUID()
    if (!scanCaptures(db, id, dirname(process.env.PROOF_DB))) return
    db.exec(
      'CREATE TABLE IF NOT EXISTS capture_observers(assignment TEXT PRIMARY KEY,token TEXT NOT NULL)',
    )
    db.prepare('INSERT OR REPLACE INTO capture_observers VALUES(?,?)').run(
      id,
      token,
    )
    const owns = db.prepare(
      'select 1 from capture_observers where assignment=? and token=?',
    )
    const until = Date.now() + 12 * 3600000
    try {
      while (Date.now() < until) {
        if (
          !lstatSync(process.env.PROOF_DB, { throwIfNoEntry: false }) ||
          !owns.get(id, token)
        )
          break
        try {
          if (!scanCaptures(db, id, dirname(process.env.PROOF_DB))) break
        } catch (e) {
          if (![5, 6].includes(e.errcode)) throw e
        }
        await sleep(10000)
      }
    } finally {
      db.prepare(
        'delete from capture_observers where assignment=? and token=?',
      ).run(id, token)
    }
  } finally {
    db.close()
  }
}

export function signals(line) {
  if (!line.includes('"tool_use"') && !line.includes('"tool_result"')) return []
  let row
  try {
    row = JSON.parse(line)
  } catch {
    return []
  }
  const at = Math.floor(Date.parse(row?.timestamp) / 1000)
  if (
    !Number.isFinite(at) ||
    !Array.isArray(row?.message?.content) ||
    row.isSidechain
  )
    return []
  const out = new Set()
  for (const c of row.message.content) {
    if (row.type === 'user' && c?.type === 'tool_result') {
      out.add(c.is_error ? 'Tool returned an error' : 'Tool returned a result')
    }
    if (row.type !== 'assistant' || c?.type !== 'tool_use') continue
    const name = c.name
    out.add(
      name === 'Read' &&
        /\.(png|jpg|jpeg|webp)$/i.test(String(c.input?.file_path || ''))
        ? 'Inspecting an image'
        : name === 'AskUserQuestion'
          ? 'Waiting for operator input'
          : name === 'Bash'
            ? 'Running a local command'
            : name === 'Read'
              ? 'Reading a file'
              : name === 'Write'
                ? 'Writing a file'
                : 'Using a tool',
    )
  }
  return [...out].map((label) => ({ at, label }))
}
export async function observe(db, id, file, since, interval = 2500) {
  const active = db.prepare(
    "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
  )
  if (!active.get(id)) throw Error('No active assignment')
  const add = db.prepare(
    "INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label) SELECT id,?,'tool',? FROM proof_assignments WHERE id=? AND phase='active'",
  )
  const fd = openSync(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  )
  try {
    if (!fstatSync(fd).isFile()) throw Error('Expected a regular file')
    const chunk = Buffer.alloc(65536)
    let carry = '',
      skip = false
    const until = Date.now() + 12 * 3600000
    while (Date.now() < until && active.get(id)) {
      let bytes = readSync(fd, chunk)
      if (!bytes) {
        await sleep(interval)
        continue
      }
      const rows = chunk.toString('utf8', 0, bytes).split('\n')
      rows[0] = carry + rows[0]
      carry = rows.pop()
      for (const row of rows) {
        if (skip) {
          skip = false
          continue
        }
        for (const { label, at } of signals(row)) {
          if (at >= since && at <= Math.floor(Date.now() / 1000) + 5)
            add.run(at, label, id)
        }
      }
      if (carry.length > 2_000_000) {
        carry = ''
        skip = true
      }
    }
  } finally {
    closeSync(fd)
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [id, file] = process.argv.slice(2)
  try {
    if (id === '--captures') {
      await watchCaptures(file)
    } else {
      const db = new DatabaseSync(process.env.PROOF_DB)
      db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF')
      const started = db
        .prepare(
          "SELECT min(at) at FROM proof_activity WHERE assignment=? AND kind='start'",
        )
        .get(id).at
      if (!started) throw Error()
      await observe(db, id, file, started)
      db.close()
    }
  } catch {
    console.error(
      'Activity observer stopped. Check the active assignment and the selected local session file.',
    )
    process.exitCode = 1
  }
}

// Attach only to a dedicated, approved Playwright context. No URL, content or
// session identifiers are stored. Silence must never masquerade as progress.
export function monitorBrowser(context, dir) {
  const id = basename(dir).replace(/^proof-captures-/, '')
  const root = dirname(dirname(dir)),
    file = join(root, 'proof.sqlite')
  if (
    !/^[a-f0-9-]{36}$/i.test(id) ||
    dir !== join(root, 'private', 'proof-captures-' + id) ||
    realpathSync(dir) !== dir ||
    realpathSync(file) !== file ||
    !lstatSync(dir).isDirectory() ||
    lstatSync(dir).mode & 0o077 ||
    lstatSync(dir).uid !== process.getuid()
  )
    throw Error('Use the capture-space directory for this proof')
  const db = new DatabaseSync(file, { timeout: 300 })
  let stopped = false,
    until = 0
  const labels = {
    document: 'Browser loaded a page',
    response: 'Browser received application data',
    inspection: 'Agent inspected evidence',
    interaction: 'Browser interaction recorded',
  }
  const close = () => {
    if (stopped) return
    stopped = true
    context.off('response', response)
    context.off('close', close)
    db.close()
  }
  const emit = (kind) => {
    if (stopped) return false
    if (!Object.hasOwn(labels, kind)) throw Error('Unknown activity')
    if (Date.now() < until) return true
    until = Date.now() + 5000
    try {
      const saved = db
        .prepare(
          "INSERT OR IGNORE INTO proof_activity(assignment,at,kind,label) SELECT id,unixepoch(),'browser',? FROM proof_assignments WHERE id=? AND phase='active'",
        )
        .run(labels[kind], id)
      if (
        !saved.changes &&
        !db
          .prepare(
            "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
          )
          .get(id)
      )
        close()
      return !stopped
    } catch (err) {
      if (![5, 6].includes(err.errcode)) close()
      return false
    }
  }
  function response(r) {
    const request = r.request()
    if (
      request.resourceType() === 'document' &&
      request.isNavigationRequest() &&
      r.status() < 400
    )
      emit('document')
    else if (
      ['fetch', 'xhr'].includes(request.resourceType()) &&
      request.method() === 'GET' &&
      r.status() >= 200 &&
      r.status() < 300
    )
      emit('response')
  }
  try {
    db.exec('PRAGMA trusted_schema=OFF')
    if (
      !db
        .prepare(
          "SELECT 1 FROM proof_assignments WHERE id=? AND phase='active'",
        )
        .get(id)
    )
      throw Error('No active proof')
    context.on('response', response)
    context.once('close', close)
    return { close, record: emit }
  } catch (e) {
    close()
    throw e
  }
}
