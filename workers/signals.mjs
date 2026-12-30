import { readFileSync } from 'node:fs'
const script = readFileSync(
  new URL(
    '../node_modules/web-vitals/dist/web-vitals.iife.js',
    import.meta.url,
  ),
  'utf8',
)

// No network, raw URLs, DOM content, identity fields or storage values.
export async function watchVitals(page) {
  await page.addInitScript({
    content:
      '(()=>{if(window!==top)return;' +
      script +
      '\n const v={}; Object.defineProperty(window,"__parlourVitals",{value:v}); for(const name of ["LCP","INP","CLS"])webVitals["on"+name](m=>{v[name]=m.value},{reportAllChanges:true})})()',
  })
}
export async function measurePage(page) {
  const values = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0]
    const entries = performance.getEntriesByType('resource')
    const all = (sel) => [...document.querySelectorAll(sel)]
    const shown = (el) => el.getClientRects().length > 0
    const headings = all('h1,h2,h3,h4,h5,h6')
      .filter(shown)
      .map((el) => Number(el.tagName[1]))
    const styles = new Set(
      all('button,[role=button]')
        .filter(shown)
        .slice(0, 200)
        .map((el) => {
          const s = getComputedStyle(el)
          return [
            s.fontSize,
            s.fontWeight,
            s.borderRadius,
            s.padding,
            s.backgroundColor,
            s.color,
          ].join('|')
        }),
    )
    const v = window.__parlourVitals ?? {}
    return {
      ttfbMs: nav?.responseStart || null,
      loadMs: nav?.loadEventEnd || null,
      lcpMs: v.LCP ?? null,
      inpMs: v.INP ?? null,
      cls: v.CLS ?? null,
      resources: entries.length,
      transferBytes:
        entries.reduce((n, e) => n + e.transferSize, nav?.transferSize || 0) ||
        null,
      largestImageBytes:
        entries
          .filter((e) => e.initiatorType === 'img')
          .reduce((n, e) => Math.max(n, e.transferSize), 0) || null,
      slowestRequestMs:
        entries.reduce((n, e) => Math.max(n, e.duration), 0) || null,
      overflowPx: Math.max(
        0,
        document.documentElement.scrollWidth - innerWidth,
      ),
      headingSkips: headings.filter((v, i) => i > 0 && v > headings[i - 1] + 1)
        .length,
      missingAlt: all('img:not([alt])').filter(shown).length,
      buttonStyles: styles.size,
      missingLanguage: Number(!document.documentElement.lang.trim()),
      missingTitle: Number(!document.title.trim()),
      missingDescription: Number(
        !document.querySelector('meta[name="description"]')?.content.trim(),
      ),
      missingCanonical: Number(
        !document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
      ),
      unlabelledFields: all('input,select,textarea').filter(
        (e) =>
          shown(e) &&
          !e.labels?.length &&
          !e.hasAttribute('aria-label') &&
          !e.hasAttribute('aria-labelledby'),
      ).length,
    }
  })
  const result = {}
  for (const name of [
    'ttfbMs',
    'loadMs',
    'lcpMs',
    'inpMs',
    'cls',
    'resources',
    'transferBytes',
    'largestImageBytes',
    'slowestRequestMs',
    'overflowPx',
    'headingSkips',
    'missingAlt',
    'buttonStyles',
    'missingLanguage',
    'missingTitle',
    'missingDescription',
    'missingCanonical',
    'unlabelledFields',
  ]) {
    const n = values?.[name]
    result[name] =
      Number.isFinite(n) && n >= 0 && n <= 1e12
        ? Math.round(n * 10000) / 10000
        : null
  }
  return result
}

// Caller supplies only text already cleared for local review. No source snippets in the result.
export function compareCopy(samples, { terms = [], avoid = [] } = {}) {
  const variants = new Map(),
    signals = []
  samples.forEach((text, index) => {
    const words =
      text.normalize('NFC').match(/[\p{L}\p{M}]+(?:[’'-][\p{L}\p{M}]+)*/gu) ??
      []
    const lower = words.map((w) => w.toLowerCase())
    const repeated = lower.filter((w, i) => i && w === lower[i - 1]).length
    const rules = avoid.flatMap((term, i) =>
      text.toLowerCase().includes(term.toLowerCase()) ? [i] : [],
    )
    signals.push({ index, repeated, rules })
    for (const [i, term] of terms.entries()) {
      const re = new RegExp(
        '(?<![\\p{L}\\p{N}])' + RegExp.escape(term) + '(?![\\p{L}\\p{N}])',
        'giu',
      )
      for (const match of text.matchAll(re)) {
        if (!variants.has(i)) variants.set(i, new Map())
        const forms = variants.get(i)
        if (!forms.has(match[0])) forms.set(match[0], new Set())
        forms.get(match[0]).add(index)
      }
    }
  })
  return {
    signals,
    caseDifferences: [...variants]
      .filter(([, f]) => f.size > 1)
      .map(([term, forms]) => ({
        term,
        sampleGroups: [...forms.values()].map((s) => [...s]),
      })),
  }
}
