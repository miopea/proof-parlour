import { build } from './web/node_modules/esbuild/lib/main.js'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const src = readFileSync('web/main.tsx', 'utf8').split('createRoot(document')[0]
const js = await build({
  stdin: {
    contents:
      src +
      `
const family=[{id:'proof',title:'Test',updated:123,members:[{id:'pass',findings:122}]}]
function DashboardExample(){
 const [c,setC]=useState({version:1,projects:[{id:'demo',name:'Demo',sources:[{key:'sample'}],proofs:[]}],workspaces:[],connections:[]})
 const scope={build:'demo',areas:{web:['index']}}
 const groups=[{...family[0],phase:'limited',quality:{scope,reviews:[]}},{id:'later',title:'Next',updated:222,members:[],phase:'finished',quality:{scope,reviews:[],followUpOf:'proof'}}]
 const runs=[{id:'pass',started:123,findings:[]},{id:'older',goal:'Standalone',started:12,state:'closed',findings:[]},{id:'live',goal:'Active',started:400,state:'running',findings:[]}]
 const data=visible(groups,runs,c.projects[0].proofs)
 return <CurrentCatalog.Provider value={{source:'sample',projects:['sample'],c,refreshCatalog:setC,openProof:(key,id)=>window.opened=id}}><Dashboard c={c} project="sample" groups={data.assignments} runs={data.investigations}/></CurrentCatalog.Provider>
}
const mode=location.pathname
createRoot(document.getElementById('root')).render(mode==='/overview'?<DashboardExample/>:mode==='/picker'?<CurrentCatalog.Provider value={{source:'sample',projects:['sample','second'],c:{projects:[{sources:[{key:'sample'},{key:'second'}],proofs:['hidden']}]},openProof:(key,id)=>{window.opened=id;window.storage=key;location.hash='results'}}}><ProofPicker groups={family} runs={[{id:'pass',started:123},{id:'older',goal:'Earlier proof',started:12}]} chosen='' pick={id=>window.opened=id}/></CurrentCatalog.Provider>:mode==='/desk'?<StaffDesk family={family}/>:mode==='/sw'?<SwarmReview project="sample" family={family}/>:<Studio/>)`,
    resolveDir: process.cwd() + '/web',
    loader: 'tsx',
  },
  loader: { '.css': 'empty' },
  bundle: true,
  write: false,
})
const browser = await chromium.launch({
  channel: process.env.PROOF_BROWSER_CHANNEL || 'chromium',
})
const p = await browser.newPage()
p.setDefaultTimeout(3500)
const errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
const origin = 'http://localhost'
const home = {
  sandbox: true,
  skillReady: true,
  history: [],
  workspaceId: 'sandbox',
  project: 'sample',
  monitors: [],
  investigations: [],
  assignments: [],
  agentQueue: [],
  pending: null,
}
const job = {
  item: 0,
  state: 'Waiting',
  stage: 'check',
  attempts: 1,
  events: [],
}
const report = {
  agentReviews: [],
  jobs: [job],
  report: {
    config: { name: 'publication-smoke' },
    coverage: { documents: 2, apiChecks: 1 },
    findings: [
      {
        rule: 'broken-destination',
        evidence: '404',
        locations: [{ route: '/home', build: { id: 'a' }, viewport: 'phone' }],
      },
    ],
  },
}
const make = (n) => {
  const draft = {
    title: 'Example ' + n,
    kind: 'defect',
    confidence: 'high',
    severity: 'medium',
    observed: 'Error',
    expected: 'Correct',
    steps: 'Visit page',
  }
  return {
    id: 'pass',
    key: String(n),
    version: 1,
    decision: 'approved',
    draft,
    original: draft,
    page: { origin, route: '/page/' + n, language: 'en' },
    route: '/page/' + n,
    viewport: 'desktop',
    plan: { token: 't' + n, operation: 'create', text: 'Report ' + n },
    events: [],
  }
}
const items = Array.from({ length: 122 }, (_, i) => make(i))
const tickets = items.map((r, n) => ({
  ...r.draft,
  id: r.key,
  k: 'key' + n,
  assignment: 'proof',
  similar: [],
  description: 'Example',
  priority: 'medium',
}))
const sends = [],
  swarm = [],
  unexpected = []
