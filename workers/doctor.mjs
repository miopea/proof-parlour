import { decodeProbe } from './media-probe.mjs'
import { launchOptions } from './browser-runtime.mjs'
// Use the packaged Playwright library, with no project config or saved state.
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { chromium, firefox, webkit } from 'playwright'

import { tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:https'
import { once } from 'node:events'

async function checkTLS(browser) {
  const dir = mkdtempSync(join(tmpdir(), 'parlour-https-'))
  let server, context
  try {
    const key = join(dir, 'key.pem'),
      cert = join(dir, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        // An RSA key takes a random time to make, too long for a slow computer.
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:P-256',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-keyout',
        key,
        '-out',
        cert,
      ],
      { stdio: 'ignore', timeout: 8000 },
    )
    server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (_, res) => res.end('Local TLS ready'),
    )
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    // Only the disposable loopback probe uses a self-signed certificate.
    context = await browser.newContext({ ignoreHTTPSErrors: true })
    const probe = await context.newPage()
    const response = await probe.goto(
      'https://127.0.0.1:' + server.address().port + '/',
      { timeout: 8000 },
    )
    if (!response?.ok() || (await response.text()) !== 'Local TLS ready')
      throw Error('HTTPS unavailable')
  } finally {
    server?.close()
    server?.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
    await context?.close()
  }
}
const engines = { chromium, firefox, webkit }
const names = process.argv.slice(2)
if (!names.length) names.push('chromium')
const require = createRequire(import.meta.url)
const playwright = require('playwright/package.json').version
if (names.some((name) => !Object.hasOwn(engines, name))) {
  console.error('Use doctor with chromium, firefox or webkit.')
  process.exit(1)
}
for (const name of names) {
  const engine = engines[name]
  let browser,
    testingTLS = false
  try {
    browser = await engine.launch({
      ...launchOptions(engine),
      timeout: 15000,
    })
    const page = await browser.newPage({ offline: true })
    await page.setContent('<main>Parlour ready</main>', { timeout: 5000 })
    if (
      (await page.locator('main').innerText({ timeout: 5000 })) !==
      'Parlour ready'
    )
      throw Error('Rendering failed')
    const h264Decoded = await decodeProbe(page).catch(() => false)
    testingTLS = true
    await checkTLS(browser)
    console.log(
      JSON.stringify({
        engine: name,
        browser: browser.version(),
        playwright,
        node: process.version,
        rendered: true,
        visitorAdapterConfigured: !!(
          process.env.PROOF_VISITOR_ADAPTER &&
          isAbsolute(process.env.PROOF_VISITOR_ADAPTER) &&
          existsSync(process.env.PROOF_VISITOR_ADAPTER)
        ),
        h264Decoded,
        https: true,
      }),
    )
  } catch {
    console.error(
      testingTLS
        ? name +
            ' rendered offline but failed the local HTTPS test. Check OpenSSL, loopback access and browser TLS modules before using HTTPS.'
        : existsSync(engine.executablePath())
          ? 'Could not render with ' +
            name +
            '. Check browser permissions and Linux libraries. Ask an administrator to run the packaged Playwright install-deps ' +
            name +
            ' command.'
          : 'Missing ' +
            name +
            '. Run proofparlour setup ' +
            name +
            ' or reinstall the package.',
    )
    process.exitCode = 1
  } finally {
    await browser?.close()
  }
}
