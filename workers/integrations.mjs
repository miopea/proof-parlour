// What one workspace may contact: Issue Reporting and Task Management, each with its own switch.
// The file sits beside the workspace's database. Without it every connection an operator set up
// works as before. It never holds an address or a credential.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { nameTool, TOOL } from './policy.mjs'

export const kinds = {
  issues: { category: 'Issue Reporting', providers: [TOOL, 'github', 'http'] },
  tasks: { category: 'Task Management', providers: ['swarm', 'jira'] },
}
export const kind = z.enum(['issues', 'tasks'])
export const displayName = z
  .string()
  .trim()
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} .&'()-]{0,39}$/u, 'Use a short plain name')
const entry = (which) =>
  z
    .strictObject({
      enabled: z.boolean(),
      provider: z.enum(kinds[which].providers),
      name: displayName.optional(),
    })
    .optional()
const settings = z.strictObject({
  version: z.literal(1),
  issues: entry('issues'),
  tasks: entry('tasks'),
})
// Where to find a credential. The value itself never goes in a settings file.
export const credential = z.union([
  z.strictObject({ file: z.string().regex(/^[a-zA-Z0-9][\w.-]{0,63}$/) }),
  z.strictObject({ env: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/) }),
])
export function protectedFile(file) {
  const st = statSync(file)
  if (
    realpathSync(file) !== file ||
    !st.isFile() ||
    (process.getuid && st.uid !== process.getuid()) ||
    st.mode & 0o077 ||
    st.size >= 65536
  )
    throw Error('Protect connector files')
  return readFileSync(file, 'utf8').trim()
}
export function secret(ref, dir) {
  let value
  try {
    value = ref.env ? process.env[ref.env] : protectedFile(join(dir, ref.file))
  } catch {}
  if (!value || value.length < 16 || /\s/.test(value))
    throw Error('Check connector token')
  return value
}
const fileFor = (database) => join(dirname(database), 'integrations.json')
function text(database) {
  return database && existsSync(fileFor(database))
    ? protectedFile(fileFor(database))
    : ''
}
export function load(database) {
  const saved = text(database)
  return saved ? settings.parse(JSON.parse(saved)) : { version: 1 }
}
export const revision = (database) =>
  createHash('sha256').update(text(database)).digest('hex')
export const kindOf = (provider) =>
  Object.keys(kinds).find((k) => kinds[k].providers.includes(provider))
// The reason a provider may not be contacted from this workspace, if there is one.
export function held(database, provider) {
  const which = kindOf(provider)
  if (!which) return ''
  const { category } = kinds[which]
  let e
  try {
    e = load(database)[which]
  } catch {
    return 'Check the connection settings of this workspace. Nothing is sent until they can be read.'
  }
  if (!e) return ''
  if (!e.enabled) return category + ' is turned off for this workspace.'
  return e.provider === provider
    ? ''
    : category + ' uses another provider in this workspace.'
}
export function requireEnabled(database, provider) {
  const reason = held(database, provider)
  if (reason) throw Error(reason + ' Nothing sent.')
}
function write(database, value) {
  const file = fileFor(database)
  if (!value.issues && !value.tasks) {
    if (existsSync(file)) unlinkSync(file)
    return
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const next = file + '.next-' + process.pid
  writeFileSync(next, JSON.stringify(settings.parse(value), null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  })
  renameSync(next, file)
}
export function save(database, which, value) {
  const saved = load(database)
  delete saved[which]
  write(database, { ...saved, ...(value ? { [which]: value } : {}) })
}
// A workspace newly linked to a project starts with that project's choices.
export function inherit(from, to) {
  if (from !== to && text(from) && !text(to)) write(to, load(from))
}
// Messages use the name chosen for this workspace. Saved records keep the provider id.
export function useNames(database) {
  let e
  try {
    e = load(database).issues
  } catch {}
  nameTool(e?.provider === TOOL ? e.name : undefined)
}
