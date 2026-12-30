// Load before Playwright resolves browser paths. Never source shell code.
import { existsSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
// A released package keeps its browsers beside the releases, apart from other tools.
const release = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))))
if (existsSync(join(release, 'release.json')))
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dirname(release), 'browsers')
const dir = join(homedir(), '.local/share/proofparlour/webkit-libs')
const libraries = join(dir, 'usr/lib/x86_64-linux-gnu')
const bundle = join(dir, 'browsers')
export const bundled =
  process.platform === 'linux' &&
  process.arch === 'x64' &&
  existsSync(bundle) &&
  (!process.env.PLAYWRIGHT_BROWSERS_PATH ||
    process.env.PLAYWRIGHT_BROWSERS_PATH === bundle) &&
  [
    dir,
    bundle,
    libraries,
    join(dir, 'tls'),
    join(libraries, 'gstreamer-1.0'),
    join(dir, 'media/usr/lib/x86_64-linux-gnu/gstreamer-1.0'),
  ]
    .filter(
      (path) => [dir, bundle, libraries].includes(path) || existsSync(path),
    )
    .every((path) => {
      if (!existsSync(path) || realpathSync(path) !== path) return false
      const s = statSync(path)
      return s.uid === process.getuid() && !(s.mode & 0o022)
    })
if (bundled) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = bundle
  const prepend = (key, ...paths) => {
    process.env[key] = [
      ...new Set(
        [...paths, ...(process.env[key] || '').split(':')].filter(Boolean),
      ),
    ].join(':')
  }
  const gst = join(libraries, 'gstreamer-1.0')
  prepend(
    'LD_LIBRARY_PATH',
    libraries,
    gst,
    join(dir, 'lib/x86_64-linux-gnu'),
    join(libraries, 'lapack'),
  )
  prepend(
    'GST_PLUGIN_PATH',
    gst,
    join(dir, 'media/usr/lib/x86_64-linux-gnu/gstreamer-1.0'),
  )
  prepend('GIO_EXTRA_MODULES', join(dir, 'tls'))
  prepend(
    'XDG_DATA_DIRS',
    join(dir, 'usr/share'),
    '/usr/local/share',
    '/usr/share',
  )
}

// Playwright's default Ubuntu probe uses system package records, not local
// GStreamer plugins. Still run our actual HTTPS, render and decode probes.
export function launchOptions(engine) {
  if (engine.name() === 'chromium') return { channel: 'chromium' }
  if (bundled && engine.name() === 'webkit')
    return { executablePath: engine.executablePath() }
  return {}
}
