// A signed-in adapter session against a local single-page app. Synthetic data only.
import { chromium } from 'playwright'
import { captureReview } from './workers/playwright-review.mjs'
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { promisify } from 'node:util'

const app = `
const show=(id,text)=>{const p=document.createElement('p');p.id=id;p.textContent=id+': '+text;document.querySelector('main').append(p)}
const attempt=async(id,url,options)=>{try{const r=await fetch(url,options);show(id,'reached '+(await r.text()).slice(0,40))}catch{show(id,'refused')}}
const agents=async()=>{const r=await fetch('/api/agents?limit=2');show('agents',(await r.json()).names.join(' and '))}
document.querySelector('a').addEventListener('click',e=>{e.preventDefault();history.pushState({},'','/agents');agents()})
const me=await (await fetch('/api/me')).json()
show('identity',me.name)
if(location.search==='?page=2'){
 const x=new XMLHttpRequest();x.open('GET','/api/xhr');x.onload=()=>show('xhr',JSON.parse(x.responseText).name);x.send()
 await attempt('post','/api/write',{method:'POST',body:'{}'})
 await attempt('foreign',FOREIGN+'/api/me')
 await attempt('unapproved','/internal/me')
 await attempt('lookalike','/apiary/me')
 await attempt('encoded','/api/%2e%2e%2finternal')
 await attempt('html','/api/html')
 await attempt('redirect','/api/redirect')
 await attempt('large','/api/large')
 new EventSource('/api/stream').onopen=()=>show('stream','reached')
 show('attempts','done')
}`
let incidental = false
let writable = false
let denyStatus = 0
let foreign
const seen = []
const json = { 'content-type': 'application/json; charset=utf-8' }
const handler = (req, res) => {
  seen.push(req.method + ' ' + req.headers.host.split(':')[1] + ' ' + req.url)
  const send = (type, body, headers) =>
    res.writeHead(200, { 'content-type': type, ...headers }).end(body)
  const path = req.url.split('?')[0]
  if (path === '/' || path === '/agents')
    return send(
      'text/html',
      '<html lang="en"><title>Board</title>' +
        (incidental ? '<img src="/outside.png" alt="">' : '') +
        '<main><h1>Board</h1>' +
        (writable
          ? "<button onclick=\"fetch('/api/write',{method:'POST',body:'{}'})\">Save</button><p data-private>PRIVATE_SENTINEL</p>"
          : '') +
        '<a href="/agents">Agents</a></main><script type="module" src="/static/app.js"></script></html>',
    )
  if (path === '/static/app.js')
    return send(
      'text/javascript',
      app.replace('FOREIGN', JSON.stringify(foreign)),
    )
  if (denyStatus && path === '/api/agents')
    return res.writeHead(denyStatus, { location: '/sign-in' }).end()
  if (path === '/api/me')
    return setTimeout(
      () =>
        res.writeHead(200, { ...json, 'set-cookie': 'planted=1; Path=/' }).end(
          JSON.stringify({
            name: req.headers.cookie?.includes('session=synthetic')
              ? 'Test Member'
              : 'nobody',
          }),
        ),
      400,
    )
  if (path === '/api/agents')
    return send(json['content-type'], '{"names":["Ada","Grace"]}')
  if (path === '/api/xhr') return send(json['content-type'], '{"name":"read"}')
  if (path === '/api/html') return send('text/html', 'HTML_SENTINEL')
  if (path === '/api/redirect')
    return res.writeHead(302, { location: '/api/me' }).end()
  if (path === '/api/large')
    return send(
      json['content-type'],
      JSON.stringify('x'.repeat(5 * 1024 * 1024)),
    )
  // Anything else would have been let through: allow it, so that a leak shows.
  send(json['content-type'], '"LEAK"', { 'access-control-allow-origin': '*' })
}
const servers = [createServer(handler), createServer(handler)]
const ports = await Promise.all(
  servers.map(
    (s) =>
      new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s.address().port))),
  ),
)
foreign = 'http://127.0.0.1:' + ports[1]
const origin = 'http://127.0.0.1:' + ports[0]

