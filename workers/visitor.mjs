import { launchOptions } from './browser-runtime.mjs'
import { createHash } from 'node:crypto'
import { marsh } from './marsh.mjs'
import { chromium, firefox, webkit, request } from 'playwright'
import { resolve4 } from 'node:dns/promises'
import { get } from 'node:https'
import { publicAddress } from '../publication.ts'
export const sizes = {
  desktop: [1280, 800],
  phone: [390, 844],
  landscape: [844, 390],
  tablet: [768, 1024],
}
const practice = {
  '/':
    '<html lang="en"><title>Field guide</title><style>body{font:20px Georgia;background:#fff9ed;color:#302942;max-width:40em;margin:5%}button,a{font:inherit}svg{max-width:100%}</style>' +
    '<main><h1>Harbour trail</h1><p>The footpath follows the shore. Bring a raincoat and a a map.</p>' +
    '<button onclick="document.body.style.fontSize=&quot;28px&quot;">Larger text</button>' +
    '<details><summary>Getting there</summary><p>Take the ferry at noon.</p></details>' +
    '<figure><svg role="img" aria-label="A lighthouse" width="300" height="145" viewBox="0 0 300 145"><rect width="300" height="145" fill="#cde7f2"/><path fill="#39748a" d="M0 100h300v45H0z"/><path d="M70 89h160l-22 24H90z" fill="#603b3d"/><path d="M150 15v66h-65zM155 24v57h58z" fill="white"/></svg><figcaption>The lighthouse above the harbour</figcaption></figure>' +
    '<a href="/hours">Visitor centre hours</a><a href="/outside">Other trails</a>' +
    '<aside data-private>PRIVATE_SENTINEL</aside><form><button>Buy</button></form></main></html>',
  '/hours':
    '<html lang="en"><title>Parking</title><main><h1>Parking fees</h1><p>Parking costs five dollars.</p><a href="/">Guide</a></main></html>',
}
export const fixtureMask =
  '[data-private],[data-proof-private],input[type=password],input[type=hidden],[autocomplete=current-password],[autocomplete=new-password],[autocomplete=one-time-code],iframe,object,embed'
const sensitive =
  '[data-private],[data-proof-private],[contenteditable],form,input,textarea,select,[role=textbox],iframe,object,embed,video,canvas'
