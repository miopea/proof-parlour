// Call after inspecting the actual page. No image, path or session is stored here.
import { createHash } from 'node:crypto'
export async function captureCheck(
  page,
  check,
  observedBuild,
  viewport,
  language,
  { publicPage = false, mask = [], layoutOnly = false } = {},
) {
  const origin = new URL(page.url()).origin
  if (
    origin !== check.origin ||
    observedBuild !== check.build ||
    viewport !== check.viewport ||
    language !== check.language
  )
    throw Error('Wrong verification context')
  const size = page.viewportSize()
  if (!size) throw Error('Use a defined viewport')
  // A private capture cannot be un-sent from an agent transcript. Do not
  // return the pixels for signed-in sessions, even if a caller asks.
  const expose = publicPage && check.role === 'visitor'
  const bytes = await page.screenshot({
    type: 'png',
    ...(layoutOnly
      ? {
          style:
            '*,*::before,*::after{color:transparent!important;-webkit-text-fill-color:transparent!important;text-shadow:none!important;background-image:none!important;list-style-image:none!important} img,svg,picture,canvas,iframe,video,object,embed{visibility:hidden!important} *::before,*::after{content:none!important}',
        }
      : {}),
    animations: 'disabled',
    mask: [
      page.locator(
        '[data-private],[data-proof-private],input,textarea,select,[contenteditable],iframe,video,canvas',
      ),
      page.getByText(/\S+@\S+/),
      ...mask,
    ],
  })
  if (new URL(page.url()).origin !== origin)
    throw Error('Page changed during capture')
  const evidence = {
    attempt: check.attempt,
    origin,
    build: observedBuild,
    viewport,
    language,
    ...size,
    browser: page.context().browser()?.browserType().name() || 'playwright',
    captured: Date.now(),
    digest: createHash('sha256')
      .update(check.attempt)
      .update(bytes)
      .digest('hex'),
  }
  if (expose) return { evidence, bytes }
  bytes.fill(0)
  return { evidence }
}
