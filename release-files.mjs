// The exact files of one release, and how its installer is written. Used to sign and to check.
import { readFileSync } from 'node:fs'

export const packageName = (version, arch) =>
  `proofparlour-${version}-linux-${arch}.tar.gz`
export const packages = (version) =>
  ['x64', 'arm64'].map((arch) => packageName(version, arch))
export const releaseFiles = (version) => [
  ...packages(version),
  'SHA256SUMS',
  'install.sh',
  'release-manifest.json',
  'release-manifest.json.sig',
]
export function sameFiles(found, wanted) {
  if ([...found].sort().join('\n') !== [...wanted].sort().join('\n'))
    throw Error(
      'Unexpected or missing release files: ' + [...found].sort().join(', '),
    )
}
// install.sh downloads the files of its own release, never those of a newer one.
export function installer(version, publicKey, releases) {
  if (releases && !/^https:\/\/[\w./-]+$/.test(releases))
    throw Error('Check PROOF_RELEASES')
  const text = readFileSync(
    new URL('installer/install.sh', import.meta.url),
    'utf8',
  )
    .replaceAll('@VERSION@', version)
    .replace('@PUBLIC_KEY@', publicKey)
    .replace('@DOWNLOAD@', releases ? `${releases}/v${version}` : '')
  if (text.includes("='@")) throw Error('Check installer/install.sh')
  return text
}
