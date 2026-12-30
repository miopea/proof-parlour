// Independent signed-in checks only. No page, responses or free text leave this runner.
import { z } from 'zod'
const alias = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/)
const path = z.string().regex(/^\/(?!\/)[a-zA-Z0-9/_~-]*$/)
const policy = z.strictObject({
  origin: z.string().regex(/^https:\/\/[a-z0-9.-]+$/),
  role: alias,
  identity: z.string().min(1).max(200),
  pages: z.array(path).min(1),
  reads: z.array(path).default([]),
  resources: z
    .array(path.or(z.string().regex(/^\/[a-zA-Z0-9_/-]+\.[a-zA-Z0-9.-]+$/)))
    .default([]),
  checks: z.record(alias, z.string().min(1).max(300)),
})
export async function protectedReview(browser, approved, session, tasks) {
  const parsed = policy.safeParse(approved)
  if (
    !parsed.success ||
    !session?.storageState ||
    parsed.data.role !== session.role
  )
    throw Error('Missing approved role or session')
  const p = parsed.data
  if (
    !Array.isArray(tasks) ||
    !tasks.length ||
    tasks.some(
      (t) =>
        !p.pages.includes(t?.page) ||
        !Array.isArray(t.checks) ||
        !t.checks.length ||
        t.checks.some((k) => !Object.hasOwn(p.checks, k)),
    )
  )
    throw Error('Check the role, page and observation list before browsing')
  let context
  try {
    context = await browser.newContext({
      storageState: session.storageState,
      serviceWorkers: 'block',
      acceptDownloads: false,
    })
    await context.routeWebSocket('**/*', (ws) => ws.close())
    const page = await context.newPage()
    let active,
      stopped = false,
      blocked = 0
    await context.route('**/*', async (route) => {
      try {
        const req = route.request(),
          url = new URL(req.url()),
          type = req.resourceType()
        const allowed =
          type === 'document'
            ? [active]
            : ['fetch', 'xhr'].includes(type)
              ? p.reads
              : ['image', 'script', 'stylesheet', 'font'].includes(type)
                ? p.resources
                : []
        if (
          stopped ||
          !active ||
          req.method() !== 'GET' ||
          req.frame() !== page.mainFrame() ||
          url.origin !== p.origin ||
          url.username ||
          url.password ||
          url.search ||
          !allowed.includes(url.pathname)
        ) {
          blocked++
          return await route.abort()
        }
        const response = await route.fetch({ maxRedirects: 0, timeout: 15000 })
        const status = response.status()
        if (
          status === 429 ||
          status >= 500 ||
          status === 401 ||
          status === 403 ||
          (status >= 300 && status < 400)
        )
          stopped = true
        if (stopped) return await route.abort()
        await route.fulfill({ response })
      } catch {
        stopped = true
        await route.abort().catch(() => {})
      }
    })
    const results = []
    for (const task of tasks) {
      if (stopped) throw Error()
      active = task.page
      const res = await page.goto(p.origin + active, {
        waitUntil: 'domcontentloaded',
        timeout: 20000,
      })
      if (!res?.ok()) throw Error()
      await page
        .locator(p.identity)
        .waitFor({ state: 'visible', timeout: 5000 })
      const counts = []
      for (const key of task.checks)
        counts.push(await page.locator(p.checks[key]).count())
      if (
        stopped ||
        page.url() !== p.origin + active ||
        !(await page.locator(p.identity).isVisible())
      )
        throw Error()
      results.push(counts)
    }
    return { counts: results, blocked }
  } catch {
    throw Error(
      'Protected check stopped. Verify access, scope and service status before continuing.',
    )
  } finally {
    await context?.close().catch(() => {})
  }
}