const dir = mkdtempSync(join(tmpdir(), 'parlour-adapter-'))
const env = {
  ...process.env,
  PROOF_DB: join(dir, 'test.sqlite'),
  PROOF_VISITOR_ADAPTER: join(dir, 'adapter.mjs'),
}
delete env.PROOF_STAFF_ADAPTER
const run = promisify(execFile)
// Not synchronous: this process also serves the app.
const cli = async (...args) =>
  JSON.parse(
    (
      await run('target/release/proofparlour', ['explore', ...args], {
        env,
        timeout: 40000,
      })
    ).stdout,
  )
writeFileSync(
  env.PROOF_VISITOR_ADAPTER,
  `const origins=${JSON.stringify([origin, origin.replace('127.0.0.1', 'localhost'), 'https://staging.example.org'])}
export const approve=s=>origins.includes(s.site.origin)&&s.persona==='member'&&s.apiPrefixes.every(p=>p==='/api/')
export const approveWrites=s=>s.writePaths.every(x=>x.path==='/api/write'&&x.method==='POST')
export const establish=(ctx)=>ctx.addCookies([{name:'session',value:'synthetic',url:origins[0]}])
export const verify=async page=>{try{await page.getByText('identity: Test Member').waitFor({timeout:4000});return !(await page.context().cookies()).some(c=>c.name==='planted')}catch{return false}}`,
)
const manifest = join(dir, 'scope.json')
const base = {
  site: { origin, build: 'dev-1' },
  persona: 'member',
  goal: 'Read the board',
  paths: ['/', '/agents', '/?page=2'],
  staticPrefixes: ['/static/'],
  apiPrefixes: ['/api/'],
  interactive: true,
}
const plan = (extra) => {
  writeFileSync(manifest, JSON.stringify({ ...base, ...extra }))
  return cli('preview', manifest)
}
const site = (o) => ({ site: { origin: o, build: 'dev-1' } })
let id
const start = async (extra) => {
  const { approval } = await plan(extra)
  id = (await cli('start', manifest, approval)).id
}
try {
  // The adapter names the address. Only one loopback port over plain HTTP exists.
  assert.equal((await plan({})).scope.site.origin, origin)
  await plan(site(origin.replace('127.0.0.1', 'localhost')))
  // The adapter approves this host, but API reads stay on this machine.
  await plan({ ...site('https://staging.example.org'), apiPrefixes: [] })
  await assert.rejects(
    plan(site('https://staging.example.org')),
    /API prefixes require a local address/,
  )
  for (const refused of [
    site(foreign),
    site('http://127.0.0.1'),
    site('http://127.0.0.1:80'),
    site('http://127.0.0.1:99999'),
    site('https://127.0.0.1:' + ports[0]),
    site('http://127.0.0.2:' + ports[0]),
    site('http://[::1]:' + ports[0]),
    site('http://0.0.0.0:' + ports[0]),
    site('http://192.168.1.4:' + ports[0]),
    site('http://localhost.example.org:' + ports[0]),
    site('http://staging.example.org'),
    site('http://user@127.0.0.1:' + ports[0]),
    site(origin + '/'),
    { destination: 'team-reports' },
    { apiPrefixes: ['/'] },
    { apiPrefixes: ['/api'] },
    { apiPrefixes: ['/internal/'] },
    { persona: 'visitor' },
    { persona: 'visitor', staticPrefixes: [], apiPrefixes: [] },
    {
      persona: 'visitor',
      staticPrefixes: [],
      ...site('https://a.example.org'),
    },
  ])
    await assert.rejects(plan(refused), JSON.stringify(refused))

  const policy = {
    environment: 'disposable',
    synthetic: true,
    independent: true,
    workflows: ['Visit agents'],
    journeys: [
      {
        name: 'Visit agents',
        from: '/',
        to: '/agents',
        viewport: 'desktop',
        result: 'agents: Ada and Grace',
      },
    ],
    paths: ['/', '/agents'],
  }
  await assert.rejects(plan({ ...policy, environment: 'production' }))
  await assert.rejects(
    plan({
      ...policy,
      ...site('https://staging.example.org'),
      apiPrefixes: [],
    }),
  )
  await assert.rejects(
    plan({ ...policy, writePaths: [{ method: 'POST', path: '/api/no' }] }),
  )
  await assert.rejects(plan({ ...policy, journeys: [] }), /observable result/)
  await assert.rejects(
    plan({ ...policy, journeys: [{ ...policy.journeys[0], to: '/other' }] }),
    /approved paths/,
  )
  await start({ ...policy, screens: ['phone', 'tablet'] })
  assert.equal((await cli(id, 'brief')).coverage.unreviewed, 24)
  await cli(id, 'close')
  await start({
    ...policy,
    measure: true,
    journeys: [
      ...policy.journeys,
      {
        ...policy.journeys[0],
        name: 'Missing result',
        result: 'Impossible fixture label',
      },
    ],
  })
  const launch = await cli(id, 'open', '/')
  assert.equal(typeof launch.metrics.resources, 'number')
  assert.equal(launch.metrics.overflowPx, 0)
  const move = await cli(
    id,
    'follow',
    String(launch.items.find((i) => i.label === 'Agents').id),
  )
  assert.deepEqual(
    move.journeys.map((j) => j.met),
    [true, false],
  )
  await cli(
    id,
    'review',
    String(move.seq),
    'journey · Visit agents',
    'clear',
    'Expected names appeared',
  )
  await assert.rejects(
    cli(
      id,
      'review',
      String(move.seq),
      'journey · Missing result',
      'clear',
      'Attempt to pass missing result',
    ),
    /expected result/,
  )
  assert.equal((await cli(id, 'brief')).coverage.clear, 1)
  await cli(id, 'close')
  writable = true
  await start({
    ...policy,
    writePaths: [{ method: 'POST', path: '/api/write' }],
  })
  const initial = await cli(id, 'open', '/')
  await cli(
    id,
    'click',
    String(initial.items.find((x) => x.label === 'Save').id),
  )
  assert.ok(
    seen.some((x) => x.endsWith(' /api/write') && x.startsWith('POST ')),
  )
  await cli(
    id,
    'review',
    String(initial.seq),
    'keyboard',
    'partial',
    'Just one tab',
  )
  await cli(
    id,
    'review',
    String(initial.seq),
    'visual',
    'blocked',
    'Need independent image',
  )
  assert.equal((await cli(id, 'brief')).coverage.partial, 1)
  const browser = await chromium.launch({ channel: 'chromium' })
  try {
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    })
    await ctx.addCookies([{ name: 'session', value: 'synthetic', url: origin }])
    const page = await ctx.newPage()
    await page.goto(origin)
    await page.locator('#identity').waitFor()
    const capture = (stage, extra = {}) =>
      captureReview(page, {
        database: env.PROOF_DB,
        adapterPath: env.PROOF_VISITOR_ADAPTER,
        id,
        seq: initial.seq,
        stage,
        observeBuild: () => base.site.build,
        ...extra,
      })
    await assert.rejects(capture('visual'), /Verify role/)
    await ctx.clearCookies({ name: 'planted' })
    await assert.rejects(
      capture('visual', { observeBuild: () => 'different' }),
      /Build changed/,
    )
    await page.setViewportSize({ width: 390, height: 844 })
    await assert.rejects(capture('visual'), /Viewport mismatch/)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page
      .locator('button')
      .evaluate((el) => el.setAttribute('aria-expanded', 'true'))
    await assert.rejects(capture('visual'), /Page state mismatch/)
    await page
      .locator('button')
      .evaluate((el) => el.removeAttribute('aria-expanded'))
    await assert.rejects(
      capture('keyboard', { exercise: ({ press }) => press('Tab') }),
      /Exercise/,
    )
    const credit = (e, outcome = 'clear') =>
      cli(id, 'credit', e.token, outcome, 'Checked fixture evidence')
    const visual = await capture('visual')
    assert.ok(visual.png.length)
    await credit(visual)
    await assert.rejects(credit(visual), /Already credited/)
    const editorial = await capture('editorial')
    assert.doesNotMatch(editorial.text, /PRIVATE_SENTINEL/)
    await credit(editorial, 'candidate')
    await credit(
      await capture('keyboard', {
        exercise: async ({ press }) => {
          await press('Tab')
          await press('Shift+Tab')
        },
      }),
    )
    await assert.rejects(
      capture('journey', {
        workflow: 'Visit agents',
        exercise: ({ press }) => press('Tab'),
      }),
      /Expected journey result missing/,
    )
    await credit(
      await capture('journey', {
        workflow: 'Visit agents',
        exercise: async ({ click }) => {
          await click(page.locator('a'))
          await page.locator('#agents').waitFor()
        },
      }),
    )
    const { coverage } = await cli(id, 'brief')
    assert.equal(coverage.independent, 3)
    assert.equal(coverage.candidate, 1)
    assert.equal(coverage.partial + coverage.blocked, 0)
    assert.equal(coverage.unreviewed, 4)
  } finally {
    await browser.close()
    await cli(id, 'close')
    writable = false
  }
  await assert.rejects(cli(id, 'finish', 'complete', 'Outstanding work'))
  // A blocked incidental fetch remains visible but cannot invalidate a fully
  // repeated independent review of the only scoped check.
  incidental = true
  await start({ ...policy, journeys: [], paths: ['/'], reviews: ['visual'] })
  const first = await cli(id, 'open', '/')
  assert.ok(first.blocked > 0)
  const repeat = await chromium.launch({ channel: 'chromium' })
  try {
    const page = await repeat.newPage({
      viewport: { width: 1280, height: 800 },
    })
    await page
      .context()
      .addCookies([{ name: 'session', value: 'synthetic', url: origin }])
    await page.goto(origin)
    await page.locator('#identity').waitFor()
    await page.context().clearCookies({ name: 'planted' })
    const e = await captureReview(page, {
      database: env.PROOF_DB,
      adapterPath: env.PROOF_VISITOR_ADAPTER,
      id,
      seq: first.seq,
      stage: 'visual',
      observeBuild: () => base.site.build,
    })
    await cli(
      id,
      'credit',
      e.token,
      'clear',
      'Visual check repeated with independent browser',
    )
  } finally {
    await repeat.close()
    await cli(id, 'close')
  }
  assert.equal(
    (
      await cli(
        id,
        'finish',
        'complete',
        'Repeated the full review independently',
      )
    ).kind,
    'complete',
  )
  incidental = false
  await start({})
  const hidden = await cli(id, 'open', '/')
  assert.ok(hidden.identityVerified && hidden.contentWithheld)
  assert.doesNotMatch(JSON.stringify(hidden), /Test Member|Agents|Ada|Grace/)
  for (const args of [['read'], ['shot'], ['shot', '1']])
    await assert.rejects(cli(id, ...args))
  assert.doesNotMatch(
    JSON.stringify(await cli(id, 'inspect')),
    /Test Member|Agents|Ada|Grace/,
  )
  await cli(id, 'close')
  await start({ environment: 'disposable', synthetic: true })
  seen.length = 0
  const home = await cli(id, 'open', '/')
  assert.equal(home.identityVerified, true)
  assert.equal(home.blocked, 0)
  assert.match((await cli(id, 'read')).text, /identity: Test Member/)
  assert.deepEqual(seen.map((s) => s.split(' ')[2]).sort(), [
    '/',
    '/api/me',
    '/static/app.js',
  ])
  // Each read is counted.
  assert.equal((await cli(id, 'inspect')).requestsLeft, 27)
  const link = home.items.find((i) => i.label === 'Agents').id
  const agents = await cli(id, 'follow', String(link))
  assert.equal(agents.route, '/agents')
  assert.equal(agents.requestsLeft, 26)
  assert.match((await cli(id, 'read')).text, /agents: Ada and Grace/)

  seen.length = 0
  const tried = await cli(id, 'open', '/?page=2')
  const { text } = await cli(id, 'read')
  assert.match(text, /attempts: done/)
  assert.match(text, /xhr: read/)
  for (const name of [
    'post',
    'foreign',
    'unapproved',
    'lookalike',
    'encoded',
    'html',
    'redirect',
    'large',
  ])
    assert.match(text, new RegExp(name + ': refused'))
  assert.doesNotMatch(text, /reached|LEAK|SENTINEL/)
  assert.ok(tried.blocked >= 8)
  // Refused requests never left the browser. A wrong answer is dropped on return.
  assert.deepEqual([...new Set(seen)].sort(), [
    'GET ' + ports[0] + ' /?page=2',
    'GET ' + ports[0] + ' /api/html',
    'GET ' + ports[0] + ' /api/large',
    'GET ' + ports[0] + ' /api/me',
    'GET ' + ports[0] + ' /api/redirect',
    'GET ' + ports[0] + ' /api/xhr',
    'GET ' + ports[0] + ' /static/app.js',
  ])
  await cli(id, 'close')

  const report = (input) =>
    JSON.parse(
      execFileSync('target/release/proofparlour', ['explore', 'reporting'], {
        env,
        input: JSON.stringify(input),
        stdio: 'pipe',
      }),
    )
  // A stale rendered name must never override an API refusal.
  for (const code of [401, 403, 302]) {
    const { assignment } = report({
      action: 'open',
      title: 'Check access',
      personas: ['member'],
      destination: 'local',
    })
    const { approval } = await plan({})
    id = (await cli('start', manifest, approval, assignment)).id
    const first = await cli(id, 'open', '/')
    denyStatus = code
    assert.ok(first.identityVerified)
    await assert.rejects(cli(id, 'follow', String(link)), /Access blocked/)
    denyStatus = 0
    await assert.rejects(cli(id, 'inspect'), /Access blocked/)
    await cli(id, 'close')
    assert.match((await cli(id, 'status')).accessBlock, /Access blocked/)
    const audit = report({ action: 'reconcile', assignment })
    assert.equal(audit.browserCoverage.managed[0].engine, 'chromium')
    assert.equal(audit.browserCoverage.managed[0].verifiedSessions, 1)
    assert.ok(audit.gaps.some((g) => g.id === id && g.accessBlock))
    assert.throws(() =>
      report({
        action: 'progress',
        assignment,
        note: 'No problems',
        phase: 'finished',
        acknowledge: audit.acknowledge,
      }),
    )
    await assert.rejects(
      cli(
        id,
        'review',
        String(first.seq),
        'keyboard',
        'clear',
        'Verified by mistake',
      ),
      /Access blocked/,
    )
    await assert.rejects(
      cli(id, 'finish', 'complete', 'All done'),
      /Access blocked/,
    )
  }
  // Without approved prefixes the page keeps its empty shell and is not accepted.
  await start({ apiPrefixes: [] })
  seen.length = 0
  await assert.rejects(cli(id, 'open', '/'))
  assert.ok(!seen.some((s) => s.includes('/api/')))
  await cli(id, 'close')

  // The request budget covers API reads.
  await start({ requests: 2 })
  seen.length = 0
  await assert.rejects(cli(id, 'open', '/'))
  assert.equal(seen.length, 2)
  await cli(id, 'close')
  id = undefined
  console.log('Signed-in local app and API read checks passed.')
} finally {
  if (id) await cli(id, 'close').catch(() => {})
  for (const s of servers) {
    s.closeAllConnections()
    s.close()
  }
  rmSync(dir, { recursive: true, force: true })
}
