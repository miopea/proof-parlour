import React, { useEffect, useRef, useState } from 'react'

type Screen =
  | 'tools'
  | 'settings'
  | 'inbox'
  | 'campaigns'
  | 'results'
  | 'help'
  | 'agents'
type Context = {
  project: string
  sandbox?: boolean
  workspaceId?: string
  installed?: boolean
}
const markup = /* shared markup */ ''
// A text check can open a passage draft. Keep this handoff in memory only.
let passageDraft: { workspace: string | undefined; quote: string } | undefined
function mount(
  root: ShadowRoot,
  signal: AbortSignal,
  screen: Screen,
  run?: string,
) {
  const host = root.host as HTMLElement
  const inactive = globalThis.document.createDocumentFragment()
  const document = {
    documentElement: host,
    get activeElement() {
      return root.activeElement ?? host
    },
    getElementById: (id: string) =>
      root.getElementById(id) || inactive.getElementById(id),
    querySelector: root.querySelector.bind(root),
    querySelectorAll: root.querySelectorAll.bind(root),
    createElement: globalThis.document.createElement.bind(globalThis.document),
    addEventListener: (event: string, fn: EventListener) =>
      globalThis.document.addEventListener(event, fn, { signal }),
  }
  const window = {
    addEventListener: (event: string, fn: EventListener) =>
      globalThis.addEventListener(event, fn, { signal }),
    getSelection: globalThis.getSelection.bind(globalThis),
    scrollTo: globalThis.scrollTo.bind(globalThis),
  }
  function setInterval(fn: () => void, ms: number) {
    const timer = globalThis.setInterval(fn, ms)
    signal.addEventListener('abort', () => clearInterval(timer), { once: true })
  }
  const fetch = (url: string, options: RequestInit) =>
    globalThis.fetch(url, { ...options, signal })
  /* shared controls */
  if (screen === 'tools') {
    root.getElementById('makeDraft')!.addEventListener('click', () => {
      if (location.hash === '#inbox')
        passageDraft = {
          workspace: host.dataset.workspace,
          quote: (document.getElementById('captureQuote') as HTMLTextAreaElement)
            .value,
        }
    })
  }
  if (screen === 'inbox' && passageDraft) {
    const draft = passageDraft
    passageDraft = undefined
    if (draft.workspace === host.dataset.workspace && draft.quote) {
      ;(root.getElementById('quickText') as HTMLTextAreaElement).value =
        draft.quote
      root.getElementById('makeDraft')!.click()
    }
  }
  // Keep only the requested controls in the live document. The common
  // controller still uses off-screen elements to track run state.
  for (const node of root.querySelectorAll(
    'header, #workspaceNav, #screenName, #activity, [data-view]',
  )) {
    if (node.getAttribute('data-view') !== screen) inactive.append(node)
  }
  if (screen === 'results') {
    inactive.append(root.getElementById('history')!.parentElement!)
    root.getElementById('exportSummary')!.querySelector('summary')!.textContent='Download a redacted text summary'
  }
  const body = root.querySelector('main')!
  const container = globalThis.document.createElement('div')
  container.append(...body.childNodes)
  body.replaceWith(container)
}

export function ProofPanel({
  screen,
  home,
  run,
  reportTab,
}: {
  screen: Screen
  home: Context
  run?: string
  reportTab?: "options" | "checks" | "review"
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [failed, fail] = useState(false)
  useEffect(() => {
    const host = ref.current!
    const surface = globalThis.document.createElement('div')
    host.append(surface)
    const root = surface.attachShadow({ mode: 'open' })
    Object.assign(surface.dataset, host.dataset)
    const controller = new AbortController()
    // Constant, bundled markup. Keep the controls' styles and IDs local.
    root.innerHTML = markup
    const style = globalThis.document.createElement('style')
    style.textContent = `
    :host{display:block;min-width:0;color:var(--ink);font:1rem/1.5 "Segoe UI",system-ui,sans-serif}
    header,#workspaceNav,#screenName,#activity,#preferences,#projectOptions>.bar,#scheduleTools,
    #practice,#startRun>h2,#monitor[data-phase=idle],.studioOnly{display:none!important}
    main{margin:0;padding:0;max-width:none;width:auto}
    #startRun .choices{display:block}
    #publication{border:0;padding:0}
    #publication>summary,#publication label:has(#pageMode),#totals,#runTime,#scope,#review,#claim{display:none!important}
    #startRun{margin-top:1rem}
    #startRun .choices>#publication{padding:0}
    #agentGuide .agentRoutes{display:none}
    #results #reportNav, #results #summaryJSON, #results #blocked, #results #excluded {display:none}
    #results #reportOptions, #results #report{margin-top:1rem}
    #startRun p{margin-block:.65rem}
    #projectOptions, #inbox, #helpDesk, #agentGuide, #utilities{margin-block:1rem}

    #agentGuide>#newGuide,#agentGuide>.agentRoutes{display:none}
    `
    root.append(style)
    try {
      mount(root, controller.signal, screen, run)
    } catch (error) {
      console.error(error)
      fail(true)
    }
    return () => {
      controller.abort()
      surface.remove()
    }
  }, [
    screen,
    home.project,
    home.workspaceId,
    home.installed,
    home.sandbox,
    run,
  ])
  return (
    <>
      <div
        ref={ref}
        data-panel={screen}
        data-workspace={home.workspaceId}
        data-sandbox={!!home.sandbox}
        data-local-project={home.installed ? home.project : undefined}
        data-selected-run={run}
        data-report-tab={reportTab}
      />
      {failed && (
        <p role="alert">
          Could not open these controls. Reload Studio to retry.
        </p>
      )}
    </>
  )
}
