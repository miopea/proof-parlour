// Used by the local CLI agent inside its separately scoped Playwright script.
import { DatabaseSync } from 'node:sqlite'
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { snapshot, sizes, fixtureMask, resultVisible } from './visitor.mjs'
const hash = (data) => createHash('sha256').update(data).digest('hex')
function requireMatch(ok, reason) {
  if (!ok) throw Error(reason)
}
export async function captureReview(
  page,
  {
    database = process.env.PROOF_DB,
    adapterPath = process.env.PROOF_VISITOR_ADAPTER,
    id,
    seq,
    stage,
    observeBuild,
    workflow = '',
    exercise,
  },
) {
  const db = new DatabaseSync(database, { timeout: 5000 })
  let denied = false
  const observe = (response) => {
    if (
      [401, 403].includes(response.status()) &&
      ['document', 'fetch', 'xhr'].includes(response.request().resourceType())
    )
      denied = true
  }
  page.on('response', observe)
  try {
    const lookup = db.prepare(
      "SELECT i.scope,o.* FROM investigations i JOIN observations o USING(id) WHERE id=? AND seq=? AND i.demo=0 AND i.state='running' AND i.expires>unixepoch() AND NOT EXISTS(SELECT 1 FROM proof_blocks WHERE id=i.id)",
    )
    const obs = lookup.get(id, seq)
    requireMatch(obs, 'Need an active observation with verified access')
    const s = JSON.parse(obs.scope),
      d = JSON.parse(obs.detail)
    requireMatch(
      s.independent && d.identityVerified === true && s.reviews.includes(stage),
      'Outside reviewed scope',
    )
    requireMatch(
      hash(readFileSync(adapterPath)) === s.adapterDigest,
      'Adapter changed',
    )
    const adapter = await import(
      pathToFileURL(adapterPath).href + '?digest=' + s.adapterDigest
    )
    requireMatch((await adapter.approve(s)) === true, 'Scope refused')
    const path = (url) => {
      const u = new URL(url)
      return u.origin === s.site.origin ? u.pathname + u.search : null
    }
    const allowed = (url) => s.paths.includes(path(url))
    const verify = async () => {
      requireMatch(
        allowed(page.url()) && (await adapter.verify(page, s.persona)) === true,
        'Verify role and origin',
      )
      requireMatch((await observeBuild()) === s.site.build, 'Build changed')
      const v = page.viewportSize()
      requireMatch(
        v?.width === sizes[obs.viewport][0] &&
          v.height === sizes[obs.viewport][1],
        'Viewport mismatch',
      )
      requireMatch(
        !denied && allowed(page.url()) && lookup.get(id, seq),
        'Scope expired or access blocked',
      )
    }
    await verify()
    const state = async () => {
      const data = await snapshot(
        page,
        allowed,
        s.synthetic ? fixtureMask : undefined,
        !s.synthetic,
      )
      await Promise.all(data.elements.map((el) => el.dispose()))
      return [path(page.url()), data.visible.language, data.pageState]
    }
    const before = await state()
    requireMatch(
      JSON.stringify(before) ===
        JSON.stringify([obs.route, obs.language, d.pageState]),
      'Page state mismatch',
    )
    const journey =
      stage === 'journey' ? s.journeys?.find((j) => j.name === workflow) : null
    if (stage === 'journey') {
      requireMatch(
        journey &&
          journey.from === obs.route &&
          journey.viewport === obs.viewport,
        'Use the approved journey start and viewport',
      )
      requireMatch(
        !(await resultVisible(page, journey.result)),
        'Result already visible before the action',
      )
    }
    let png, text
    const actions = []
    if (stage === 'visual' || stage === 'editorial') {
      requireMatch(
        s.synthetic && s.environment === 'disposable',
        'Private content requires a partial review',
      )
      if (stage === 'visual')
        png = await page.screenshot({
          mask: [page.locator(fixtureMask)],
          animations: 'disabled',
        })
      else
        text = await page.evaluate((selector) => {
          const walker = document.createTreeWalker(
              document.body,
              NodeFilter.SHOW_TEXT,
            ),
            out = []
          while (walker.nextNode()) {
            const e = walker.currentNode.parentElement
            if (
              !e.closest(selector + ',script,style,noscript') &&
              e.checkVisibility({ visibilityProperty: true })
            )
              out.push(walker.currentNode.textContent)
          }
          return out.join(' ')
        }, fixtureMask)
      requireMatch(png || text.trim(), 'No content captured')
    } else {
      requireMatch(
        stage === 'keyboard' ||
          (stage === 'journey' && s.workflows.includes(workflow)),
        'Use a scoped workflow',
      )
      const press = async (key) => {
        requireMatch(
          [
            'Tab',
            'Shift+Tab',
            'ArrowUp',
            'ArrowDown',
            'ArrowLeft',
            'ArrowRight',
            'Home',
            'End',
            'Escape',
            'Enter',
            'Space',
          ].includes(key),
          'Use a navigation key',
        )
        await page.keyboard.press(key)
        actions.push(key)
      }
      const click = async (locator) => {
        requireMatch(
          stage === 'journey' && locator.page() === page,
          'Use the scoped page',
        )
        await locator.click()
        actions.push('click')
      }
      await exercise({ press, click })
      requireMatch(
        actions.length >= (stage === 'keyboard' ? 2 : 1),
        'Exercise the scoped interaction first',
      )
    }
    await verify()
    const after = await state()
    if (journey) {
      requireMatch(
        after[0] === journey.to && (await resultVisible(page, journey.result)),
        'Expected journey result missing. Record the failed attempt separately, without passing credit.',
      )
      actions.push(hash(JSON.stringify(journey)))
    }
    if (png || text)
      requireMatch(
        JSON.stringify(after) === JSON.stringify(before),
        'Page changed during capture',
      )
    const browser = page.context().browser().browserType().name()
    const digest = hash(
      JSON.stringify([
        id,
        seq,
        stage,
        browser,
        before,
        actions,
        after,
        hash(png ?? text ?? ''),
      ]),
    )
    requireMatch(
      !denied && lookup.get(id, seq),
      'Access denied or scope expired',
    )
    const token = randomUUID()
    db.prepare(
      'INSERT INTO playwright_evidence VALUES(?,?,?,?,?,?,?,unixepoch())',
    ).run(
      token,
      id,
      seq,
      stage,
      browser,
      digest,
      stage === 'journey' ? workflow : '',
    )
    return { token, browser, digest, png, text }
  } finally {
    page.off('response', observe)
    db.close()
  }
}
