// Check a signed release folder before it is published. Trusts only this checkout and the public key.
// usage: PROOF_RELEASE_KEY=... PROOF_RELEASES=https://... node check-release.mjs FOLDER COMMIT
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { readManifest } from './manage.mjs'
import {
  installer,
  packages,
  releaseFiles,
  sameFiles,
} from './release-files.mjs'
import { releaseVersion } from './release-version.mjs'

const [dir, commit] = process.argv.slice(2)
const { PROOF_RELEASE_KEY: key = '', PROOF_RELEASES: releases = '' } =
  process.env
const version = releaseVersion()
sameFiles(readdirSync(dir), releaseFiles(version))
const read = (name) => readFileSync(join(dir, name))
const m = readManifest(
  read('release-manifest.json'),
  read('release-manifest.json.sig'),
  key,
)
if (m.version !== version || m.commit !== commit)
  throw Error('The manifest is for another version or commit')
sameFiles(
  Object.values(m.files).map((f) => f.name),
  packages(version),
)
const digest = (b) => createHash('sha256').update(b).digest('hex')
for (const f of Object.values(m.files)) {
  const body = read(f.name)
  if (body.length !== f.size || digest(body) !== f.sha256)
    throw Error('Not the signed package: ' + f.name)
}
if (read('install.sh').toString() !== installer(version, key.trim(), releases))
  throw Error('install.sh is not the one from this commit')
const sums = releaseFiles(version).filter((n) => n !== 'SHA256SUMS')
const listed = read('SHA256SUMS').toString().trim().split('\n').sort()
if (
  listed.join() !==
  sums
    .map((n) => digest(read(n)) + '  ' + n)
    .sort()
    .join()
)
  throw Error('SHA256SUMS does not match the files')
console.log('Checked', version, commit)
