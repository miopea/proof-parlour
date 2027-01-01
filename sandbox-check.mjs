import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { chromium } from 'playwright'

const child = spawn('target/release/proofparlour', ['sandbox'], {
  env: { ...process.env, PROOF_MONITORS: 'default' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser, dir
try {
  const address = (
    await once(child.stdout, 'data', { signal: AbortSignal.timeout(8000) })
  )[0]
    .toString()
    .trim()
  assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/)
  const identity = await (await fetch(address + '/local-status')).json()
  assert.equal(identity.sandbox, true)
  assert.deepEqual(identity.monitors, [])
  const home = await (await fetch(address + '/runs')).json()
  assert.equal(home.workspaceId, identity.workspaceId)
  assert.equal(home.history.length, 0)
  dir = dirname(home.database)
  assert.equal(
    (
      await fetch(address + '/publication', {
        method: 'POST',
        headers: {
          origin: address,
          'sec-fetch-site': 'same-origin',
          'x-proof-action': 'publication',
          'content-type': 'application/json',
        },
        body: '{}',
      })
    ).status,
    403,
  )
  assert.equal(
    (
      await fetch(address + '/runs', {
        method: 'POST',
        headers: {
          origin: 'http://127.0.0.1:4377',
          'sec-fetch-site': 'same-origin',
          'x-proof-action': 'synthetic',
        },
      })
    ).status,
    403,
  )
  browser = await chromium.launch({ channel: 'chromium' })
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  page.setDefaultTimeout(10000)
  const button = (name) =>
    page.getByRole('button', { name, exact: true }).first()
  await page.goto(address)
  await page.getByText(/Temporary sample workspace/).waitFor()
  assert.equal(await page.locator('header small').first().isVisible(), true)
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
  )
  page.on('pageerror', (e) => {
    throw e
  })
  await page.goto(address + '/#settings')
  const width = page.getByLabel('Phone width in pixels')
  await width.fill('')
  assert.equal(await width.inputValue(), '')
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))),
      ),
  )
  assert.equal(
    await width.evaluate((el) => el === document.activeElement),
    true,
  )
  assert.equal(await width.inputValue(), '')
  await page.goto(address + '/#inbox')
  await page.locator('#inboxScope').waitFor()
  await page.goto(address + '/classic#inbox')
  await page.locator('#navInbox[aria-current=page]').waitFor()
  // Both interfaces, and the text that points to them, use the same page names.
  const classicNames = (
    await page.getByRole('navigation').getByRole('link').allInnerTexts()
  ).filter((name) => name !== 'Return to Studio')
  const oldNames = /\b(Campaigns?|Inbox|Open Results|Open Runs|in Results)\b/i
  assert.doesNotMatch(await page.locator('main').innerText(), oldNames)
  await page.goto(address + '/#dashboard')
  await page.getByRole('link', { name: 'Follow-up' }).waitFor()
  await page.locator('.moreNav summary').click()
  const studioNames = await page
    .getByRole('navigation')
    .getByRole('link')
    .allInnerTexts()
  assert.ok(classicNames.length >= 7)
  for (const name of classicNames)
    assert.ok(studioNames.includes(name), name + ' is not in Studio navigation')
  for (const hash of [
    'agents',
    'help',
    'inbox',
    'tools',
    'settings',
    'results',
  ]) {
    await page.goto(address + '/#' + hash)
    await page.waitForFunction((h) => location.hash === '#' + h, hash)
    assert.doesNotMatch(await page.locator('main').innerText(), oldNames, hash)
  }
  await page.goto(address + '/classic#campaigns')
  await page.locator('#publication summary').first().click()
  await page
    .locator('#publication')
    .getByText(/Unavailable in this sandbox/)
    .waitFor()
  assert.equal(await page.locator('#previewPages').isVisible(), false)
  await page.goto(address + '/#tools')
  await page.getByLabel('Original', { exact: true }).fill('One\nTwo\nThree')
  await page.getByLabel('Replacement', { exact: true }).fill('One\nThree')
  await button('Compare text').click()
  await page.getByText(/Original\s*Two/).waitFor()
  await page
    .getByRole('textbox', { name: /Replacement/ })
    .fill('One\nTwo\nThree')
  await button('Compare text').click()
  await page.getByText(/The passages match/).waitFor()
  await page.goto(address + '/#agents')
  await page.getByText(/Plan a proof/).waitFor()
  await page
    .locator('.setupFlow')
    .getByRole('link', { name: 'Run sample', exact: true })
    .click()
  await button('Run sample').waitFor()
  await page.goto(address + '/#dashboard')
  await page.getByText(/Try a sample proof/).waitFor()
  assert.equal(
    await page.locator('.ppIntro a', { hasText: 'Agent setup' }).count(),
    0,
  )
  await button('Run sample').click()
  await page.waitForFunction(() => location.hash === '#campaigns')
  await button('Review findings').waitFor({ timeout: 30000 })
  await page.waitForFunction(() => document.activeElement.id === 'run-state')
  await page.goto(address + '/#dashboard')
  await page.getByText('Your latest run', { exact: true }).waitFor()
  const { history } = await (await page.request.get(address + '/runs')).json()
  assert.ok(history[0].waiting > 0)
  await page
    .getByText(
      `Sample site · ${history[0].total} findings · ${history[0].waiting} waiting for review`,
    )
    .waitFor()
  await button('Review findings').click()
  await page.waitForFunction(() => location.hash === '#results')
  await page.locator('.findingSummary').first().click()
  await button('Review finding').waitFor()
  // Tabbing backwards must not leave a focused control behind the pinned navigation.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('footer').evaluate((e) => {
    e.tabIndex = -1
    e.focus()
  })
  let stops = 0
  for (; stops < 100; stops++) {
    await page.keyboard.press('Shift+Tab')
    const focus = await page.evaluate(() => {
      const nav = document.querySelector('#workspaceNav')
      const el = document.activeElement
      return {
        name: el.innerText,
        inNav: nav.contains(el),
        pinned: getComputedStyle(nav).position === 'sticky',
        clear:
          el.getBoundingClientRect().top >= nav.getBoundingClientRect().bottom,
      }
    })
    if (focus.inNav) break
    assert.ok(focus.pinned)
    assert.ok(focus.clear, focus.name + ' is behind the navigation')
  }
  assert.ok(stops > 10 && stops < 100)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(address + '/#campaigns')
  const activity = page.getByRole('list', { name: 'Run activity' })
  await activity.focus()
  assert.equal(
    await activity.evaluate((el) => el === document.activeElement),
    true,
  )
  await button('Review findings').click()
  for (const row of await page
    .locator('.findingSummary')
    .first()
    .waitFor()
    .then(() => page.locator('.findingSummary').all())) {
    await row.click()
    if (
      await page
        .getByText(/Missing from the new build: “Carry a printed map.”/)
        .count()
    )
      break
  }
  await page
    .getByText(/Missing from the new build: “Carry a printed map.”/)
    .first()
    .waitFor()
  await button('Review finding').click()
  await page.waitForFunction(
    () => document.activeElement.tagName === 'TEXTAREA',
  )
  const note = page.getByLabel('Review note')
  await note.fill('Check contrast')
  await page.reload()
  await note.waitFor()
  assert.equal(await note.inputValue(), 'Check contrast')
  // A failed save stays explained while background refreshes fail too.
  const cut = /\/(review|report\/.+)$/
  await page.route(cut, (route) => route.abort())
  await button('Save note').click()
  const failure = page.getByText(
    /Studio is unreachable.+Your note is still here in this tab\./,
  )
  await failure.waitFor()
  await page.getByText(/Unable to refresh this report/).waitFor()
  // Longer than the four seconds between refreshes.
  await page.waitForTimeout(5000)
  assert.equal(await failure.isVisible(), true)
  assert.equal(await note.inputValue(), 'Check contrast')
  await page.unroute(cut)
  await page
    .getByText(/Unable to refresh this report/)
    .waitFor({ state: 'detached' })
  assert.equal(await failure.isVisible(), true)
  await button('Save note').click()
  await page.getByText(/Note saved/).waitFor()
  assert.equal(await failure.count(), 0)
  const other = await browser.newPage()
  await other.goto(address + '/#campaigns')
  await other
    .getByText(/open review in another tab/i)
    .waitFor({ timeout: 6000 })
  assert.equal(
    await other.getByRole('button', { name: 'Run sample' }).isDisabled(),
    true,
  )
  // A closed tab must not strand its review. Saved notes and other tabs' drafts survive.
  const held = async (tab) => {
    const runs = await (await tab.request.get(address + '/runs')).json()
    return runs.openReview
  }
  const first = await held(other)
  const post = (data) =>
    other.request.post(address + '/review', {
      data,
      headers: {
        origin: address,
        'sec-fetch-site': 'same-origin',
        'x-proof-action': 'review',
      },
    })
  assert.equal(
    (
      await post({
        action: 'release_held',
        ...first,
        attempts: first.attempts - 1,
      })
    ).ok(),
    false,
  )
  await other.goto(address + '/#results')
  const activeSelector = '#finding-' + first.item + ' .findingSummary'
  await other.locator(activeSelector).click()
  await other.getByRole('button', { name: 'Take over review' }).click()
  await other.getByText('Your review in this tab').waitFor()
  await other.getByLabel('Review note').fill('Saved before closing')
  await other.getByRole('button', { name: 'Save note', exact: true }).click()
  await other.getByText(/Note saved/).waitFor()
  await page.getByText(/This review expired or changed/).waitFor()
  await page.getByText('Recovered draft in this tab').click()
  await page.getByText('Check contrast', { exact: true }).waitFor()
  await other.close()
  await page.goto(address + '/#campaigns')
  assert.equal(await button('Run sample').isDisabled(), true)
  await button('Release open review').click()
  await page.waitForFunction(() => document.activeElement.id === 'run-state')
  assert.equal(await held(page), null)
  assert.equal(await button('Run sample').isDisabled(), false)
  const next = await browser.newPage()
  await next.goto(address + '/#results')
  await next.locator(activeSelector).click()
  await next.getByRole('button', { name: 'Review finding' }).first().click()
  await next.getByLabel('Review note').waitFor()
  assert.equal(
    await next.getByLabel('Review note').inputValue(),
    'Saved before closing',
  )
  await next.getByRole('button', { name: 'Release', exact: true }).click()
  await next.getByText(/Review released/).waitFor()
  await next.close()
  await page.goto(address + '/#results')
  await page.locator(activeSelector).click()
  await button('Review finding').click()
  await note.waitFor()
  await note.fill('Check contrast')
  await page.goto(address + '/classic#results')
  await page.locator('#note').waitFor()
  assert.equal(await page.locator('#note').inputValue(), 'Check contrast')
  await page.locator('#note').fill('Review after reload')
  await page.reload()
  await page.locator('#note').waitFor()
  assert.equal(await page.locator('#note').inputValue(), 'Review after reload')
  await page.locator('#note').fill('Check contrast')
  await page.goto(address + '/classic')
  const link = page.getByRole('link', { name: 'Return to Studio' })
  assert.equal(
    await link.evaluate((a) => getComputedStyle(a).backgroundColor),
    'rgb(55, 32, 68)',
  )
  await link.click()
  await page.getByText('Return to your open review').click()
  assert.equal(await note.inputValue(), 'Check contrast')
  await button('Confirm').click()
  await page.waitForFunction(() => document.activeElement.tagName === 'ARTICLE')
  await page.locator('article:focus .findingSummary').click()
  await page.getByText('Correct a decision', { exact: true }).first().click()
  await page.getByLabel('Reason for correction').first().fill('Wrong selection')
  await page.getByLabel('New decision').first().selectOption('dismissed')
  await button('Correct decision').click()
  await page.getByText(/Decision corrected\. The earlier/).waitFor()
  await page.reload()
  await page.locator(activeSelector).click()
  await page
    .getByText(/Decision corrected from confirmed to dismissed/)
    .waitFor()
  await page.getByText(/Earlier note: Check contrast/).waitFor()
  await page.locator('article .tag', { hasText: 'Dismissed' }).waitFor()
  await button('Compare & export').click()
  const summary = await (
    await page.request.get(
      address +
        (await page
          .getByRole('link', { name: 'Export review summary' })
          .getAttribute('href')),
    )
  ).json()
  assert.equal(summary.review.confirmed, 0)
  assert.equal(summary.review.dismissed, 1)
  const download = page.waitForEvent('download')
  await button('Download readable report').click()
  const readable = readFileSync(await (await download).path(), 'utf8')
  assert.match(readable, / - Dismissed\n[\s\S]*Wrong selection/)
  assert.match(readable, /Decision corrected from confirmed to dismissed/)
  assert.match(readable, /Earlier note: Check contrast/)
  // Coverage names the browser and says in plain words what was skipped.
  await button('Coverage & checks').click()
  const coverage = await page
    .locator('section', { hasText: 'Page inventory' })
    .last()
    .innerText()
  for (const text of [coverage, readable]) {
    assert.match(text, /Browser: Chromium \d+\./)
    assert.match(text, /A form on this page was not filled in or sent/)
    assert.match(text, /A link leads outside the approved pages/)
    assert.doesNotMatch(text, /requires review|allowlist/)
  }
  // A second run replaces undecided findings. The older run must not look finished.
  await page.goto(address + '/#campaigns')
  await button('Run sample').click()
  const recent = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Earlier runs' }) })
  await recent
    .getByText(/^Replaced · \d+ not reviewed$/)
    .waitFor({ timeout: 30000 })
  const [newer, older] = (
    await (await page.request.get(address + '/runs')).json()
  ).history
  assert.equal(newer.replaced, 0)
  assert.ok(older.replaced > 0 && older.replaced < older.total)
  await recent
    .getByText(`Replaced · ${older.replaced} not reviewed`, { exact: true })
    .waitFor()
  await button('Run sample').click()
  page.once('dialog', (d) => d.accept())
  await page.getByText('Run options', { exact: true }).click()
  await button('Stop run').click()
  await page.getByText('Cancelled by the operator', { exact: true }).waitFor()
  assert.equal(
    await page.getByText(/Sample could not finish|waiting for review/).count(),
    0,
  )
  console.log(
    'Disposable Studio, reload, focus, classic return, cancellation and origin checks passed',
  )
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    const exited = once(child, 'exit')
    child.kill('SIGINT')
    await exited
  }
  if (dir) assert.equal(existsSync(dir), false)
}
// Every normal way of stopping removes the data, also during a run.
await Promise.all(
  [
    ['SIGTERM', false],
    ['SIGTERM', true],
    ['SIGHUP', true],
    ['SIGINT', true],
  ].map(async ([signal, running]) => {
    const sandbox = spawn('target/release/proofparlour', ['sandbox'], {
      stdio: ['ignore', 'pipe', 'inherit'],
    })
    const exited = once(sandbox, 'exit')
    let folder
    try {
      const [line] = await once(sandbox.stdout, 'data', {
        signal: AbortSignal.timeout(8000),
      })
      const origin = line.toString().trim()
      const runs = async () => (await fetch(origin + '/runs')).json()
      folder = dirname((await runs()).database)
      if (running) {
        fetch(origin + '/runs', {
          method: 'POST',
          headers: {
            origin,
            'sec-fetch-site': 'same-origin',
            'x-proof-action': 'synthetic',
          },
        }).catch(() => {})
        const limit = Date.now() + 8000
        while (!(await runs()).running) assert.ok(Date.now() < limit)
      }
    } finally {
      sandbox.kill(signal)
      const started = Date.now()
      await exited
      assert.ok(Date.now() - started < 8000, signal + ' was slow')
    }
    assert.equal(existsSync(folder), false, signal + ' left data behind')
  }),
)
console.log('Sandbox data removed after interrupt, terminate and hangup')
