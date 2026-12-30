import { request } from 'node:https'
import { resolve4 } from 'node:dns/promises'
import { createHash } from 'node:crypto'
import { setTimeout as pause } from 'node:timers/promises'
import { z } from 'zod'
import {
  publicationOrigin,
  publicationPath,
  publicAddress,
} from '../publication.ts'

const plan = z.strictObject({
  site: publicationOrigin,
  prefix: publicationPath,
  paths: z.array(publicationPath).min(1).max(500),
  remaining: z.number().int().nonnegative(),
  delayMs: z.number().int().min(1000).max(60000).default(2000),
  approval: z.string().optional(),
})
async function head(url) {
  const addresses = await resolve4(url.hostname)
  if (!addresses.length || !addresses.every(publicAddress))
    throw Error('Outside public scope')
  return new Promise((resolve, reject) => {
    const req = request(
      url,
      {
        method: 'HEAD',
        signal: AbortSignal.timeout(10000),
        agent: false,
        family: 4,
        lookup: (_host, _options, cb) => cb(null, addresses[0], 4),
      },
      (res) => {
        res.resume()
        resolve(res.statusCode)
      },
    )
    req.on('error', reject)
    req.end()
  })
}
export async function checkLinks(op, input, probe = head) {
  const { approval, ...scope } = plan.parse(input)
  const { prefix, site, paths, remaining, delayMs } = scope
  if (
    prefix.includes('?') ||
    new Set(paths).size !== paths.length ||
    paths.length > remaining ||
    paths.some(
      (p) =>
        prefix !== '/' &&
        p.split('?')[0] !== prefix &&
        !p.startsWith(prefix.replace(/\/$/, '') + '/'),
    )
  )
    throw Error('Check path scope and remaining allowance')
  const digest = createHash('sha256')
    .update(JSON.stringify(scope))
    .digest('hex')
  if (op === 'link-preview')
    return {
      scope,
      digest,
      requests: paths.length,
      method: 'HEAD',
      redirects: false,
    }
  if (op !== 'link-check' || approval !== digest)
    throw Error('Approve the exact link preview first')
  const results = []
  for (const path of paths) {
    if (results.length) await pause(delayMs)
    const status = await probe(new URL(path, site.origin)).catch(() => null)
    results.push({
      path,
      status,
      outcome: status >= 200 && status < 300 ? 'reachable' : 'unverified',
    })
    if (!status || [401, 403, 429].includes(status) || status >= 500) break
  }
  return {
    results,
    attempted: results.length,
    unchecked: paths.length - results.length,
    rendered: false,
  }
}
