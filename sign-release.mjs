// Write the signed manifest, the installer and the checksums for a folder of packages.
// usage: PROOF_SIGNING_KEY_FILE=key.pem [PROOF_RELEASES=https://...] node sign-release.mjs FOLDER
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readManifest } from './manage.mjs'
import { releaseVersion } from './release-version.mjs'

const dir = process.argv[2]
const privateKey = createPrivateKey(
  readFileSync(process.env.PROOF_SIGNING_KEY_FILE),
)
if (privateKey.asymmetricKeyType !== 'ed25519')
  throw Error('Use an Ed25519 key')
const publicKey = createPublicKey(privateKey)
  .export({ format: 'der', type: 'spki' })
  .toString('base64')
const version = releaseVersion()
// install.sh downloads the files of its own release, never those of a newer one.
const releases = process.env.PROOF_RELEASES || ''
if (releases && !/^https:\/\/[\w./-]+$/.test(releases))
  throw Error('Check PROOF_RELEASES')
const download = releases && `${releases}/v${version}`
if (existsSync(join(dir, 'release-manifest.json')))
  throw Error('This folder is already signed. Releases are never changed.')

const digest = (b) => createHash('sha256').update(b).digest('hex')
const lines = [],
  commits = new Set(),
  sums = []
for (const arch of ['x64', 'arm64']) {
  const name = `proofparlour-${version}-linux-${arch}.tar.gz`
  const body = readFileSync(join(dir, name))
  const read = (file) =>
    execFileSync('tar', ['-xzOf', join(dir, name), 'proofparlour/' + file], {
      encoding: 'utf8',
    })
  const info = JSON.parse(read('release.json'))
  if (
    info.version !== version ||
    info.arch !== arch ||
    read('release-key.txt').trim() !== publicKey
  )
    throw Error('Check ' + name)
  commits.add(info.commit)
  const sha256 = digest(body)
  sums.push([sha256, name])
  lines.push(
    `  "linux-${arch}": ${JSON.stringify({ name, sha256, size: body.length })}`,
  )
}
if (commits.size !== 1) throw Error('The packages come from different commits')
// One package to a line. install.sh reads this without a JSON tool.
const manifest = Buffer.from(
  `{\n "format": 1,\n "version": "${version}",\n "commit": "${[...commits][0]}",\n "files": {\n${lines.join(',\n')}\n }\n}\n`,
)
const signature = sign(null, manifest, privateKey)
readManifest(manifest, signature, publicKey)
const installer = readFileSync(
  new URL('installer/install.sh', import.meta.url),
  'utf8',
)
  .replaceAll('@VERSION@', version)
  .replace('@PUBLIC_KEY@', publicKey)
  .replace('@DOWNLOAD@', download)
if (installer.includes("='@")) throw Error('Check installer/install.sh')
for (const [name, body] of [
  ['release-manifest.json', manifest],
  ['release-manifest.json.sig', signature],
  ['install.sh', installer],
]) {
  writeFileSync(join(dir, name), body, { flag: 'wx' })
  sums.push([digest(body), name])
}
writeFileSync(
  join(dir, 'SHA256SUMS'),
  sums.map((s) => s.join('  ')).join('\n') + '\n',
  { flag: 'wx' },
)
console.log(version, [...commits][0])
