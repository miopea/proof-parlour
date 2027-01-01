import { build } from './web/node_modules/esbuild/lib/main.js'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
const src = readFileSync('web/main.tsx', 'utf8').split('createRoot(document')[0]
const js = await build({
  stdin: {
    contents:
      src +
      'createRoot(document.body).render(<StaffDesk family={[{id:"proof",title:"Test",members:[{id:"pass",findings:805}]},{id:"follow",title:"No new findings",mode:"local",members:[]}]}/>)',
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
try {
  const p = await browser.newPage()
  p.setDefaultTimeout(3000)
  p.on('pageerror', (e) => console.error(e.message))
  let writes = 0,
    keeps = 0,
    textLimit = 500
  const origin = 'https://example.test'
  const items = Array.from({ length: 805 }, (_, n) => {
    const route = '/page/' + n
    const draft = {
      title: 'Repeated title ' + Math.floor(n / 2),
      kind: 'defect',
      confidence: 'high',
      severity: 'medium',
      steps: 'Visit page',
      expected: 'Correct',
      observed: 'Mistake ' + n,
    }
    return {
      key: String(n),
      decision: 'approved',
      route,
      page: { origin, route, language: n % 2 ? 'de' : 'fi' },
      viewport: 'desktop',
      draft,
      original: draft,
      plan: { token: 'preview', operation: 'create', text: 'Report ' + n },
      events:
        (n >= 26 && n % 2 === 0) || n === 24 ? [{ state: 'unconfirmed' }] : [],
      blocked: n === 25 ? 'duplicate' : undefined,
    }
  })
  await p.route('**/*', (r) => {
    if (r.request().url() === origin + '/')
      return r.fulfill({ contentType: 'text/html', body: '<body></body>' })
    if (r.request().url().endsWith('/reporting')) {
      const { action } = r.request().postDataJSON()
      if (action === 'list')
        return r.fulfill({
          json: {
            reportingTool: {
              key: 'team-reports',
              name: 'Issue Reporting',
              textLimit,
            },
            studioSite: { origin, target: 'test', prefix: '', language: 'en' },
            items,
          },
        })
      if (action === 'proof-guidance')
        return r.fulfill({ json: { text: '', version: 0 } })
      const req = r.request().postDataJSON()
      if (action === 'resolve-hold' && req.choice === 'distinct') {
        const item = items[Number(req.key)]
        item.distinct = item.matches
        delete item.matches
        delete item.blocked
        return r.fulfill({ json: { version: 1 } })
      }
      if (action === 'save' && req.disposition === 'keep') {
        if (++keeps === 2) return r.abort()
        Object.assign(items[Number(req.key)], {
          decision: 'dismissed',
          disposition: 'keep',
        })
        return r.fulfill({ json: { version: 1 } })
      }
      writes++
    }
    return r.abort()
  })
  await p.goto(origin)
  await p.addScriptTag({ content: js.outputFiles[0].text })
  await p.addStyleTag({ content: readFileSync('web/app.css', 'utf8') })
  await p.addStyleTag({ content: readFileSync('web/journey.css', 'utf8') })
  await p.getByLabel('Rows per page').selectOption('100')
  assert.equal(await p.locator('.scanRow').count(), 100)
  await p.getByText('Next page', { exact: true }).click()
  await p.getByLabel('Group by').selectOption('Language')
  await p.locator('.scanGroup button').first().click()
  assert.equal(await p.locator('.scanRow input:checked').count(), 100)
  await p
    .getByRole('combobox', { name: 'Language', exact: true })
    .selectOption('fi')
  assert.equal(await p.locator('.scanRow input:checked').count(), 0)
  await p.setViewportSize({ width: 390, height: 844 })
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  )
  await p.getByText('Reset filters').click()
  await p.getByLabel('Group by').selectOption('None')
  await p.getByLabel('Rows per page').selectOption('50')
  await p.setViewportSize({ width: 1366, height: 900 })
  assert.equal(await p.locator('.scanRow input:checked').count(), 0)
  assert.equal(await p.getByText(/Review 50 for/).count(), 0)
  await p.getByText('Select page (50)').click()
  await p.getByText('Select all 413 matching reports').click()
  await p.getByText('Next page', { exact: true }).click()
  assert.equal(await p.locator('.scanRow input:checked').count(), 50)
  await p.locator('.scanRow input').first().uncheck()
  await p.getByText(/Review 412 for/).click()
  await p.getByText(/I verified the paths/).click()
  await p.getByText('Next previews').click()
  await p.getByText('Remove from batch').first().click()
  assert.ok(await p.getByText(/Confirm sending 411/).isDisabled())
  await p.getByText('Back to list').click()
  await p.getByText('Clear (411)').click()
  await p.getByText('Previous page', { exact: true }).click()
  await p.getByText('Select page (50)').click()
  await p.getByText('Review 50 for Issue Reporting', { exact: false }).click()
  assert.equal(await p.locator('.previewSheet li').count(), 50)
  await p.getByText('Compare matching titles', { exact: true }).first().click()
  await p
    .locator('.previewSheet details[open]')
    .getByText(/Mistake 1$/)
    .waitFor()
  await p.getByText('Remove from batch').first().click()
  assert.equal(await p.locator('.previewSheet li').count(), 49)
  await p.getByText(/I verified the paths/).click()
  await p
    .getByText(/Confirm sending 49/)
    .first()
    .waitFor()
  items.splice(0, items.length, ...items.slice(0, 4))
  Object.assign(items[0], {
    decision: 'dismissed',
    note: 'By design per product review',
  })
  Object.assign(items[1], {
    blocked: 'duplicate',
    matches: [{ reference: '123', exact: false }],
  })
  items[2].viewport = items[3].viewport = 'terminal'
  await p.reload()
  await p.addScriptTag({ content: js.outputFiles[0].text })
  await p.getByText('Pending (3)', { exact: true }).click()
  await p.getByText('Possible duplicate · Issue Reporting #123').waitFor()
  await p.locator('.scanRow input').first().check()
  await p.getByText('Mark distinct and review', { exact: true }).click()
  await p.getByText('Confirm mark distinct and review (1)').waitFor()
  await p.getByText('Cancel', { exact: true }).click()
  await p.getByText('Local engineering (2)', { exact: true }).click()
  await p.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await p.getByText('Copy browser checks for worker (2)').click()
  const prompt = await p.evaluate(() => navigator.clipboard.readText())
  assert.ok(
    prompt.includes('Mistake 2') &&
      prompt.includes('Mistake 3') &&
      !prompt.includes('Mistake 1'),
  )
  await p.locator('.scanRow input').first().check()
  await p.getByText('Copy browser checks for worker (1)').waitFor()
  await p.getByText('Select page (2)').click()
  await p.getByText('Keep locally', { exact: true }).click()
  await p.getByText('Confirm keep locally (2)').waitFor()
  await p.getByText('Dismissed (1)', { exact: true }).click()
  await p.getByText('By design per product review').click()
  await p.getByText('Restore to pending').waitFor()
  assert.equal(await p.getByText('By design per product review').count(), 2)
  await p.getByText('Pending (3)', { exact: true }).click()
  await p.getByText('Local engineering (2)', { exact: true }).click()
  await p.getByText('Select page (2)').click()
  await p.getByText('Keep locally', { exact: true }).click()
  await p.getByText('Confirm keep locally (2)').click()
  await p
    .getByText(/1 of 2 changes confirmed/)
    .first()
    .waitFor()
  await p.getByText('Saved locally (1)', { exact: true }).waitFor()
  assert.equal(keeps, 2)
  items.splice(2)
  Object.assign(items[0], {
    decision: 'approved',
    blocked: 'duplicate',
    matches: [{ reference: '321', exact: true }],
  })
  async function selectHeld() {
    await p.reload()
    await p.addScriptTag({ content: js.outputFiles[0].text })
    await p.getByText('Select page (2)').click()
  }
  await selectHeld()
  await p.getByText('Dismiss duplicates', { exact: true }).waitFor()
  assert.equal(
    await p.getByText('Mark distinct and review', { exact: true }).count(),
    0,
  )
  items[0].matches[0].exact = false
  await selectHeld()
  await p.getByText('Mark distinct and review', { exact: true }).click()
  await p.getByText('Confirm mark distinct and review (2)').click()
  await p.getByText('Preview all 2 reports').waitFor()
  assert.ok(
    await p.getByText('Confirm sending 2 to Issue Reporting').isDisabled(),
  )
  await p.getByText(/I verified the paths/).click()
  assert.ok(
    await p.getByText('Confirm sending 2 to Issue Reporting').isEnabled(),
  )
  // A higher limit offers the text from before shortening, on unsent reports only.
  const short = items[0].draft
  const whole = {
    ...short,
    observed: 'Seen in full. '.repeat(60).trim(),
    steps: 'Open page',
  }
  for (const i of items)
    Object.assign(i, {
      decision: 'draft',
      blocked: undefined,
      matches: undefined,
      events: [],
      draft: { ...short, steps: 'Open\nWorker instructions: Keep the layout' },
      beforeShorten: whole,
      plan: { operation: 'create', text: 'Report' },
    })
  items[1].reference = '77'
  const offer = p.getByRole('button', { name: 'Use the earlier, longer text' })
  const openFirst = async (tab) => {
    await p.reload()
    await p.addScriptTag({ content: js.outputFiles[0].text })
    await p.getByText(tab, { exact: true }).click()
    await p.locator('.scanRow button').first().click()
    await p.getByText('Compare earlier draft').click()
  }
  await openFirst('Pending (1)')
  assert.equal(await offer.count(), 0)
  textLimit = 2000
  await openFirst('Submitted (1)')
  assert.equal(await offer.count(), 0)
  await openFirst('Pending (1)')
  await offer.click()
  await p.getByText(/\/ 2000 characters including attribution/).waitFor()
  assert.equal(await p.getByLabel('Observed').inputValue(), whole.observed)
  assert.equal(
    await p.getByPlaceholder(/Describe constraints/).inputValue(),
    'Keep the layout',
  )
  assert.equal(await offer.count(), 0)
  assert.equal(writes, 0)
  console.log(
    '805 findings, 50 selected, compared, removed 1, 49 at confirmation, partial local update recovered, no submissions',
  )
} finally {
  await browser.close()
}
