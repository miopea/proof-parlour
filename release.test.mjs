import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  symlinkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  compareVersions,
  backup,
  rotateLocal,
  retainedBuilds,
  fetchVerified,
  readManifest,
  unpack,
} from './manage.mjs'
import { installer, packageName, releaseFiles } from './release-files.mjs'
import { releaseVersion } from './release-version.mjs'
import { files } from './package-files.mjs'

test('versions sort with test versions before the finished one', () => {
  const sorted = ['0.9.0', '0.10.0-rc.2', '0.10.0-rc.10', '0.10.0', '1.0.0']
  assert.deepEqual([...sorted].reverse().sort(compareVersions), sorted)
  assert.equal(compareVersions('1.2.3-rc.1', '1.2.3-rc.1'), 0)
})
const keys = generateKeyPairSync('ed25519')
const publicKey = keys.publicKey
  .export({ format: 'der', type: 'spki' })
  .toString('base64')
const manifest = (name = 'proofparlour-1.0.0-linux-x64.tar.gz') =>
  Buffer.from(
    JSON.stringify({
      format: 1,
      version: '1.0.0',
      files: { 'linux-x64': { name, sha256: 'a'.repeat(64), size: 1 } },
    }),
  )
test('only the signed manifest is accepted', () => {
  const body = manifest(),
    signature = sign(null, body, keys.privateKey)
  assert.equal(readManifest(body, signature, publicKey).version, '1.0.0')
  const changed = Buffer.from(body.toString().replace('1.0.0', '9.0.0'))
  assert.throws(() => readManifest(changed, signature, publicKey), /signature/)
  const other = generateKeyPairSync('ed25519').privateKey
  assert.throws(
    () => readManifest(body, sign(null, body, other), publicKey),
    /signature/,
  )
  const outside = manifest('../x.tar.gz')
  assert.throws(
    () =>
      readManifest(outside, sign(null, outside, keys.privateKey), publicKey),
    /Invalid/,
  )
})
test('a changed, short or long download is deleted', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-release-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const [from, to] = [join(dir, 'from'), join(dir, 'to')]
  const body = Buffer.from('package')
  const want = {
    sha256: createHash('sha256').update(body).digest('hex'),
    size: body.length,
  }
  writeFileSync(from, body)
  await fetchVerified(from, to, want)
  assert.deepEqual(readFileSync(to), body)
  for (const bad of ['packagE', 'pack', 'package and more']) {
    writeFileSync(from, bad)
    await assert.rejects(fetchVerified(from, to, want))
    assert.equal(existsSync(to), false)
  }
})
test('a browser that cannot be unpacked gives the reason', async () => {
  const run = (code) => unpack(process.execPath, ['-e', code], process.env)
  await run("console.log('fine')")
  await assert.rejects(
    run(
      "console.log('|####| 50% of 170 MiB\\nFailed to install browsers\\nno space left');process.exitCode=1",
    ),
    (e) =>
      e.message.startsWith('Failed to install browsers\nno space left\n') &&
      /exit code 1\)\. It is safe to run the same command again/.test(
        e.message,
      ),
  )
  await assert.rejects(
    run("process.kill(process.pid,'SIGKILL')"),
    /stopped by SIGKILL/,
  )
})
test('install.sh names the reason on unsupported systems and changes nothing', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-shell-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const run = (uname, ...args) => {
    writeFileSync(join(dir, 'uname'), `#!/bin/sh\ncase $1 in ${uname} esac\n`, {
      mode: 0o755,
    })
    const r = spawnSync('sh', ['installer/install.sh', ...args], {
      encoding: 'utf8',
      env: { PATH: dir + ':' + process.env.PATH, HOME: dir },
    })
    assert.equal(r.status, 1)
    assert.equal(existsSync(join(dir, '.local')), false)
    return r.stderr
  }
  const linux = '-s) echo Linux;; -r) echo 6.6;;'
  assert.match(run('-s) echo Darwin;;'), /macOS is not supported/)
  assert.match(run(linux + ' -m) echo riscv64;;'), /not supported: riscv64/)
  assert.match(
    run('-s) echo Linux;; -m) echo x86_64;; -r) echo 4.4.0-19041-Microsoft;;'),
    /WSL 1/,
  )
  assert.match(run(linux + ' -m) echo x86_64;;', '--wrong'), /Unknown option/)
})
test('the README installs the version being released', () => {
  const readme = readFileSync('README.md', 'utf8'),
    version = releaseVersion()
  const address = version.includes('-')
    ? `releases/download/v${version}/install.sh`
    : 'releases/latest/download/install.sh'
  assert.ok(readme.includes(address), address)
  for (const [, named] of readme.matchAll(/(\d+\.\d+\.\d+-rc\.\d+)/g))
    assert.equal(named, version)
})
test('every packaged file finds the installed browser', () => {
  for (const file of files.filter((f) => /\.(ts|mjs)$/.test(f))) {
    const text = readFileSync(file, 'utf8')
    const loads = text.search(/^import (?!type).* from 'playwright'/m)
    if (loads < 0) continue
    const path = text.search(/^import .*browser-runtime\.mjs'/m)
    assert.ok(
      path >= 0 && path < loads,
      file + ' must import browser-runtime.mjs before playwright',
    )
  }
})
test('a release is published only with exactly the signed files', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-check-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const version = releaseVersion(),
    commit = 'c'.repeat(40),
    address = 'https://example.org/releases'
  const digest = (b) => createHash('sha256').update(b).digest('hex')
  const put = (name, body) => writeFileSync(join(dir, name), body)
  const sums = () =>
    put(
      'SHA256SUMS',
      releaseFiles(version)
        .filter((n) => n !== 'SHA256SUMS')
        .map((n) => digest(readFileSync(join(dir, n))) + '  ' + n + '\n')
        .join(''),
    )
  const write = () => {
    const list = {}
    for (const arch of ['x64', 'arm64']) {
      const name = packageName(version, arch)
      put(name, arch)
      list['linux-' + arch] = { name, sha256: digest(arch), size: arch.length }
    }
    const body = Buffer.from(
      JSON.stringify({ format: 1, version, commit, files: list }),
    )
    put('release-manifest.json', body)
    put('release-manifest.json.sig', sign(null, body, keys.privateKey))
    put('install.sh', installer(version, publicKey, address))
    sums()
  }
  const check = (at = commit) =>
    spawnSync(process.execPath, ['check-release.mjs', dir, at], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PROOF_RELEASE_KEY: publicKey,
        PROOF_RELEASES: address,
      },
    })
  write()
  assert.equal(check().status, 0, check().stderr)
  assert.match(check('d'.repeat(40)).stderr, /another version or commit/)
  put('install-arm64.sh', 'extra')
  assert.match(check().stderr, /Unexpected or missing/)
  rmSync(join(dir, 'install-arm64.sh'))
  // Checksums written again after a change do not help.
  put('install.sh', readFileSync(join(dir, 'install.sh')) + '\n# changed\n')
  sums()
  assert.match(check().stderr, /install\.sh is not/)
  write()
  put(packageName(version, 'x64'), 'x65')
  sums()
  assert.match(check().stderr, /Not the signed package/)
})