// Allow only anonymous resources approved by this manifest. Browser cookies,
// redirect targets, caller headers and arbitrary image proxy URLs stay out.
export function publicResource(scope, url, kind, headers = {}) {
  const u = new URL(url)
  if (u.origin !== scope.site.origin || u.username || u.password) return
  const exact = u.pathname + u.search
  if (['fetch', 'xhr'].includes(kind) && scope.interactive) {
    if (scope.publicData?.includes(exact)) return 'json'
    if (
      scope.publicStatic &&
      headers.rsc === '1' &&
      /^\?_rsc=[a-z0-9_-]{1,64}$/i.test(u.search) &&
      scope.paths.includes(u.pathname)
    )
      return 'flight'
  }
  if (!scope.publicStatic) return
  if (kind === 'image' && u.pathname === '/_next/image') {
    const params = u.searchParams
    if (
      [...params].length !== 3 ||
      !/^\d{1,4}$/.test(params.get('w')) ||
      !/^\d{1,3}$/.test(params.get('q'))
    )
      return
    const target = params.get('url')
    if (
      target &&
      /^\/(?!\/)[a-z0-9_/.-]+\.(png|webp|avif|jpe?g|gif)$/i.test(target) &&
      new URL(target, u).pathname === target &&
      (scope.assets.includes(target) ||
        target.startsWith('/_next/static/media/'))
    )
      return kind
  }
  if (
    scope.staticPrefixes.includes('/_next/static/') &&
    /^\/_next\/static\/(?:[a-z0-9_.~@/-]|%5b|%5d|%28|%29|[()\[\]])+\.(css|js|woff2?|png|jpe?g|webp|avif|svg)$/i.test(
      u.pathname,
    ) &&
    (!u.search || /^\?(?:v|dpl)=[a-z0-9_-]{1,80}$/i.test(u.search)) &&
    ['script', 'stylesheet', 'font', 'image'].includes(kind)
  )
    return kind
}
async function download(url, type) {
  const signal = AbortSignal.timeout(10000)
  const ips = await resolve4(new URL(url).hostname)
  if (!ips.length || !ips.every(publicAddress))
    throw Error('Outside public scope')
  return new Promise((ok, fail) => {
    const request = get(
      url,
      {
        signal,
        agent: false,
        family: 4,
        lookup: (_, opts, cb) => cb(null, ips[0], 4),
        headers: {
          ...(type === 'flight' ? { RSC: '1' } : {}),
          'Accept-Encoding': 'identity',
          'User-Agent': 'The Proof Parlour visitor',
        },
      },
      (res) => {
        const mime = (res.headers['content-type'] || '')
          .split(';')[0]
          .toLowerCase()
        const allowed = {
          flight: /^text\/x-component$/,
          json: /^application\/json$/,
          document: /^text\/html$/,
          stylesheet: /^text\/css$/,
          script: /^(text|application)\/(javascript|ecmascript)$/,
          image: /^image\/(jpeg|png|gif|webp|avif|svg\+xml)$/,
          font: /^font\/(woff2?|ttf)$/,
        }
        if (
          res.statusCode !== 200 ||
          !allowed[type]?.test(mime) ||
          !['identity', ''].includes(res.headers['content-encoding'] || '')
        ) {
          res.destroy()
          return fail(Error('Unavailable response'))
        }
        let total = 0
        const chunks = []
        res.on('error', fail)
        res.on('data', (c) => {
          total += c.length
          if (total > 4 * 1024 * 1024) res.destroy(Error('Too large'))
          else chunks.push(c)
        })
        res.on('end', () =>
          ok({
            body: Buffer.concat(chunks),
            contentType: res.headers['content-type'],
          }),
        )
      },
    )
    request.on('error', fail)
  })
}
export async function openBrowser(
  scope,
  demo,
  spend,
  adapter,
  onDenied = () => {},
) {
  if (scope.persona && scope.persona !== 'visitor' && !adapter)
    throw Error('A protected session requires an adapter')
  const origin = scope.site.origin
  const offline =
    demo && origin === 'https://marsh.test' ? marsh(scope.site.build) : practice
  const engine = { chromium, firefox, webkit }[scope.engine ?? 'chromium']
  const browser = await engine.launch(launchOptions(engine))
  let viewport = scope.viewport,
    blocked = 0
  const size = () => ({ width: sizes[viewport][0], height: sizes[viewport][1] })
  const ctx = await browser.newContext({
    viewport: size(),
    serviceWorkers: 'block',
    acceptDownloads: false,
    // Gecko rejects offline navigation before Playwright can fulfill a route.
    // Keep its own network behind a dead proxy. Only the scoped Node
    // downloader below may fetch a public resource.
    offline: !adapter && engine !== firefox,
    ...(!adapter && engine === firefox
      ? { proxy: { server: 'http://127.0.0.1:1' } }
      : {}),
    javaScriptEnabled: scope.interactive,
  })
  if (adapter) {
    try {
      await adapter.establish(ctx, scope.persona)
    } catch {
      await browser.close()
      throw Error('Test session refused')
    }
  }
  const page = await ctx.newPage()
  const signals = scope.measure ? await import('./signals.mjs') : null
  if (signals) await signals.watchVitals(page)
  let verified = false
  const synthetic =
    scope.environment === 'disposable' &&
    scope.synthetic === true &&
    !!adapter &&
    origin.startsWith('http:')
  const privateSession = !!adapter && !synthetic
  const maskSelector = synthetic ? fixtureMask : sensitive
  const masks = () => [
    page.locator(maskSelector),
    ...(adapter && !synthetic ? [page.getByText(/\S+@\S+/)] : []),
  ]
  page.setDefaultTimeout(5500)
  ctx.on('page', (p) => {
    if (p !== page) void p.close().catch(() => {})
  })
  await ctx.routeWebSocket('**/*', (ws) => ws.close())
  const path = (url) => {
    const u = new URL(url)
    return u.origin === origin ? u.pathname + u.search : null
  }
  const allowed = (u) => scope.paths.includes(path(u))
  const csp =
    "default-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; sandbox allow-same-origin" +
    (scope.interactive
      ? " allow-scripts; script-src 'self' 'unsafe-inline'"
      : '') +
    ((adapter && scope.apiPrefixes.length) ||
    (!adapter && (scope.publicStatic || scope.publicData?.length))
      ? "; connect-src 'self'"
      : '')
  // Same-origin JSON reads an adapter approved. Encoded paths are refused, since
  // a server may decode them into another route.
  const readable = (url, kind) => {
    const { pathname } = new URL(url)
    return (
      !!adapter &&
      ['fetch', 'xhr'].includes(kind) &&
      /^[/A-Za-z0-9_.~:-]+$/.test(pathname) &&
      scope.apiPrefixes.some((prefix) => pathname.startsWith(prefix))
    )
  }
  let reads = 0
  let denied = false
  function deny() {
    if (!denied) {
      denied = true
      onDenied()
    }
  }
  // A single-page app fills in after its document loads. Wait for a short quiet
  // period, never longer than five seconds.
  async function settle() {
    if (
      !scope.publicStatic &&
      !scope.publicData?.length &&
      (!adapter || !scope.apiPrefixes.length)
    )
      return
    for (let i = 0, quiet = 0; i < 50 && quiet < 3; i++) {
      await page.waitForTimeout(100)
      quiet = reads ? 0 : quiet + 1
    }
  }
  let navigating = false
  await ctx.route('**/*', async (route) => {
    let api = false
    try {
      const req = route.request(),
        url = req.url(),
        kind = req.resourceType(),
        p = path(url)
      const doc = kind === 'document'
      const resource =
        !adapter &&
        !demo &&
        p &&
        publicResource(scope, url, kind, req.headers())
      api =
        !!p &&
        (readable(url, kind) || resource === 'flight' || resource === 'json')
      if (api) reads++
      const write = req.method() !== 'GET'
      const approvedWrite =
        write &&
        api &&
        synthetic &&
        verified &&
        !denied &&
        allowed(page.url()) &&
        scope.writePaths?.some(
          (w) => w.path === p && w.method === req.method(),
        ) &&
        typeof adapter.approveWrites === 'function' &&
        (await adapter.approveWrites(scope)) === true &&
        (await adapter.verify(page, scope.persona)) === true &&
        !denied
      if (
        (write && !approvedWrite) ||
        req.frame() !== page.mainFrame() ||
        !p ||
        (doc
          ? !navigating || !allowed(url)
          : !api &&
            (!(
              scope.assets.includes(p) ||
              resource ||
              (adapter &&
                scope.staticPrefixes.some(
                  (prefix) =>
                    p.startsWith(prefix) &&
                    /^[/A-Za-z0-9_.-]+$/.test(p) &&
                    /\.(css|js|woff2?|png|jpg|webp|svg)$/.test(p),
                ))
            ) ||
              !['stylesheet', 'script', 'image', 'font'].includes(kind))) ||
        !spend()
      )
        throw Error()
      if (doc) navigating = false
      if (adapter) {
        // route.fetch saves response cookies in the session. An API read gets a
        // throwaway client, so that only the adapter establishes the session.
        const client = api
          ? await request.newContext({
              storageState: { cookies: await ctx.cookies(url), origins: [] },
            })
          : null
        const limits = { maxRedirects: 0, timeout: 10000 }
        const response = await (
          client
            ? client.fetch(url, {
                ...limits,
                method: req.method(),
                headers: req.headers(),
                ...(write ? { data: req.postDataBuffer() ?? undefined } : {}),
              })
            : route.fetch(limits)
        ).catch(async (e) => {
          await client?.dispose()
          throw e
        })
        try {
          if (
            adapter &&
            (api || doc) &&
            ([401, 403].includes(response.status()) ||
              ([301, 302, 303, 307, 308].includes(response.status()) &&
                (doc ||
                  /login|sign[-_]?in|authorize|sso/i.test(
                    response.headers().location || '',
                  ))))
          )
            deny()
          if (approvedWrite && response.status() === 204)
            return await route.fulfill({ status: 204 })
          if (
            response.status() !== 200 &&
            !(approvedWrite && response.status() === 201)
          )
            throw Error()
          const type = response.headers()['content-type'] || ''
          if (doc && !/^text\/html\b/i.test(type)) throw Error()
          if (api && !/^application\/json\s*(;|$)/i.test(type)) throw Error()
          if (
            !doc &&
            !api &&
            !/^(text\/(css|javascript)|application\/javascript|image\/|font\/)/i.test(
              type,
            )
          )
            throw Error()
          const body = await response.body()
          if (body.length > 4 * 1024 * 1024) throw Error()
          return await route.fulfill({
            body,
            status: response.status(),
            contentType: type,
            headers: {
              'cache-control': 'no-store',
              'content-security-policy': csp,
              'x-content-type-options': 'nosniff',
            },
          })
        } finally {
          await response.dispose()
          await client?.dispose()
        }
      }
      const result = demo
        ? { body: offline[p], contentType: 'text/html' }
        : await download(url, resource || kind)
      return await route.fulfill({
        ...result,
        headers: {
          'Content-Security-Policy': csp,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store',
        },
      })
    } catch {
      blocked++
      await route.abort().catch(() => {})
    } finally {
      if (api) reads--
    }
  })
  function ensure(ok) {
    if (!ok) throw Error('Blocked')
  }
  async function verify() {
    ensure(allowed(page.url()))
    if (!adapter) return
    verified = false
    try {
      ensure(
        !denied &&
          (await adapter.verify(page, scope.persona)) === true &&
          !denied,
      )
      verified = true
    } catch {
      deny()
      throw Error('Access blocked')
    }
  }
  let controls = []
  async function inspect() {
    ensure(allowed(page.url()))
    for (const el of controls) await el.dispose().catch(() => {})
    const { elements, visible, pageState } = await snapshot(
      page,
      allowed,
      maskSelector,
      privateSession,
    )
    controls = elements
    return {
      ...visible,
      pageState,

      route: path(page.url()),
      viewport,
      blocked,
    }
  }
  async function act(op, args) {
    ensure(!denied)
    if (privateSession && ['read', 'shot'].includes(op))
      throw Error('Private content withheld')
    const [v] = args
    if (adapter && adapter.permits)
      ensure(adapter.permits(scope, op, args) === true)
    const activate = op === 'key' && ['Enter', 'Space'].includes(v)
    if (activate)
      ensure(
        scope.interactive &&
          (!adapter || (synthetic && scope.writePaths?.length)),
      )
    const result = {}
    let destination
    const previousUrl = page.url()
    if (op !== 'open') await verify()
    const planned =
      activate || ['follow', 'click', 'back'].includes(op)
        ? (scope.journeys ?? []).filter(
            (j) => j.from === path(page.url()) && j.viewport === viewport,
          )
        : []
    const absent = []
    for (const j of planned)
      if (!(await resultVisible(page, j.result))) absent.push(j)
    navigating = false
    if (op === 'open') {
      ensure(scope.paths.includes(v))
      navigating = true
      await page.goto(origin + v, {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      })
    } else if (op === 'viewport') {
      ensure(Object.hasOwn(sizes, v))
      viewport = v
      await page.setViewportSize(size())
    } else if (op === 'scroll') {
      ensure(/^-?\d{1,5}$/.test(v))
      await page.evaluate(
        (y) => window.scrollBy({ top: y, behavior: 'instant' }),
        Number(v),
      )
    } else if (op === 'key' && !activate) {
      ensure(
        [
          'Tab',
          'Shift+Tab',
          'Escape',
          'ArrowDown',
          'ArrowUp',
          'ArrowRight',
          'ArrowLeft',
        ].includes(v),
      )
      await page.keyboard.press(v)
    } else if (op === 'back') {
      navigating = true
      await page.goBack({ waitUntil: 'domcontentloaded' })
    } else if (op === 'read') {
      const start = Number(v || 0)
      ensure(Number.isSafeInteger(start) && start >= 0)
      Object.assign(
        result,
        await page.evaluate(
          ({ start, selector }) => {
            const t = document.createTreeWalker(
              document.body,
              NodeFilter.SHOW_TEXT,
            )
            const blocks = []
            while (t.nextNode()) {
              const e = t.currentNode.parentElement
              if (
                !e ||
                !e.checkVisibility({
                  contentVisibilityAuto: true,
                  visibilityProperty: true,
                  opacityProperty: true,
                }) ||
                e.closest(
                  selector +
                    ',script,style,noscript,template,[hidden],[aria-hidden=true]',
                ) ||
                !e.getClientRects().length ||
                getComputedStyle(e).visibility !== 'visible'
              )
                continue
              const range = document.createRange()
              range.selectNodeContents(t.currentNode)
              if (!range.getClientRects().length) continue
              const text = t.currentNode.textContent.trim()
              if (text) blocks.push(text)
            }
            const text = blocks.join('\n')
            return {
              start,
              total: text.length,
              raw: text,
              next: start + 6000 < text.length ? start + 6000 : null,
            }
          },
          { start, selector: maskSelector },
        ),
      )
      ensure(start <= result.total)
      result.text = result.raw.slice(start, start + 6000)
      result.digest = createHash('sha256').update(result.raw).digest('hex')
      delete result.raw
    } else if (op === 'shot' && !v) {
      result.png = await page.screenshot({
        mask: masks(),
        animations: 'disabled',
      })
    } else if (
      activate ||
      ['follow', 'click', 'shot', 'measure'].includes(op)
    ) {
      const el = activate ? await page.$(':focus') : controls[Number(v) - 1]
      ensure(el)
      const item = await el.evaluate(
        (e, selector) => ({
          safe:
            e.isConnected && !e.closest(selector) && !e.querySelector(selector),
          tag: e.localName,
          href: e.localName === 'a' ? e.href : null,
          type: e.getAttribute('type'),
          label: (e.getAttribute('aria-label') || e.innerText || '').trim(),
          target: e.getAttribute('target'),
          download: e.hasAttribute('download'),
          form: !!e.form,
        }),
        maskSelector,
      )
      ensure(item.safe)
      if (op === 'measure') {
        result.dimensions = await el.evaluate((e) => {
          const b = e.getBoundingClientRect()
          if (!b.width || !b.height || !e.checkVisibility()) return null
          const m = e.localName === 'svg' && e.getScreenCTM()
          const v = e.viewBox?.baseVal
          return {
            x: b.x,
            y: b.y,
            width: b.width,
            height: b.height,
            ...(m && v?.width && v.height
              ? {
                  artWidth: v.width * Math.hypot(m.a, m.b),
                  artHeight: v.height * Math.hypot(m.c, m.d),
                }
              : {}),
            ...(e.localName === 'img'
              ? { naturalWidth: e.naturalWidth, naturalHeight: e.naturalHeight }
              : {}),
            fontSize: getComputedStyle(e).fontSize,
          }
        })
        ensure(result.dimensions)
      } else if (op === 'shot')
        result.png = await el.screenshot({
          mask: masks(),
          animations: 'disabled',
        })
      else {
        if (
          op === 'follow' ||
          (activate && item.tag === 'a' && v === 'Enter')
        ) {
          ensure(
            item.tag === 'a' &&
              allowed(item.href) &&
              !item.download &&
              !item.target,
          )
          destination = path(item.href)
          navigating = true
        } else
          ensure(
            (synthetic && scope.writePaths?.length && item.tag === 'button') ||
              item.tag === 'summary' ||
              (scope.interactive &&
                item.tag === 'button' &&
                !item.form &&
                item.type !== 'submit' &&
                /^(larger text|smaller text|close|open menu|menu|next image|previous image|zoom in|zoom out)$/i.test(
                  item.label,
                )),
          )
        if (activate) {
          ensure(await el.evaluate((e) => document.activeElement === e))
          await el.press(v)
          await el.dispose()
        } else await el.click()
      }
    } else ensure(op === 'inspect')
    await page.waitForLoadState('domcontentloaded')
    navigating = false
    if (['open', 'back', 'follow', 'click'].includes(op)) await settle()
    await verify()
    if (destination)
      result.destinationReached =
        path(page.url()) === destination && page.url() !== previousUrl
    if (planned.length) {
      result.journeys = []
      for (const j of planned)
        result.journeys.push({
          name: j.name,
          met:
            absent.includes(j) &&
            path(page.url()) === j.to &&
            (await resultVisible(page, j.result)),
        })
    }
    if (
      signals &&
      [
        'open',
        'click',
        'follow',
        'key',
        'back',
        'viewport',
        'inspect',
      ].includes(op)
    )
      result.metrics = await signals.measurePage(page)
    const info = await inspect()
    await verify()
    return {
      ...result,
      ...info,
      persona: scope.persona,
      engine: engine.name(),
      contentWithheld: privateSession,
      identityVerified: !!adapter,
    }
  }
  return { act, denied: () => denied, close: () => browser.close() }
}

