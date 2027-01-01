// Install, update, roll back and remove a released package. One user, no background service.
// Every download is checked against a signed manifest before anything in it runs.
import {
  accessSync,
  closeSync,
  constants,
  cpSync,
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

const RELEASES =
  'https://github.com/miopea/proof-parlour/releases/latest/download/'
const root = dirname(realpathSync(fileURLToPath(import.meta.url)))
const say = (text) => console.error(text)
const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const release = (dir) =>
  existsSync(join(dir, 'release.json'))
    ? json(join(dir, 'release.json'))
    : undefined
const semver = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/

export function compareVersions(a, b) {
  const [x, y] = [a, b].map((v) => {
    const [core, ...rest] = v.split('-')
    return { core: core.split('.').map(Number), pre: rest.join('-') }
  })
  for (let i = 0; i < 3; i++)
    if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i]
  if (!x.pre || !y.pre) return x.pre ? -1 : y.pre ? 1 : 0
  const [p, q] = [x.pre.split('.'), y.pre.split('.')]
  for (let i = 0; i < Math.max(p.length, q.length); i++) {
    if (p[i] === undefined) return -1
    if (q[i] === undefined) return 1
    if (p[i] === q[i]) continue
    const numbers = [p[i], q[i]].map((s) => /^\d+$/.test(s))
    if (numbers[0] && numbers[1]) return p[i] - q[i]
    if (numbers[0] !== numbers[1]) return numbers[0] ? -1 : 1
    return p[i] < q[i] ? -1 : 1
  }
  return 0
}
// The manifest names each package, its size and its SHA-256. The signature covers the manifest.
export function readManifest(body, signature, publicKey) {
  const key = createPublicKey({
    key: Buffer.from(publicKey.trim(), 'base64'),
    format: 'der',
    type: 'spki',
  })
  if (!verify(null, body, key, signature))
    throw Error('The release signature does not match. Nothing was installed.')
  const m = JSON.parse(body.toString('utf8'))
  if (m.format !== 1 || !semver.test(m.version))
    throw Error('Unknown release format')
  for (const f of Object.values(m.files))
    if (
      !/^proofparlour-[\w.-]+\.tar\.gz$/.test(f.name) ||
      !/^[a-f0-9]{64}$/.test(f.sha256) ||
      !Number.isSafeInteger(f.size)
    )
      throw Error('Invalid release manifest')
  return m
}
async function fetchBytes(url, limit) {
  const res = await fetch(url, { signal: AbortSignal.timeout(30000) })
  if (res.status === 404)
    throw Object.assign(Error('No published release was found.'), {
      status: 404,
    })
  if (!res.ok) throw Error('Download failed with status ' + res.status)
  const body = Buffer.from(await res.arrayBuffer())
  if (body.length > limit) throw Error('Unexpected release file')
  return body
}
// Copy or download one file, and keep it only when its size and SHA-256 are right.
export async function fetchVerified(source, target, { sha256, size }) {
  const hash = createHash('sha256')
  let done = 0,
    shown = -1
  const meter = new Transform({
    transform(chunk, _, next) {
      done += chunk.length
      if (done > size) return next(Error('Download is larger than expected'))
      hash.update(chunk)
      const percent = Math.floor((done / size) * 10) * 10
      if (percent !== shown && size > 2e7) {
        shown = percent
        say('  ' + percent + '% of ' + Math.ceil(size / 1e6) + ' MB')
      }
      next(null, chunk)
    },
  })
  try {
    let input
    if (/^https?:/.test(source)) {
      const res = await fetch(source, { signal: AbortSignal.timeout(1800000) })
      if (!res.ok || !res.body)
        throw Error('Download failed with status ' + res.status)
      input = Readable.fromWeb(res.body)
    } else input = createReadStream(source)
    await pipeline(input, meter, createWriteStream(target, { mode: 0o600 }))
    if (done !== size || hash.digest('hex') !== sha256)
      throw Error('The checksum does not match. The file was not used.')
  } catch (e) {
    rmSync(target, { force: true })
    throw e
  }
}
// Playwright writes its reason for stopping to standard output, among the progress lines.
export async function unpack(command, args, env) {
  const child = spawn(command, args, {
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  let output = ''
  child.stdout.setEncoding('utf8').on('data', (text) => {
    output = (output + text).slice(-20000)
  })
  const [code, signal] = await once(child, 'close')
  if (code === 0) return
  const lines = output
    .split(/[\r\n]+/)
    .filter((l) => l.trim() && !/\d% of /.test(l))
  throw Error(
    [
      ...lines.slice(-20),
      'The browser could not be unpacked (' +
        (signal ? 'stopped by ' + signal : 'exit code ' + code) +
        '). It is safe to run the same command again.',
    ].join('\n'),
  )
}
// Playwright unpacks Chromium, and gets it from here after the check, not from the network.
// Firefox and WebKit are optional. Playwright downloads those itself, over HTTPS, without our checksum.
export async function installBrowsers(dir, engines) {
  // A mirror set in the environment would replace the checked download.
  const env = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        // Playwright also reads its settings under npm's names.
        ([k]) => !/^(npm_(package_)?config_)?playwright_/i.test(k),
      ),
    ),
    PLAYWRIGHT_BROWSERS_PATH: join(dirname(dir), 'browsers'),
    // Playwright would remove the browser that the earlier release still needs.
    PLAYWRIGHT_SKIP_BROWSER_GC: '1',
  }
  const playwright = join(dir, 'node_modules/playwright/cli.js')
  // During installation the folder has moved, so the path this process started from is gone.
  const node = join(dir, 'runtime/bin/node')
  if (engines.includes('chromium')) {
    const wanted = json(join(dir, 'browsers.json')).filter(
      (b) =>
        !existsSync(
          join(env.PLAYWRIGHT_BROWSERS_PATH, b.folder, 'INSTALLATION_COMPLETE'),
        ),
    )
    if (wanted.length) {
      mkdirSync(env.PLAYWRIGHT_BROWSERS_PATH, { recursive: true })
      const temp = mkdtempSync(join(dirname(dir), '.browser-'))
      let server
      try {
        const files = new Map()
        for (const b of wanted) {
          say('Downloading ' + b.title)
          const file = join(temp, basename(b.url))
          await fetchVerified(b.url, file, b)
          files.set(basename(b.url), file)
        }
        server = createServer((req, res) => {
          const file = files.get(basename(req.url || ''))
          if (!file) return void res.writeHead(404).end()
          res.writeHead(200, { 'content-length': lstatSync(file).size })
          createReadStream(file).pipe(res)
        })
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        await unpack(node, [playwright, 'install', 'chromium', '--no-shell'], {
          ...env,
          PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:' + server.address().port,
          NO_PROXY: '127.0.0.1',
          no_proxy: '127.0.0.1',
        })
      } finally {
        server?.close()
        server?.closeAllConnections()
        rmSync(temp, { recursive: true, force: true })
      }
    }
  }
  const others = engines.filter((e) => e !== 'chromium')
  if (others.length)
    execFileSync(node, [playwright, 'install', ...others], {
      env,
      stdio: 'inherit',
    })
}
function ask(question, yes) {
  if (yes) return true
  let tty
  try {
    tty = openSync('/dev/tty', 'r+')
  } catch {
    return false
  }
  try {
    process.stderr.write(question + ' [y/N] ')
    const buffer = Buffer.alloc(64)
    const answer = buffer.toString('utf8', 0, readSync(tty, buffer)).trim()
    return /^y(es)?$/i.test(answer)
  } finally {
    closeSync(tty)
  }
}
function missingLibraries(dir) {
  const browsers = join(dirname(dir), 'browsers')
  const folder = json(join(dir, 'browsers.json')).find(
    (b) => b.name === 'chromium',
  ).folder
  const home = join(browsers, folder)
  const chrome = readdirSync(home)
    .map((n) => join(home, n, 'chrome'))
    .find((f) => existsSync(f))
  if (!chrome)
    throw Error('The browser is incomplete. Run the installer again.')
  const out = spawnSync('ldd', [chrome], { encoding: 'utf8' }).stdout || ''
  return [...out.matchAll(/^\s*(\S+) => not found/gm)].map((m) => m[1])
}
function systemLibraries(dir, yes) {
  const missing = missingLibraries(dir)
  if (!missing.length) return
  const packages = json(join(dir, 'release.json')).systemPackages
  const admin = process.getuid() === 0 ? '' : 'sudo '
  const steps = [
    admin + 'apt-get update',
    admin + 'apt-get install -y --no-install-recommends ' + packages.join(' '),
  ]
  say(
    '\nThe browser needs system libraries that Ubuntu does not include yet (' +
      missing.length +
      ' missing).\nThis is the only step that changes your system. It needs administrator access:\n',
  )
  for (const s of steps) say('  ' + s)
  say('')
  if (!ask('Run these two commands now?', yes))
    throw Error(
      'Nothing was changed on your system. Run the two commands above, then run the installer again.',
    )
  for (const s of steps)
    execFileSync('/bin/sh', ['-c', s], {
      stdio: ['inherit', 'inherit', 'inherit'],
    })
  if (missingLibraries(dir).length)
    throw Error(
      'Some browser libraries are still missing: ' + missingLibraries(dir),
    )
}
function layout(prefix) {
  const base = join(prefix, 'share/proofparlour')
  return {
    prefix,
    base,
    bin: join(prefix, 'bin/proofparlour'),
    current: join(base, 'current'),
    state: join(base, 'install.json'),
  }
}
const readLink = (file) => {
  try {
    return readlinkSync(file)
  } catch (e) {
    if (e.code === 'ENOENT') return ''
    throw Error('Another file is already at ' + file, { cause: e })
  }
}
// A copy built from source, or run by an organization, is never touched.
function assertOwned(at) {
  const prior = readLink(at.current),
    link = readLink(at.bin)
  if (
    (prior && !release(join(at.base, prior))) ||
    (link && link !== join(at.current, 'proofparlour')) ||
    (link && !prior)
  )
    throw Error(
      'A copy that was built from source is installed at ' +
        at.base +
        '. This installer leaves it alone. Choose another place with PROOF_PREFIX=/full/path.',
    )
  return prior
}
function lock(at) {
  mkdirSync(at.base, { recursive: true, mode: 0o700 })
  const file = join(at.base, '.installing')
  for (let retry = 0; ; retry++)
    try {
      writeFileSync(file, String(process.pid), { flag: 'wx', mode: 0o600 })
      break
    } catch (e) {
      const pid = Number(readFileSync(file, 'utf8'))
      if (e.code !== 'EEXIST' || retry || (pid && existsSync('/proc/' + pid)))
        throw Error('Another installation is running.', { cause: e })
      rmSync(file, { force: true })
    }
  return () => rmSync(file, { force: true })
}
// Studio, or an agent connected to it, would keep using the files being replaced.
function running(at) {
  // The command that started this one is not Studio.
  const mine = new Set()
  for (let pid = process.pid; pid > 1; ) {
    mine.add(pid)
    const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
    pid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
  }
  return readdirSync('/proc')
    .filter((p) => /^\d+$/.test(p) && !mine.has(Number(p)))
    .filter((p) => {
      try {
        const exe = readlinkSync('/proc/' + p + '/exe')
        return (
          exe.startsWith(at.base + '/release-') &&
          basename(exe.replace(' (deleted)', '')) === 'proofparlour'
        )
      } catch {
        return false
      }
    })
}
function assertStopped(at) {
  const pids = running(at)
  if (pids.length)
    throw Error(
      'Proof Parlour is running (process ' +
        pids.join(', ') +
        '). Stop Studio with Ctrl+C, close agents that use it, then try again.',
    )
}
function projects(at) {
  const dir = join(at.base, 'projects')
  return existsSync(dir)
    ? readdirSync(dir).filter((p) => existsSync(join(dir, p, 'proof.sqlite')))
    : []
}
// Only rotate completed backups made by this installer. A manual copy or
// a folder with extra files must never become a cleanup candidate.
function databaseHashes(dir) {
  const files = {}
  for (const name of readdirSync(dir).sort()) {
    if (name === '.verified.json') continue
    const folder = join(dir, name)
    if (
      !lstatSync(folder).isDirectory() ||
      !existsSync(join(folder, 'proof.sqlite'))
    )
      return null
    for (const f of readdirSync(folder).sort()) {
      const path = join(folder, f)
      if (!/^proof\.sqlite(-wal|-shm)?$/.test(f) || !lstatSync(path).isFile())
        return null
      const hash = createHash('sha256'),
        buffer = Buffer.alloc(65536)
      const fd = openSync(path, 'r')
      try {
        let n
        while ((n = readSync(fd, buffer, 0, buffer.length, null)))
          hash.update(buffer.subarray(0, n))
      } finally {
        closeSync(fd)
      }
      files[name + '/' + f] = hash.digest('hex')
    }
  }
  return Object.keys(files).length ? files : null
}
export function backup(at, version) {
  const names = projects(at)
  if (!names.length) return
  const parent = join(at.base, 'backups')
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  if (!lstatSync(parent).isDirectory() || !semver.test(version))
    throw Error('Invalid backup location')
  const dir = mkdtempSync(join(parent, version + '-' + Date.now() + '-'))
  try {
    for (const p of names) {
      const source = join(at.base, 'projects', p)
      mkdirSync(join(dir, p), { mode: 0o700 })
      for (const f of readdirSync(source)) {
        if (!/^proof\.sqlite(-wal|-shm)?$/.test(f)) continue
        const file = join(source, f)
        if (realpathSync(file) !== file || !lstatSync(file).isFile())
          throw Error('Check the project database path')
        cpSync(file, join(dir, p, f))
      }
    }
    const hashes = databaseHashes(dir)
    if (!hashes) throw Error('Could not verify database backup')
    for (const p of names) {
      const file = join(dir, p, 'proof.sqlite')
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      const db = new DatabaseSync(file, { readOnly: true })
      try {
        if (db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
          throw Error('Database integrity check failed')
      } finally {
        db.close()
      }
    }
    const verified = databaseHashes(dir)
    if (!verified) throw Error('Invalid database snapshot')
    writeFileSync(join(dir, '.verified.json'), JSON.stringify(verified), {
      flag: 'wx',
      mode: 0o600,
    })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  const valid = []
  for (const name of readdirSync(parent)) {
    const path = join(parent, name),
      marker = join(path, '.verified.json')
    if (
      !/^\d+\.\d+\.\d+[-.\w]*-\d{13}-[A-Za-z0-9]{6}$/.test(name) ||
      !lstatSync(path).isDirectory() ||
      !existsSync(marker) ||
      !lstatSync(marker).isFile()
    )
      continue
    const actual = databaseHashes(path)
    if (actual && JSON.stringify(actual) === readFileSync(marker, 'utf8'))
      valid.push(path)
  }
  valid.sort(
    (a, b) =>
      lstatSync(join(b, '.verified.json')).mtimeMs -
      lstatSync(join(a, '.verified.json')).mtimeMs,
  )
  if (valid.includes(dir))
    for (const old of valid.filter((x) => x !== dir).slice(2))
      rmSync(old, { recursive: true })
  return dir
}

// Local installs mark only successful builds. Signed releases have a separate
// manifest and may share a parent with source builds.
export function retainedBuilds(base, keep, local = false) {
  const installed = readdirSync(base)
    .filter((n) => {
      const d = join(base, n)
      if (!/^release-[A-Za-z0-9_.-]+$/.test(n) || !lstatSync(d).isDirectory())
        return false
      if (local)
        return (
          existsSync(join(d, '.local-build')) &&
          readFileSync(join(d, '.local-build'), 'utf8') === n &&
          existsSync(join(d, 'runtime-files.json'))
        )
      return !!release(d)
    })
    .sort(
      (a, b) =>
        lstatSync(join(base, b)).ctimeMs - lstatSync(join(base, a)).ctimeMs,
    )
  const protectedNames = new Set(keep.filter(Boolean))
  for (const n of installed) {
    if ([...protectedNames].filter((x) => installed.includes(x)).length >= 3)
      break
    protectedNames.add(n)
  }
  return [...protectedNames]
}
export function rotateLocal(base, prior) {
  const active = readLink(join(base, 'current'))
  const keep = retainedBuilds(base, [active, prior], true)
  for (const n of readdirSync(base)) {
    const dir = join(base, n)
    if (
      keep.includes(n) ||
      !/^release-[A-Za-z0-9]{6}$/.test(n) ||
      !lstatSync(dir).isDirectory()
    )
      continue
    const marker = join(dir, '.local-build')
    if (
      !existsSync(marker) ||
      !lstatSync(marker).isFile() ||
      readFileSync(marker, 'utf8') !== n ||
      !existsSync(join(dir, 'runtime-files.json'))
    )
      continue
    if (
      ['projects', 'private', 'proof.sqlite', 'release.json'].some((f) =>
        existsSync(join(dir, f)),
      )
    )
      continue
    if (readLink(join(base, 'current')) !== active || running({ base }).length)
      return
    rmSync(dir, { recursive: true })
  }
}
function point(link, target) {
  mkdirSync(dirname(link), { recursive: true })
  const next = link + '.next-' + process.pid
  rmSync(next, { force: true })
  symlinkSync(target, next)
  renameSync(next, link)
}
const cleanEnv = () => {
  const env = { ...process.env }
  for (const k of [
    'PROOF_DB',
    'PROOF_EVIDENCE_DIR',
    'PROOF_DESIGN_DIR',
    'PLAYWRIGHT_BROWSERS_PATH',
    'NODE_OPTIONS',
  ])
    delete env[k]
  return env
}
function refreshGuides(at, dir) {
  for (const p of projects(at)) {
    const skill = '.agents/skills/proof-interview/SKILL.md'
    if (!existsSync(join(at.base, 'projects', p, skill))) continue
    execFileSync(
      join(dir, 'runtime/bin/node'),
      [join(dir, 'local-cli.mjs'), '--project', p, 'setup', '--guides'],
      { env: cleanEnv(), stdio: 'ignore' },
    )
  }
}
const mark = ['# >>> proofparlour >>>', '# <<< proofparlour <<<']
// The exact lines for this copy, so that another copy's lines are never touched.
const pathLine = (at) =>
  "export PATH='" + dirname(at.bin).replaceAll("'", "'\\''") + '\':"$PATH"'
const pathBlock = (at) => ['', mark[0], pathLine(at), mark[1], ''].join('\n')
function addPath(at, allowed) {
  const dir = dirname(at.bin)
  if ((process.env.PATH || '').split(':').includes(dir)) return
  const rc = join(
    homedir(),
    basename(process.env.SHELL || '') === 'zsh' ? '.zshrc' : '.bashrc',
  )
  if (
    allowed &&
    !(existsSync(rc) && readFileSync(rc, 'utf8').includes(pathBlock(at)))
  ) {
    writeFileSync(rc, pathBlock(at), { flag: 'a' })
    say('Added ' + dir + ' to your PATH in ' + rc + '.')
  }
  say(
    'Open a new terminal to use the command, or run this once here:\n  ' +
      pathLine(at),
  )
}
function removePath(at) {
  for (const name of ['.bashrc', '.zshrc']) {
    const rc = join(homedir(), name)
    if (!existsSync(rc)) continue
    const text = readFileSync(rc, 'utf8')
    const from = text.indexOf(pathBlock(at))
    if (from < 0) continue
    const next = rc + '.proofparlour-next'
    cpSync(realpathSync(rc), next)
    writeFileSync(
      next,
      text.slice(0, from) + text.slice(from + pathBlock(at).length),
    )
    renameSync(next, realpathSync(rc))
  }
}
function prune(at, keep) {
  if (keep.length) keep = retainedBuilds(at.base, keep)
  for (const n of readdirSync(at.base)) {
    const dir = join(at.base, n)
    if (/^\.(staging|browser)-/.test(n) && !keep.includes(n))
      rmSync(dir, { recursive: true, force: true })
    if (
      /^release-/.test(n) &&
      !keep.includes(n) &&
      lstatSync(dir).isDirectory() &&
      release(dir)
    )
      rmSync(dir, { recursive: true, force: true })
  }
  const browsers = join(at.base, 'browsers')
  if (!existsSync(browsers)) return
  // Remove only the Chromium builds that no kept release uses.
  const used = new Set(
    keep
      .filter((n) => n && existsSync(join(at.base, n, 'browsers.json')))
      .flatMap((n) => json(join(at.base, n, 'browsers.json')))
      .map((b) => b.folder),
  )
  for (const n of readdirSync(browsers))
    if (/^(chromium|ffmpeg)-\d+$/.test(n) && !used.has(n))
      rmSync(join(browsers, n), { recursive: true, force: true })
}
// Runs from the unpacked package, which was verified before this file was started.
async function install(flags) {
  const info = release(root)
  if (!info) throw Error('Use the released package.')
  const staging = basename(dirname(root))
  const prefix = flags.prefix || join(homedir(), '.local')
  if (realpathSync(layout(prefix).base) !== layout(prefix).base)
    throw Error(
      'The installation folder is reached through a link: ' +
        layout(prefix).base +
        '. Give the real folder with PROOF_PREFIX=/full/path.',
    )
  const at = layout(prefix)
  if (dirname(dirname(root)) !== at.base || !/^\.staging-/.test(staging))
    throw Error('Start with install.sh.')
  if (info.arch !== process.arch)
    throw Error('This package is for ' + info.arch)
  const prior = assertOwned(at)
  const before = prior && release(join(at.base, prior)).version
  if (prior && compareVersions(info.version, before) < 0)
    throw Error(
      'The newer version ' +
        before +
        ' is installed. Use proofparlour rollback to go back to an earlier one.',
    )
  const unlock = lock(at)
  const name =
    'release-' + info.version + '-' + staging.slice('.staging-'.length)
  const dir = join(at.base, name)
  let active = false
  try {
    if (prior) assertStopped(at)
    renameSync(root, dir)
    rmSync(join(at.base, staging), { recursive: true, force: true })
    await installBrowsers(dir, ['chromium'])
    systemLibraries(dir, flags.yes)
    say('Checking the browser')
    const run = (...args) =>
      execFileSync(join(dir, 'proofparlour'), args, {
        env: cleanEnv(),
        stdio: ['ignore', 'ignore', 'inherit'],
      })
    run('doctor')
    say('The browser works.')
    if (process.env.PROOF_TEST_FAIL === 'before-switch')
      throw Error('Test stop')
    if (prior) {
      assertStopped(at)
      const saved = backup(at, release(join(at.base, prior)).version)
      if (saved) say('Backed up your projects to ' + saved)
    }
    point(at.current, name)
    active = true
    try {
      point(at.bin, join(at.current, 'proofparlour'))
      if (!projects(at).includes('default')) run('setup')
      refreshGuides(at, dir)
      if (process.env.PROOF_TEST_FAIL === 'after-switch')
        throw Error('Test stop')
    } catch (e) {
      // Put the earlier release back. The projects were not changed by the switch.
      if (prior) {
        point(at.current, prior)
        refreshGuides(at, join(at.base, prior))
      } else {
        rmSync(at.current, { force: true })
        rmSync(at.bin, { force: true })
      }
      active = false
      throw e
    }
    const same = before === info.version
    const previous = same ? state(at).previous : prior
    writeFileSync(at.state, JSON.stringify({ previous: previous || '' }), {
      mode: 0o600,
    })
    prune(at, [name, previous])
  } finally {
    if (!active) rmSync(dir, { recursive: true, force: true })
    unlock()
  }
  say('\nInstalled The Proof Parlour ' + info.version + '.')
  say('Your agent workspace is ' + join(at.base, 'projects/default'))
  addPath(at, !flags.noPath)
  say(
    '\n  proofparlour sandbox   try the fictional sample\n  proofparlour studio    start Studio for your own site\n',
  )
  if (flags.offer && ask('Try the sample now?', false))
    spawnSync(at.bin, ['sandbox'], { env: cleanEnv(), stdio: 'inherit' })
}
const state = (at) => (existsSync(at.state) ? json(at.state) : {})
function installed() {
  const base = dirname(root)
  const at = layout(dirname(dirname(base)))
  if (at.base !== base || !assertOwned(at))
    throw Error('Run this from an installed release.')
  return at
}
// Studio may only check the fixed stable feed. No caller-supplied URL or installer flags.
export async function checkStableRelease() {
  installed()
  const current = release(root).version
  let body
  try {
    body = await fetchBytes(new URL('release-manifest.json', RELEASES), 65536)
  } catch (error) {
    if (error.status === 404) return { current, latest: null, available: false }
    throw error
  }
  const { version } = readManifest(
    body,
    await fetchBytes(new URL('release-manifest.json.sig', RELEASES), 1024),
    readFileSync(join(root, 'release-key.txt'), 'utf8'),
  )
  if (version.includes('-')) throw Error('Expected a stable release')
  return {
    current,
    latest: version,
    available: compareVersions(version, current) > 0,
  }
}
async function update(flags) {
  const at = installed(),
    now = release(root)
  const from = flags.from || RELEASES
  const web = /^https:\/\//.test(from)
  if (!web && !isAbsolute(from))
    throw Error('Give --from a full folder path or an https address.')
  const get = (name, limit) =>
    web
      ? fetchBytes(new URL(name, from.replace(/\/?$/, '/')), limit)
      : readFileSync(join(from, name))
  let manifest
  try {
    manifest = await get('release-manifest.json', 65536)
  } catch (e) {
    // GitHub's latest release leaves out test versions, so there may be none yet.
    if (e.status === 404 && !flags.from && now.version.includes('-'))
      return say(
        'There is no finished release yet. You have the test version ' +
          now.version +
          '.',
      )
    throw e
  }
  const m = readManifest(
    manifest,
    await get('release-manifest.json.sig', 1024),
    readFileSync(join(root, 'release-key.txt'), 'utf8'),
  )
  const order = compareVersions(m.version, now.version)
  if (m.version.includes('-') && !flags.prerelease)
    throw Error(
      m.version +
        ' is a test version. Updates stay on finished releases. Use --prerelease to choose it.',
    )
  if (order === 0) return say('Up to date: ' + now.version)
  if (order < 0)
    throw Error(
      m.version +
        ' is older than ' +
        now.version +
        '. Use proofparlour rollback to go back.',
    )
  if (flags.check)
    return say(m.version + ' is available. You have ' + now.version + '.')
  const file = m.files['linux-' + process.arch]
  if (!file) throw Error('This release has no package for ' + process.arch)
  assertStopped(at)
  const stage = mkdtempSync(join(at.base, '.staging-'))
  try {
    say('Downloading ' + m.version)
    const archive = join(stage, 'package.tar.gz')
    await fetchVerified(
      web
        ? new URL(file.name, from.replace(/\/?$/, '/')).href
        : join(from, file.name),
      archive,
      file,
    )
    execFileSync('tar', ['-xzf', archive, '-C', stage, '--no-same-owner'])
    rmSync(archive)
    const next = join(stage, 'proofparlour')
    const args = ['install', '--prefix', at.prefix, '--no-path']
    if (flags.yes) args.push('--yes')
    const done = spawnSync(
      join(next, 'runtime/bin/node'),
      [join(next, 'manage.mjs'), ...args],
      { stdio: 'inherit' },
    )
    if (done.status !== 0)
      throw Error(
        'The update did not finish. You still have ' + now.version + '.',
      )
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}
function rollback(flags) {
  const at = installed(),
    { previous } = state(at)
  const target = previous && join(at.base, previous)
  if (!target || !release(target))
    throw Error('There is no earlier release to go back to.')
  assertStopped(at)
  const [now, then] = [release(root).version, release(target).version]
  say(
    'Going back from ' +
      now +
      ' to ' +
      then +
      '. Your projects stay as they are.',
  )
  if (!ask('Continue?', flags.yes)) throw Error('Nothing was changed.')
  const unlock = lock(at)
  try {
    const saved = backup(at, now)
    point(at.current, previous)
    refreshGuides(at, target)
    writeFileSync(at.state, JSON.stringify({ previous: basename(root) }), {
      mode: 0o600,
    })
    say('Now using ' + then + '.' + (saved ? ' Backup: ' + saved : ''))
  } finally {
    unlock()
  }
}
function uninstall(flags) {
  const at = installed()
  assertStopped(at)
  say('This removes the program, its browsers and the PATH line it added.')
  say('It keeps your projects, evidence, settings and backups in ' + at.base)
  if (!ask('Remove The Proof Parlour?', flags.yes))
    throw Error('Nothing was removed.')
  const unlock = lock(at)
  rmSync(at.bin, { force: true })
  rmSync(at.current, { force: true })
  prune(at, [])
  rmSync(join(at.base, 'browsers'), { recursive: true, force: true })
  rmSync(at.state, { force: true })
  removePath(at)
  unlock()
  say('Removed. Your work is still in ' + join(at.base, 'projects'))
}
function parse(args) {
  const flags = {}
  const names = {
    '--yes': 'yes',
    '--no-path': 'noPath',
    '--check': 'check',
    '--prerelease': 'prerelease',
    '--offer': 'offer',
  }
  for (let i = 0; i < args.length; i++) {
    if (names[args[i]]) flags[names[args[i]]] = true
    else if (['--from', '--prefix'].includes(args[i]) && args[i + 1])
      flags[args[i].slice(2)] = args[++i]
    else throw Error('Unknown option ' + args[i])
  }
  if (flags.prefix) flags.prefix = resolve(flags.prefix)
  return flags
}
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === join(root, 'manage.mjs')
) {
  process.umask(0o077)
  const actions = { install, update, rollback, uninstall }
  const [action, ...rest] = process.argv.slice(2)
  try {
    if (!Object.hasOwn(actions, action)) throw Error('Unknown command')
    accessSync(dirname(root), constants.W_OK)
    await actions[action](parse(rest))
  } catch (e) {
    say('\n' + e.message)
    process.exitCode = 1
  }
}
