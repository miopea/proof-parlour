// Build one released package: the program, its own Node.js and locked dependencies.
// usage: PROOF_RELEASE_KEY=... node package-release.mjs x64|arm64 PROGRAM OUTPUT_FOLDER
// PROOF_RELEASE_KEY is the public key (base64, SPKI) of the key that will sign the release.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createHash, createPublicKey } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { basename, join, resolve } from 'node:path'

const NODE = '24.24.0'
const [arch, given, target] = process.argv.slice(2)
const machine = { x64: 62, arm64: 183 }[arch]
const key = process.env.PROOF_RELEASE_KEY || ''
if (!machine || !given || !target)
  throw Error('Use node package-release.mjs x64|arm64 PROGRAM OUTPUT_FOLDER')
const [program, out] = [resolve(given), resolve(target)]
const { files, stageFiles } = await import('./package-files.mjs')
const { releaseVersion } = await import('./release-version.mjs')
const { packageName } = await import('./release-files.mjs')
const { compiledLicenses } = await import('./release-licenses.mjs')
if (
  createPublicKey({
    key: Buffer.from(key, 'base64'),
    format: 'der',
    type: 'spki',
  }).asymmetricKeyType !== 'ed25519'
)
  throw Error('PROOF_RELEASE_KEY must be an Ed25519 public key')
const head = readFileSync(program).subarray(0, 20)
if (head.readUInt32BE(0) !== 0x7f454c46 || head.readUInt16LE(18) !== machine)
  throw Error(program + ' was not built for ' + arch)
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
if (git('status', '--porcelain')) throw Error('Commit every change first')
const commit = git('rev-parse', 'HEAD')
const version = releaseVersion()
const cache = resolve('dist/downloads')
mkdirSync(cache, { recursive: true })
mkdirSync(out, { recursive: true })
const digest = (b) => createHash('sha256').update(b).digest('hex')
async function download(url, sum) {
  const file = join(cache, digest(url).slice(0, 12) + '-' + basename(url))
  if (!existsSync(file)) {
    const res = await fetch(url)
    if (!res.ok) throw Error(url + ' ' + res.status)
    writeFileSync(file, Buffer.from(await res.arrayBuffer()))
  }
  const body = readFileSync(file)
  if (sum && digest(body) !== sum) throw Error('Checksum of ' + url)
  return { file, sha256: digest(body), size: body.length }
}
const stage = mkdtempSync('dist/stage-')
try {
  const root = join(stage, 'proofparlour')
  stageFiles(root)
  copyFileSync(program, join(root, 'proofparlour'))
  chmodSync(join(root, 'proofparlour'), 0o755)

  const name = `node-v${NODE}-linux-${arch}`
  const site = `https://nodejs.org/dist/v${NODE}/`
  const sums = await download(site + 'SHASUMS256.txt')
  const sum = readFileSync(sums.file, 'utf8')
    .split('\n')
    .find((l) => l.endsWith(`  ${name}.tar.gz`))
    ?.split(' ')[0]
  if (!sum) throw Error('No checksum for ' + name)
  const node = await download(`${site}${name}.tar.gz`, sum)
  mkdirSync(join(root, 'runtime'))
  execFileSync('tar', [
    '-xzf',
    node.file,
    '-C',
    join(root, 'runtime'),
    '--strip-components=1',
    name + '/bin/node',
    name + '/LICENSE',
  ])

  execFileSync(
    'npm',
    [
      'ci',
      '--omit=dev',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--os=linux',
      '--cpu=' + arch,
      '--libc=glibc',
    ],
    { cwd: root, stdio: 'inherit' },
  )
  const native = readdirSync(join(root, 'node_modules/@napi-rs')).filter(
    (n) => n !== 'canvas',
  )
  if (native.join() !== `canvas-linux-${arch}-gnu`)
    throw Error('Wrong native packages: ' + native)

  // Pin the exact browser downloads. Playwright knows the addresses for this version.
  const env = {
    ...process.env,
    PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: 'ubuntu24.04-' + arch,
    PLAYWRIGHT_BROWSERS_PATH: '/browsers',
  }
  const cli = join(root, 'node_modules/playwright/cli.js')
  const playwright = (...args) =>
    execFileSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' })
  const browsers = []
  const plan = playwright('install', '--dry-run', '--no-shell', 'chromium')
  for (const part of plan.trim().split(/\n\n+/)) {
    const folder = basename(/Install location:\s+(\S+)/.exec(part)[1])
    const url = /Download url:\s+(\S+)/.exec(part)[1]
    if (!url.startsWith('https://cdn.playwright.dev/'))
      throw Error('Unexpected address ' + url)
    const { sha256, size } = await download(url)
    browsers.push({
      name: folder.replace(/-\d+$/, ''),
      title: part.split('\n')[0],
      folder,
      url,
      sha256,
      size,
    })
  }
  if (browsers.map((b) => b.name).join() !== 'chromium,ffmpeg')
    throw Error('Unexpected browser list')
  writeFileSync(
    join(root, 'browsers.json'),
    JSON.stringify(browsers, null, 2) + '\n',
  )
  const systemPackages = JSON.parse(
    readFileSync('installer/ubuntu-24.04.json', 'utf8'),
  )
  if (systemPackages.some((p) => !/^[a-z0-9][a-z0-9.+-]+$/.test(p)))
    throw Error('Check installer/ubuntu-24.04.json')

  writeFileSync(join(root, 'version.ts'), `export const version='${version}'\n`)
  writeFileSync(join(root, 'THIRD-PARTY-LICENSES.txt'), compiledLicenses(arch))
  writeFileSync(join(root, 'runtime-files.json'), JSON.stringify(files))
  writeFileSync(join(root, 'release-key.txt'), key + '\n')
  writeFileSync(
    join(root, 'release.json'),
    JSON.stringify(
      { format: 1, version, commit, arch, node: NODE, systemPackages },
      null,
      2,
    ) + '\n',
  )
  const archive = packageName(version, arch)
  const tar = join(stage, 'package.tar')
  execFileSync('tar', [
    '--sort=name',
    '--owner=0',
    '--group=0',
    '--numeric-owner',
    '--mode=u+rwX,go+rX,go-w',
    '--mtime=' + git('log', '-1', '--format=%cI'),
    '-cf',
    tar,
    '-C',
    stage,
    'proofparlour',
  ])
  execFileSync('sh', [
    '-c',
    'gzip -9n <"$1" >"$2"',
    'sh',
    tar,
    join(out, archive),
  ])
  console.log(archive, digest(readFileSync(join(out, archive))))
} finally {
  rmSync(stage, { recursive: true, force: true })
}