export async function snapshot(
  page,
  allowed,
  maskSelector = sensitive,
  withheld = false,
) {
  const candidates = await page
    .locator(
      'a[href],button,summary,[role=button],[role=link],img,svg[role=img]',
    )
    .elementHandles()
  const controls = candidates.slice(0, 250)
  for (const other of candidates.slice(250)) await other.dispose()
  const info = await page.evaluate(
    ({ els, privateSelector, withheld }) => {
      const caption = (e) =>
        (
          e.getAttribute('aria-label') ||
          e.getAttribute('alt') ||
          e.innerText ||
          e.textContent ||
          ''
        )
          .trim()
          .slice(0, 180)
      const safe = (e) =>
        !e.closest(privateSelector) && !e.querySelector(privateSelector)
      const items = els.flatMap((el, i) => {
        if (
          !safe(el) ||
          !el.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          }) ||
          !el.getClientRects().length ||
          getComputedStyle(el).visibility === 'hidden'
        )
          return []
        const b = el.getBoundingClientRect()
        return [
          {
            id: i + 1,
            role: withheld
              ? ['a', 'button', 'summary', 'img', 'svg'].includes(el.localName)
                ? el.localName
                : 'control'
              : el.getAttribute('role') || el.localName,
            label: withheld ? '[withheld]' : caption(el),
            visibleText: withheld ? undefined : el.innerText?.slice(0, 160),
            href: !withheld && el.localName === 'a' ? el.href : null,
            inView: b.bottom > 0 && b.top < innerHeight,
          },
        ]
      })
      const f = document.activeElement
      const states = Array.from(
        document.querySelectorAll(
          'details,dialog,[aria-expanded],[aria-selected],[aria-pressed],[aria-current],[role=dialog],[popover]',
        ),
      )
        .filter((e) => !e.closest(privateSelector))
        .slice(0, 500)
        .map((e) => [
          e.localName,
          e.hasAttribute('open'),
          e.matches(':popover-open'),
          e.getClientRects().length > 0,
          ...[
            'aria-expanded',
            'aria-selected',
            'aria-pressed',
            'aria-current',
          ].map((a) => e.getAttribute(a)),
        ])
      return {
        states,
        fontSize: getComputedStyle(document.body).fontSize,
        items,
        language:
          withheld &&
          !/^[a-z]{2,3}(-[a-zA-Z]{2,4})?$/.test(document.documentElement.lang)
            ? ''
            : document.documentElement.lang.slice(0, 24),
        focus:
          f && f !== document.body && safe(f)
            ? withheld
              ? 'Focused control'
              : caption(f)
            : '',
        scroll: Math.round(scrollY),
        height: document.documentElement.scrollHeight,
        checks: {
          overflow: document.documentElement.scrollWidth > innerWidth,
          imagesMissingAlt: document.querySelectorAll('img:not([alt])').length,
          missingLanguage: !document.documentElement.lang,
        },
      }
    },
    { els: controls, privateSelector: maskSelector, withheld },
  )
  for (const item of info.items)
    if (item.href)
      item.href = allowed(item.href)
        ? new URL(item.href).pathname + new URL(item.href).search
        : 'outside scope'
  // Ignore focus and scrolling. Only the digest of the UI structure is retained.
  const { states, fontSize, ...visible } = info
  const pageState = createHash('sha256')
    .update(
      JSON.stringify([
        fontSize,
        states,
        visible.items.map((i) => [i.role, i.label, i.href]),
      ]),
    )
    .digest('hex')

  return {
    elements: controls,
    visible: { ...visible, controlsTruncated: candidates.length > 250 },
    pageState,
  }
}

export async function resultVisible(page, label) {
  const matches = page.getByText(label, { exact: true })
  for (const match of await matches.all())
    if (await match.isVisible()) return true
  return false
}
