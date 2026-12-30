// The licence texts of what is compiled into a package: the Rust crates and Studio's libraries.
// The Node.js packages keep their own licence files in node_modules.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

export function compiledLicenses(arch) {
  const target =
    { x64: 'x86_64', arm64: 'aarch64' }[arch] + '-unknown-linux-gnu'
  const meta = JSON.parse(
    execFileSync(
      'cargo',
      [
        'metadata',
        '--locked',
        '--format-version',
        '1',
        '--filter-platform',
        target,
      ],
      {
        encoding: 'utf8',
        maxBuffer: 1e8,
        stdio: ['ignore', 'pipe', 'inherit'],
      },
    ),
  )
  const parts = meta.packages
    .filter((p) => p.source)
    .map((p) => ({ ...p, dir: dirname(p.manifest_path) }))
  const lock = JSON.parse(readFileSync('web/package-lock.json', 'utf8'))
  for (const [path, p] of Object.entries(lock.packages))
    if (path && !p.dev && !p.optional)
      parts.push({
        name: path.replace(/^.*node_modules\//, ''),
        version: p.version,
        license: p.license,
        dir: join('web', path),
      })
  const text = parts
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .map((p) => {
      if (!existsSync(p.dir)) throw Error('Not installed: ' + p.name)
      const files = readdirSync(p.dir)
        .filter((n) =>
          /^(licen[cs]e|copying|notice|copyright|unlicense)/i.test(n),
        )
        .sort()
      if (!files.length && !p.license) throw Error('No licence for ' + p.name)
      return [
        `===== ${p.name} ${p.version} (${p.license || 'see below'})`,
        ...files.map((n) => readFileSync(join(p.dir, n), 'utf8').trim()),
      ].join('\n\n')
    })
  return (
    'Licences of the software compiled into this package.\n\n' +
    text.join('\n\n') +
    '\n'
  )
}
