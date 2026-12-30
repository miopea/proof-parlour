import { chromium } from 'playwright'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { serve, prepare, schedule, excerpt } from './orchard.mjs'
import { score, seeds } from './score.mjs'
import { skills, loadMethod } from '../workers/methods.mjs'
import { parse } from 'yaml'
const areas = Object.keys(seeds)
for (const [area, name] of Object.entries(skills)) {
  const m = loadMethod(area)
  const fm = parse(m.content.split('---')[1])
  assert.equal(fm.name, name)
  assert.ok(fm.description.length > 30)
  assert.match(m.content, /https:\/\//)
}
assert.deepEqual(
  areas.sort(),
  Object.keys(skills)
    .filter((k) => !['consolidate', 'verification', 'publication'].includes(k))
    .sort(),
)
const b = await chromium.launch({ channel: 'chromium' })
try {
  for (const faults of [false, true]) {
    const { server, url } = await serve(faults)
    const p = await b.newPage({ viewport: { width: 390, height: 844 } })
    try {
      p.setDefaultTimeout(5000)
      await p.goto(url)
      const home = await p.title()
      assert.equal(
        await p
          .locator('.arrival')
          .evaluate((el) => el.scrollHeight > el.clientHeight),
        faults,
      )
      await p.setViewportSize({ width: 1280, height: 800 })
      assert.equal(
        await p
          .locator('.arrival')
          .evaluate((el) => el.scrollHeight > el.clientHeight),
        false,
      )
      assert.equal(
        await p.getByText('Children under five enter free.').count(),
        faults ? 0 : 1,
      )
      assert.equal(
        await p.getByRole('button', { name: 'Show date' }).count(),
        faults ? 0 : 1,
      )
      await p.locator('#date').focus()
      await p.evaluate(() => {
        const day = document.querySelector('#day')
        document
          .querySelector('#date')
          .addEventListener('click', () => performance.mark('request'), {
            once: true,
          })
        new MutationObserver(() => {
          if (day.value === 'Saturday') performance.mark('result')
        }).observe(day, { childList: true, subtree: true })
      })
      await p.keyboard.press('Enter')
      await p.getByText('Saturday', { exact: true }).waitFor()
      const elapsed = await p.evaluate(
        () => performance.measure('delay', 'request', 'result').duration,
      )
      assert.equal(elapsed > 800, faults)
      await p.getByRole('link', { name: 'Read arrival directions' }).click()
      await p.waitForURL(/#(arrival|receipt)$/)
      assert.equal(p.url().endsWith('#receipt'), faults)
      assert.equal((await p.title()) === home, faults)
      assert.equal(
        await p.getByRole('link', { name: 'Visit plan' }).count(),
        faults ? 0 : 1,
      )
      assert.equal(
        (await p.locator('#receipt').innerText()).includes('$16'),
        !faults,
      )
      assert.equal(await p.getByText(/member 814/).count(), faults ? 1 : 0)
      await p.getByRole('button', { name: 'Sign out' }).click()
      assert.equal(
        await p.getByText('Signed out', { exact: true }).count(),
        faults ? 0 : 1,
      )
      const { freeTickets } = await import(
        'data:text/javascript,' + encodeURIComponent(excerpt(faults))
      )
      assert.equal(freeTickets(3), 1)
      assert.equal(freeTickets(2), faults ? 1 : 0)
      console.log(
        '11 fixture checks passed',
        faults ? 'seeded' : 'control',
        Math.round(elapsed) + 'ms',
      )
    } finally {
      await p.close()
      server.close()
      await once(server, 'close')
    }
  }
} finally {
  await b.close()
}

const tmp = mkdtempSync(join(tmpdir(), 'orchard-'))
try {
  const folder = join(tmp, 'trial')
  prepare(folder)
  const plan = schedule(folder)
  const [bad, clean] = [
    plan.builds[plan.positive],
    plan.builds[1 - plan.positive],
  ]
  const run = (build, repeat = 1) => ({
    build,
    repeat,
    method: 'parlour',
    report: build + '-' + repeat,
    seconds: 30,
    tokens: null,
    incomplete: [],
    findings: [],
  })
  const positive = run(bad),
    control = run(clean)
  const claim = (id, verified) => ({
    id,
    area: verified || 'design',
    kind: 'defect',
    severity: verified ? seeds[verified][0] : 'low',
    verified,
    evidence: 'synthetic example',
    rubric: { reproducible: true, impact: true, remedy: true, retest: true },
  })
  positive.findings = areas.map((area) => claim(area, area))
  const full = score(plan, [positive, control]).trials[0]
  assert.equal(full.recall, 1)
  assert.equal(full.seedPrecision, 1)
  assert.equal(full.recommendationQuality, 1)
  const empty = score(plan, [run(bad), control]).trials[0]
  assert.equal(empty.recall, 0)
  assert.equal(empty.seedPrecision, null)
  const second = run(bad, 2)
  second.findings = [
    {
      ...claim('1', 'design'),
      severity: 'low',
      rubric: {
        reproducible: true,
        impact: true,
        remedy: false,
        retest: false,
      },
    },
    claim('2', 'design'),
  ]
  second.incomplete = ['editorial']
  const clean2 = run(clean, 2)
  clean2.findings = [
    claim('3', null),
    { ...claim('4', null), kind: 'suggestion' },
    { ...claim('5', null), discovery: 'verified extra' },
  ]
  const result = score(plan, [positive, control, clean2, second])
  const partial = result.trials[1]
  assert.equal(partial.misses.length, 10)
  assert.equal(partial.duplicates, 1)
  assert.equal(partial.controlFlags, 1)
  assert.equal(partial.severityAgreement, 0)
  assert.equal(partial.recommendationQuality, 0.5)
  assert.equal(partial.seedPrecision, 0.5)
  assert.equal(result.consistency[0].overlap, 1 / 11)
  assert.equal(partial.discoveries.length, 1)
  assert.equal(partial.incomplete.length, 1)
  assert.throws(() => score(plan, [positive]))
  assert.throws(() =>
    score(plan, [positive, { ...control, findings: [claim('1', 'code')] }]),
  )
  assert.throws(() =>
    score(plan, [positive, { ...control, report: positive.report }]),
  )
  console.log(
    'Method inventory, blind schedule and scoring checks passed. Synthetic adjudications only.',
  )
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
