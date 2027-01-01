import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { reporting } from './workers/reporting.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { chromium } from 'playwright'
const db = new DatabaseSync(':memory:')
const cmd = (x, source = 'cli') => reporting(db, x, source)
const load = () => cmd({ action: 'catalog' })
const save = (action, x) => cmd({ action, version: load().version, ...x })
const name = 'Example'
const { id: workspace } = save('workspace-save', { name })
const profile = {
  name: 'Web',
  workspace,
  aliases: ['main'],
  domains: ['site.test'],
  repositories: ['org/web'],
  environments: ['stage'],
  destination: 'local',
  auth: 'test',
  instructions: 'Always test keyboard',
}
const { id, primary } = save('project-save', profile)
const path = save('project-save', {
  ...profile,
  name: 'App',
  aliases: [],
  repositories: [],
  domains: ['site.test/app'],
})
const resolve = (...hints) =>
  cmd({ action: 'resolve-project', blind: true, hints }).matches
assert.equal(resolve('https://site.test/app/home')[0].id, path.id)
assert.equal(resolve('site.test/apple')[0].id, id)
assert.equal(resolve('https://site.test.invalid').length, 0)
assert.equal(resolve('MAIN', 'site.test/app').length, 2)
assert.equal(resolve('ORG/WEB.git')[0].id, id)
assert.throws(() => save('workspace-save', { name: 'Other', version: 0 }))
assert.throws(() => save('project-link', { id, name, source: path.primary }))
assert.throws(() =>
  cmd(
    {
      action: 'project-link',
      version: load().version,
      id,
      name,
      source: 'test',
    },
    'studio',
  ),
)
save('project-link', { id, name, source: 'fresh-1' })
assert.ok(!JSON.stringify(resolve('main')).includes('fresh-1'))
save('project-save', { ...profile, id, name: 'Renamed', workspace: null })
assert.equal(resolve('Renamed')[0].primary, primary)
assert.equal(resolve('Web').length, 0)
const proof = randomUUID()
save('proof-archive', { id, proof, archived: true })
assert.deepEqual(load().projects[0].proofs, [proof])
save('project-archive', { id, archived: true })
assert.equal(resolve('Renamed').length, 0)
save('project-archive', { id, archived: false })
assert.equal(resolve('Renamed')[0].id, id)
assert.throws(() =>
  save('project-save', { ...profile, name: 'Other', source: '../escape' }),
)
db.close()
const dir = mkdtempSync(join(tmpdir(), 'pp-catalog-'))
let child, browser
try {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  child = spawn(
    'target/release/proofparlour',
    ['studio', '--port', String(port)],
    {
      env: { ...process.env, PROOF_DB: join(dir, 'test.sqlite') },
      stdio: 'inherit',
    },
  )
  browser = await chromium.launch({ channel: 'chromium' })
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  await page.goto('http://127.0.0.1:' + port + '/#settings')
  const panel = page.locator('.directory')
  const click = (name) =>
    panel.getByRole('button', { name, exact: true }).click()
  // Use the keyboard, then check where focus lands once the action has finished.
  const press = async (name, landing) => {
    const control = panel.getByRole('button', { name, exact: true })
    await control.click({ trial: true })
    await control.press('Enter')
    await page.waitForFunction(
      (el) => el === document.activeElement,
      await landing.elementHandle(),
    )
  }
  const button = (name) => panel.getByRole('button', { name, exact: true })
  await press('New workspace', panel.locator('[name=name]'))
  await press('Cancel', button('New workspace'))
  await press('New workspace', panel.locator('[name=name]'))
  await panel.getByLabel('Workspace name').fill('Team')
  await press('Save changes', button('New workspace'))
  await press('New project', panel.locator('[name=name]'))
  await panel.getByLabel('Project name').fill('Sample site')
  await panel.getByText('Project standards and handoff').click()
  await panel.getByLabel('House style and terminology').fill('Sentence case')
  await panel
    .getByRole('combobox', { name: 'Workspace', exact: true })
    .selectOption({ label: 'Team' })
  await panel
    .getByRole('combobox', { name: 'Proof storage' })
    .selectOption({ label: 'development' })
  await click('Save changes')
  await click('Manage Sample site')
  await click('Standards')
  assert.equal(
    await panel.getByLabel('House style and terminology').inputValue(),
    'Sentence case',
  )
  await click('General')
  // Entries survive another view, and an invalid one is named and focused.
  await panel.getByLabel('Project name').fill('Product')
  await panel.getByLabel('Domains').fill('example.org, not a domain')
  await page.goto('http://127.0.0.1:' + port + '/#help')
  await page.goto('http://127.0.0.1:' + port + '/#settings')
  await page.reload()
  assert.equal(await panel.getByLabel('Project name').inputValue(), 'Product')
  await press('Save changes', panel.locator('[name=domains]'))
  await panel.getByText('“not a domain” is not valid').waitFor()
  assert.equal(await panel.getByLabel('Project name').inputValue(), 'Product')
  await panel.getByLabel('Domains').fill('example.org')
  await panel
    .getByRole('combobox', { name: 'Workspace', exact: true })
    .selectOption('')
  await click('Save changes')
  await button('Manage Product').waitFor()
  await page.reload()
  await press('Manage Product', panel.locator('[name=name]'))
  await click('Connections')
  await panel
    .getByLabel('Preferred reporting destination')
    .selectOption('swarm')
  await click('Save changes')
  await panel
    .getByRole('button', { name: 'Copy authorization request' })
    .waitFor()
  await click('Recheck access')
  await panel.getByText('Local settings checked. Nothing sent.').waitFor()
  await click('‹ Projects')
  await press('Manage Product', panel.locator('[name=name]'))
  await click('Connections')
  await panel
    .getByLabel('Preferred reporting destination')
    .selectOption('local')
  await click('Save changes')
  await panel.getByText(/Saved locally. Access/).waitFor()
  await click('‹ Projects')
  await press('Manage Product', panel.locator('[name=name]'))
  await click('History')
  await click('Archive project')
  await click('Archived projects')
  await click('Restore options')
  await click('Restore project')
  await panel.getByRole('button', { name: 'Manage Product' }).waitFor()
  // A project without storage says so instead of naming a command that cannot work here.
  await click('New project')
  await panel.getByLabel('Project name').fill('Unconnected')
  await click('Save changes')
  await panel.getByText('Storage not connected').waitFor()
  await panel
    .getByText('needs the installed version of Proof Parlour')
    .waitFor()
  // With nothing filed, Follow-up explains itself and offers no Issue Reporting controls.
  const follow = page.locator('.verification')
  const refresh = page.getByRole('button', { name: 'Refresh Issue Reporting' })
  await page.goto('http://127.0.0.1:' + port + '/#verification')
  await follow.getByText('Nothing to follow up yet').waitFor()
  await follow.getByText(/not connected to a service/).waitFor()
  assert.equal(await refresh.count(), 0)
  assert.doesNotMatch(await follow.innerText(), /Issue Reporting/)
  await page.route('**/reporting', async (route) => {
    // Only the catalog is changed. Other requests still use this project's storage.
    const { storage, ...body } = route.request().postDataJSON()
    if (body.action !== 'catalog')
      return route.continue({ postData: JSON.stringify(body) })
    const response = await route.fetch({
      headers: {
        ...(await route.request().allHeaders()),
        'sec-fetch-site': 'same-origin',
      },
    })
    const { project } = await (
      await page.request.get('http://127.0.0.1:' + port + '/runs')
    ).json()
    await route.fulfill({
      response,
      json: { ...(await response.json()), connections: [project] },
    })
  })
  await page.reload()
  await follow.getByText(/connected to Issue Reporting\. Reports you send/).waitFor()
  assert.equal(await refresh.count(), 0)
  await page.unroute('**/reporting')
  await page.goto('http://127.0.0.1:' + port + '/#settings')
  await page.reload()
  // A fractional page count is refused instead of being rounded.
  await click('Run defaults')
  const pages = page.getByLabel('Pages per journey')
  await pages.fill('2.5')
  await page.getByRole('button', { name: 'Save settings' }).click()
  assert.equal(await pages.inputValue(), '2.5')
  assert.equal(await pages.evaluate((el) => el.validity.stepMismatch), true)
  await pages.fill('2')
  await page.getByRole('button', { name: 'Save settings' }).click()
  await page.getByText('Settings saved.').waitFor()
  const campaignDB = new DatabaseSync(join(dir, 'test.sqlite'))
  const assignment = randomUUID()
  campaignDB
    .prepare(
      "INSERT INTO proof_assignments VALUES(?, 'Reading test', 'local', 'active','Checking',unixepoch())",
    )
    .run(assignment)
  const spec = {
    site: { origin: 'https://example.org', build: 'trial' },
    pages: [{ path: '/magazine/a' }, { path: '/magazine/b' }],
    budget: 1,
  }
  const { approval } = reporting(
    campaignDB,
    { action: 'publication-plan', ...spec },
    'cli',
  )
  reporting(
    campaignDB,
    { action: 'publication-start', assignment, approval, ...spec },
    'cli',
  )
  reporting(
    campaignDB,
    {
      action: 'publication-claim',
      assignment,
      build: 'trial',
      worker: 'Reader',
    },
    'cli',
  )
  campaignDB.close()
  // A refusal carries its reason to the page.
  const refusal = await page.evaluate(async () => {
    const response = await fetch('/reporting', {
      method: 'POST',
      headers: {
        'X-Proof-Action': 'reporting',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ action: 'workspace-save', version: 0, name: 'X' }),
    })
    return [response.status, await response.json()]
  })
  assert.deepEqual(refusal, [
    409,
    { reason: 'Check the project, name and catalog revision' },
  ])
  await page.goto('http://127.0.0.1:' + port + '/#runs')
  await page.reload()
  const campaign = page.locator('.publicationProgress')
  await campaign.getByText(/Reader .*1 assigned/).waitFor()
  await campaign.getByText('View page inventory').click()
  await campaign.getByText('/magazine/a', { exact: true }).waitFor()
  await page.setViewportSize({ width: 390, height: 860 })
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  )
  console.log(
    'Catalog matching, source isolation, rename, move, archive, restore and mobile Studio checks passed',
  )
} finally {
  await browser?.close()
  if (child && child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  rmSync(dir, { recursive: true, force: true })
}