test('rotate only confirmed builds and complete backups', async (t) => {
  const { DatabaseSync } = await import('node:sqlite')
  const base = mkdtempSync(join(tmpdir(), 'pp-retain-'))
  t.after(() => rmSync(base, { recursive: true, force: true }))
  const path = (...args) => join(base, ...args)
  mkdirSync(path('projects', 'example'), { recursive: true })
  const file = path('projects', 'example', 'proof.sqlite')
  const db = new DatabaseSync(file)
  db.exec('create table proofs(id integer);insert into proofs values(1)')
  db.close()
  const first = backup({ base }, '1.0.0')
  writeFileSync(join(first, 'personal.txt'), 'manual')
  const other = path('backups', 'manual')
  mkdirSync(other)
  for (let i = 1; i <= 5; i++) backup({ base }, '1.0.' + i)
  assert.equal(readdirSync(path('backups')).length, 5)
  assert.ok(existsSync(other) && existsSync(join(first, 'personal.txt')))
  writeFileSync(file, 'broken database')
  assert.throws(() => backup({ base }, '2.0.0'))
  assert.equal(readdirSync(path('backups')).length, 5)
  for (const n of [
    'release-000000',
    'release-000001',
    'release-000002',
    'release-000003',
    'release-custom',
  ]) {
    mkdirSync(path(n))
    if (n === 'release-custom') continue
    writeFileSync(path(n, '.local-build'), n)
    writeFileSync(path(n, 'runtime-files.json'), '[]')
  }
  symlinkSync('release-000000', path('current'))
  rotateLocal(base, 'release-000001')
  assert.ok(
    existsSync(path('release-custom')) &&
      existsSync(path('current')) &&
      existsSync(path('release-000001')),
  )
  assert.equal(
    readdirSync(base).filter((n) => n.startsWith('release-')).length,
    4,
  )
  for (const n of ['release-v1', 'release-v2', 'release-v3', 'release-v4']) {
    mkdirSync(path(n))
    writeFileSync(path(n, 'release.json'), '{"version":"1.0.0"}')
  }
  const kept = retainedBuilds(base, ['release-v1', 'release-v2'])
  assert.equal(kept.length, 3)
  assert.ok(kept.includes('release-v1') && kept.includes('release-v2'))
})