let invalidPreview = true
let interrupted = true
let archived=[]
await p.route('**/*', (r) => {
  const url = new URL(r.request().url()),
    ok = (json) => r.fulfill({ json })
  if (r.request().resourceType() === 'document')
    return r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width"><div id="root"></div>',
    })
  if (url.pathname === '/events' || url.pathname.startsWith('/assets/'))
    return r.abort()
  const body = r.request().postDataJSON() || {}
  if(p.url()===origin+'/overview' && url.pathname==='/reporting'){
    if(body.action==='proof-archive') archived.push(body.proof)
    return ok({version:2,projects:[{id:'demo',name:'Demo',sources:[{key:'sample'}],proofs:archived}],workspaces:[],connections:[]})
  }
  if(url.pathname==='/monitor/second')return ok({project:'second',investigations:[{id:'hidden',goal:'Archived',started:600},{id:'fresh',goal:'Fresh',started:500}]})
  if (url.pathname === '/runs') {
    if (r.request().method() === 'POST')
      home.history = [
        {
          run_id: 'run1',
          campaign: 'publication-smoke',
          started: new Date().toISOString(),
          total: 1,
          waiting: 1,
          replaced: 0,
        },
      ]
    return ok(r.request().method() === 'POST' ? { id: 'run1' } : home)
  }
  if (url.pathname === '/report/run1') return ok(report)
  if (url.pathname === '/review') {
    if (body.action === 'claim') job.state = 'In review'
    if (body.action === 'claim')
      return ok({
        lease: 'sample',
        attempts: 1,
        expires: Date.now() / 1000 + 100,
      })
    if (body.action === 'finish') {
      job.state = 'Reviewed'
      job.outcome = body.outcome
    }
    return ok({})
  }
  if (url.pathname === '/swarm') {
    const req = body.request
    if (req.action === 'list')
      return ok({
        app: 'a',
        targets: [{ app: 'a', label: 'Test board' }],
        items: tickets,
      })
    if (req.action === 'preview')
      return ok({
        approval: 'sample-' + req.ids[0],
        app: 'a',
        items: req.ids.map((id) => ({
          ...tickets[id],
          request_id: invalidPreview && id === '51' ? 'changed' : tickets[id].k,
        })),
      })
    if (req.action === 'send') {
      swarm.push(req.ids.length)
      return ok({
        failed: [],
        receipts: req.ids.map((id) => {
          tickets[id].task = 't' + id
          return { id, task: 't' + id }
        }),
      })
    }
  }
  if (url.pathname === '/reporting') {
    if (body.action === 'catalog')
      return ok({ workspaces: [], projects: [], connections: ['sample'] })
    if (body.action === 'queue')
      return ok({
        items: items.slice(0, 2).map((i, n) => ({
          ...i,
          history: [],
          reference: String(n + 1),
          phase: n ? 'Awaiting deployment' : 'Ready to retest',
          remote: { status: 'Fixed', deployment: 'abc' },
        })),
      })
    if (body.action === 'sync-set') return ok({ updated: 2, skipped: 0 })
    if (body.action === 'proof-guidance') return ok({ text: '', version: 0 })
    if (body.action === 'list')
      return ok({
        items,
        studioSite: { target: 'site', origin, prefix: '', language: 'en' },
      })
    if (body.action === 'studio-create') {
      sends.push(body.key)
      if (interrupted && body.key === '51') {
        interrupted = false
        return r.abort()
      }
      items[body.key].reference = String(Number(body.key) + 1)
      return ok({ confirmed: true, reference: items[body.key].reference })
    }
  }
  unexpected.push([url.pathname, body.action])
  return r.abort()
})
const button = (name) => p.getByRole('button', { name, exact: true })
const click = async (name) => button(name).click()
const go = async (path) => {
  await p.goto(origin + path)
  await p.addStyleTag({
    content: ['app', 'settings', 'journey']
      .map((n) => readFileSync('web/' + n + '.css', 'utf8'))
      .join('\n'),
  })
  await p.addScriptTag({ content: js.outputFiles[0].text })
}
try {
  await go('/overview')
  const rows=p.locator('.proofRecord')
  await rows.first().waitFor()
  assert.deepEqual(await rows.evaluateAll(arr=>arr.map(e=>e.dataset.proofId)),['live','proof','later','older'])
  assert.ok(await rows.first().getByText('Archive').isDisabled())
  await rows.nth(1).getByText('Review',{exact:true}).click()
  assert.equal(await p.evaluate(()=>window.opened),'pass')
  await rows.last().getByText('Follow up',{exact:true}).click()
  assert.match(await p.locator('.rowPanel code').innerText(),/investigation older/)
  await rows.last().getByText('Archive').click()
  await p.getByText('Cancel',{exact:true}).click()
  assert.deepEqual(archived,[])
  await rows.last().getByText('Archive').click()
  await p.getByText('Confirm archive').click()
  await p.locator('[data-proof-id="older"]').waitFor({state:'detached'})
  assert.deepEqual(archived,['older'])
  await p.locator('.workTiles button').nth(1).click()
  assert.equal(await rows.count(),1)
  await go('/picker')
  const picker = p.locator('.proofPicker select')
  await picker.locator('option[value=fresh]').waitFor({state:'attached'})
  assert.equal(await picker.locator('option').count(), 4)
  assert.equal(await picker.locator('option').nth(1).getAttribute('value'),'fresh')
  await picker.selectOption('fresh')
  assert.equal(await p.evaluate(()=>window.storage),'second')
  await picker.selectOption('proof')
  assert.equal(await p.evaluate(() => window.opened), 'pass')
  assert.equal(new URL(p.url()).hash, '#results')
  await picker.selectOption('older')
  assert.equal(await p.evaluate(() => window.opened), 'older')
  await go('/')
  await click('Run sample')
  await click('Review findings')
  await p.locator('.findingSummary').first().click()
  await click('Review finding')
  await p.getByLabel('Review note').fill('Checked in sample')
  await click('Confirm')
  await p.getByText(/Decision saved locally/).waitFor()
  await p.locator('.moreNav summary').click()
  await p.getByRole('link', { name: 'Agent setup' }).click()
  await p.getByText('Plan a proof').waitFor()
  home.sandbox = false
  await go('/#verification')
  await click('Refresh Issue Reporting')
  await p.getByLabel('Retest #1').check()
  await click('Verify deployed fixes')
  await p
    .getByText(/Use only these original Issue Reporting receipts: 1\./)
    .first()
    .waitFor()
  assert.equal(await p.getByLabel('Retest #2').count(), 0)
  await go('/desk')
  await p.getByText('Select page (50)').click()
  await click('Select all 122 matching reports')
  await p.getByText(/Review 122 for/).click()
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await p.setViewportSize({ width: 1300, height: 900 })
  await p.getByText(/I verified the paths/).click()
  await click('Confirm sending 122 to Issue Reporting')
  await p.getByText('Delivery interrupted', { exact: true }).waitFor()
  assert.equal(sends.length, 52)
  await click('Review remaining 70 unsent reports')
  assert.ok(await button('Confirm sending 70 to Issue Reporting').isDisabled())
  await p.getByText(/I verified the paths/).click()
  await click('Confirm sending 70 to Issue Reporting')
  await p.getByText('Batch complete', { exact: true }).waitFor()
  await p.getByText(/Delivery uncertain · Example 51/).waitFor()
  items[51].reference = '52'
  await click('Check receipt')
  await p.getByText(/Receipt #52 confirmed/).waitFor()
  assert.equal(new Set(sends).size, 122)
  assert.equal(sends.length, 122)
  await go('/sw')
  await click('Send to Swarm')
  await click('Select all eligible (122)')
  await click('Preview selected (122)')
  await p.getByText(/Preview could not be verified/).waitFor()
  assert.deepEqual(swarm, [])
  invalidPreview = false
  await click('Preview selected (122)')
  await p.getByText(/I approve sending/).click()
  await click('Submit 122 to Swarm')
  await p.getByText(/Submission confirmed/).waitFor()
  assert.deepEqual(swarm, [50, 50, 22])
  assert.deepEqual(unexpected, [])
  assert.deepEqual(errors, [])
  console.log(
    'Sample, decision, setup, verification, interrupted batch recovery and split Swarm approval passed with intercepted requests',
  )
} catch (e) {
  console.error((await p.locator('body').innerText()).slice(-550), unexpected)
  throw e
} finally {
  await browser.close()
}
