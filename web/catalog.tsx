import './settings.css'
import { Connections, type Integration } from './connections'
import { tasks, tool } from './tool'
import React, { useState, useEffect, useRef } from 'react'
import { useNextFocus } from './focus'
import { Copy } from './copy'
type Source = { key: string; name: string }
type Profile = {
  id: string
  name: string
  workspace: string | null
  domains: string[]
  repositories: string[]
  aliases: string[]
  environments: string[]
  auth: string
  destination: string
  instructions: string
  standards?: Record<string, string>
  sources: Source[]
  archived: boolean
  proofs: string[]
}
export type Catalog = {
  integrations?: Record<
    string,
    { issues: Integration; tasks: Integration; revision: string }
  >
  ticketProviders?: Record<
    string,
    {
      label?: string
      origin?: string
      count?: number
      codeOnly?: boolean
      credential?: boolean
      error?: boolean
    }
  >
  connections?: string[]
  staffSites?: Record<string, string>
  staffError?: boolean
  swarmTargets?: Record<string, string[]> | null
  swarmProjects?: string[] | null
  version: number
  workspaces: { id: string; name: string; defaultDestination?: string }[]
  projects: Profile[]
}
type Group = {
  id: string
  title: string
  phase: string
  members: { id: string; findings?: number }[]
}
type HomeData = {
  project: string
  monitors: string[]
  liveMonitors?: string[]
  assignments?: Group[]
  investigations: { id: string; goal: string; state: string }[]
}
type Call = <T>(path: string, payload?: unknown) => Promise<T>
export function showNames(c: Catalog | undefined, key: string) {
  const set = c?.integrations?.[key]
  tool.name =
    (set?.issues.provider === tool.key && set.issues.customName) || tool.base
  tasks.name =
    (set?.tasks.provider === 'swarm' && set.tasks.customName) || 'Swarm'
}
export function owner(c: Catalog | undefined, key: string) {
  return c?.projects.find((p) => p.sources.some((s) => s.key === key))
}
export function display(c: Catalog | undefined, key: string) {
  const p = owner(c, key),
    w = c?.workspaces.find((w) => w.id === p?.workspace)
  return p
    ? [
        w?.name,
        p.name,
        p.sources.length > 1 ? p.sources.find((s) => s.key === key)?.name : '',
      ]
        .filter(Boolean)
        .join(' / ')
    : key
}
export function visible<
  A extends Group,
  I extends { id: string; state: string },
>(groups: A[] | undefined, runs: I[], archive: string[]) {
  const hidden = new Set(archive)
  for (const a of groups || [])
    if (a.phase !== 'active' && hidden.has(a.id))
      for (const m of a.members) hidden.add(m.id)
  return {
    assignments: groups?.filter(
      (a) => a.phase === 'active' || !hidden.has(a.id),
    ),
    investigations: runs.filter(
      (i) => i.state === 'running' || !hidden.has(i.id),
    ),
  }
}
export function proofTarget(
  g: Group,
  available: Map<string, { state: string }>,
) {
  const evidence = g.members.filter((m) => available.has(m.id))
  const batch =
    evidence.find((m) => available.get(m.id)?.state === 'running') ||
    evidence.find((m) => m.findings) ||
    evidence[0]
  return batch?.id || 'scope:' + g.id
}
export function ProjectPicker({
  c,
  home,
  value,
  select,
  locked,
}: {
  c: Catalog
  home: HomeData
  value: string
  select: (s: string) => void
  locked: boolean
}) {
  const allowed = [home.project, ...home.monitors]
  const keys = allowed.filter(
    (k) =>
      !owner(c, k)?.archived || k === value || home.liveMonitors?.includes(k),
  )
  const projects = [...new Set(keys.map((k) => owner(c, k)?.id || k))]
  const p = owner(c, value)
  function sources(id: string) {
    return (
      c.projects
        .find((q) => q.id === id)
        ?.sources.filter((s) => keys.includes(s.key)) || [{ key: id, name: id }]
    )
  }
  function best(id: string) {
    const list = sources(id)
    return (list.find((s) => home.liveMonitors?.includes(s.key)) || list[0]).key
  }
  return (
    <div className="workspace catalogPicker">
      <label>
        Project{' '}
        <select
          disabled={locked}
          value={p?.id || value}
          onChange={(e) => select(best(e.target.value))}
        >
          {[...c.workspaces, { id: null, name: 'Individual projects' }].map(
            (w) => {
              const items = projects.filter(
                (id) =>
                  (c.projects.find((q) => q.id === id)?.workspace ?? null) ===
                  w.id,
              )
              return items.length ? (
                <optgroup label={w.name} key={w.id || 'none'}>
                  {items.map((id) => {
                    const q = c.projects.find((t) => t.id === id)
                    return (
                      <option key={id} value={id}>
                        {w.id ? w.name + ' / ' : ''}
                        {q?.name || id}
                        {q?.archived ? ' (archived)' : ''}
                        {home.liveMonitors?.includes(best(id)) ? ' · live' : ''}
                      </option>
                    )
                  })}
                </optgroup>
              ) : null
            },
          )}
        </select>
      </label>
      {p && sources(p.id).length > 1 && (
        <label>
          Source{' '}
          <select
            value={value}
            disabled={locked}
            onChange={(e) => select(e.target.value)}
          >
            {sources(p.id).map((s) => (
              <option key={s.key} value={s.key}>
                {s.name}
                {home.liveMonitors?.includes(s.key) ? ' · live' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}
// Entries typed into the open form, kept in this tab until saved or cancelled.
const formKey = 'studio-directory-form'
type KeptForm = {
  edit: string
  version: number
  values: Record<string, string>
}
function keptForm(c: Catalog): KeptForm | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(formKey) || 'null')
    const known = [
      'project',
      'workspace',
      ...[...c.projects, ...c.workspaces].map((q) => q.id),
    ]
    return kept && known.includes(kept.edit) ? kept : null
  } catch {
    return null
  }
}
const same = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase()
function validDomain(s: string) {
  try {
    const url = new URL(s.includes('://') ? s : 'https://' + s)
    return (
      /^https?:$/.test(url.protocol) &&
      !(url.username || url.password || url.search || url.hash) &&
      !/[\s\\]/.test(s)
    )
  } catch {
    return false
  }
}
function routing(c: Catalog, destination: string, keys: string[]) {
  if (destination === 'local') return 'Local review only'
  if (destination === 'jira') return 'Jira · Manual handoff'
  const swarm = destination === 'swarm'
  const routes = swarm ? c.swarmProjects : c.connections
  const label = swarm ? 'Swarm' : tool.base
  if (!routes) return label + ' · Setup unknown'
  const count = keys.filter((k) => routes.includes(k)).length
  return (
    label +
    ' · ' +
    (!count
      ? 'Setup required'
      : count === keys.length
        ? 'Configured'
        : count + ' of ' + keys.length + ' sources configured')
  )
}
export function SwarmSetup({
  name,
  keys,
  repos,
}: {
  name: string
  keys: string[]
  repos: string[]
}) {
  const [copied, set] = useState(false)
  const text =
    'Please authorize Proof Parlour to create unassigned Swarm drafts and read their progress for ' +
    name +
    ' only. Verify the repository ' +
    (repos.length === 1 ? repos[0] : 'with me') +
    ' and connect the project ' +
    keys.join(', ') +
    '. Verify access without submitting findings.'
  return (
    <details>
      <summary>Request Swarm access</summary>
      <p>
        Give this request to your Studio operator or CLI worker. They must
        authorize the repository before you can send drafts.
      </p>
      <p>{text}</p>
      <button
        type="button"
        className="light"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text)
            set(true)
          } catch {
            set(false)
          }
        }}
      >
        {copied ? 'Request copied' : 'Copy setup request'}
      </button>
    </details>
  )
}
// A saved project is only a name until its storage exists and this Studio may read it.
function StorageSetup({
  storage,
  home,
  installed,
}: {
  storage: string
  home: string
  installed: boolean
}) {
  if (!installed || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(storage))
    return (
      <p>
        This Studio cannot show the project yet. Connecting project storage
        needs the installed version of Proof Parlour.
      </p>
    )
  return (
    <div>
      <p>
        To finish, run this in a terminal on the computer running Studio. It
        creates the storage and lets everyone who can open this Studio view the
        project.
      </p>
      <Copy
        text={
          'proofparlour --project ' +
          storage +
          ' setup chromium && proofparlour --project ' +
          home +
          ' monitor-project ' +
          storage +
          ' on'
        }
      />
      <p>This page updates by itself when the command finishes.</p>
    </div>
  )
}
const sections = [
  'General',
  'Connections',
  'Storage',
  'Standards',
  'History',
  'Run defaults',
  'Rules',
  'Schedule',
]
const index = [
  [
    'General',
    'Project name, workspace, aliases, domains, repositories, environments and authentication profile',
  ],
  [
    'Connections',
    'Reporting destination, providers, display name, authorization and access checks',
  ],
  ['Storage', 'Connect storage, source keys and monitoring'],
  [
    'Standards',
    'Standing proof instructions, terminology, references, design, coverage and handoff',
  ],
  ['History', 'Open proofs, archive and restore'],
  ['Run defaults', 'Pages per journey, timeout, phone and desktop widths'],
  ['Rules', 'Run settings, YAML import and export'],
  ['Schedule', 'Schedule a sample or cancel future runs'],
  ['Workspace', 'New workspace, rename and defaults for new projects'],
  ['Application', 'Quiet mode, Percy and software updates'],
]
export function Directory({
  activeProject,
  panels,
  c,
  home,
  installed,
  api,
  update,
  go,
}: {
  activeProject?: string
  panels: Record<string, React.ReactNode>
  c: Catalog
  home: HomeData
  installed: boolean
  api: Call
  update: (c: Catalog) => void
  go: (k: string, target?: string) => void
}) {
  const active = owner(c, activeProject || home.project)
  const [kept, keep] = useState(() => keptForm(c))
  const entry = kept ? '' : location.hash
  const [area, areaTo] = useState(
    entry === '#settings/workspace'
      ? 'Workspace'
      : [
            '#settings/defaults',
            '#settings/rules',
            '#settings/schedule',
          ].includes(entry)
        ? 'Tools'
        : entry === '#settings/application'
          ? 'Application'
          : entry === '#settings/connections'
            ? 'Connections'
            : 'Projects',
  )
  const [tab, tabTo] = useState(
    entry === '#settings/history'
      ? 'History'
      : entry === '#settings/defaults'
        ? 'Run defaults'
        : entry === '#settings/rules'
          ? 'Rules'
          : entry === '#settings/schedule'
            ? 'Schedule'
            : entry === '#settings/connections'
              ? 'Connections'
              : 'General',
  )
  const [org, setOrg] = useState(
    active ? active.workspace || '' : c.workspaces[0]?.id || '',
  )
  const [search, filter] = useState('')
  const [archived, archive] = useState(false)
  const [query, find] = useState('')
  const [dirty, mark] = useState(false)
  const list = c.projects.filter(
    (q) => (q.workspace || '') === org && !!q.archived === archived,
  )
  const preset =
    c.workspaces.find((g) => g.id === org)?.defaultDestination || 'local'
  const [sourceToLink, pickSource] = useState('')
  const [edit, setEdit] = useState(
      kept?.edit ||
        ([
          '#settings/project',
          '#settings/history',
          '#settings/connections',
        ].includes(entry) &&
          active?.id) ||
        '',
    ),
    [status, say] = useState(''),
    [busy, lock] = useState(false)
  const allowed = [home.project, ...home.monitors]
  const unused = allowed.filter((k) => !owner(c, k))
  const [editRevision, revise] = useState(kept?.version ?? c.version)
  const p = c.projects.find((q) => q.id === edit)
  const w = c.workspaces.find((q) => q.id === edit)

  const [copied, markCopied] = useState(false)
  const [choice, choose] = useState(kept?.values.destination || '')
  const [storage, select] = useState(
    entry === '#settings/history' &&
      active &&
      allowed.includes(activeProject || home.project)
      ? activeProject || home.project
      : '',
  )
  useEffect(() => {
    if (tab === 'History' && p) {
      const keys = p.sources
        .map((s) => s.key)
        .filter((k) => allowed.includes(k))
      select(
        keys.find((k) => k === (activeProject || home.project)) ||
          keys[0] ||
          '',
      )
    }
  }, [tab, p?.id, activeProject, home.project])
  const [proofs, show] = useState<
    { id: string; title: string; phase: string; target: string }[]
  >([])
  useEffect(() => {
    let current = true
    show([])
    if (storage) {
      const fetchProofs =
        storage === home.project
          ? Promise.resolve(home)
          : api<HomeData>('/monitor/' + encodeURIComponent(storage))
      fetchProofs
        .then((r) => {
          if (!current) return
          const g = r.assignments || []
          const available = new Map(r.investigations.map((i) => [i.id, i]))
          show([
            ...g.map((a) => ({ ...a, target: proofTarget(a, available) })),
            ...r.investigations
              .filter(
                (i) => !g.some((a) => a.members.some((m) => m.id === i.id)),
              )
              .map((i) => ({
                id: i.id,
                title: i.goal,
                phase: i.state,
                target: i.id,
              })),
          ])
        })
        .catch(() => say('Could not load proof history.'))
    }
    return () => {
      current = false
    }
  }, [storage])
  const section = useRef<HTMLElement>(null)
  const moveFocus = useNextFocus(busy)
  function change(
    id: string,
    part = 'General',
    next = 'Projects',
    force = false,
  ) {
    if (
      !force &&
      (dirty || kept) &&
      !window.confirm('Discard unsaved project changes?')
    )
      return
    mark(false)
    pickSource('')
    areaTo(next)
    tabTo(part)
    markCopied(false)
    filter('')
    const target = c.projects.find((q) => q.id === id)
    if (target) setOrg(target.workspace || '')

    // Opening a form focuses its name. Closing one returns to what opened it.
    moveFocus(() =>
      section.current?.querySelector<HTMLElement>(
        id
          ? part === 'General'
            ? '[name=name]'
            : '#project-settings'
          : '[data-focus="' + edit + '"]',
      ),
    )
    sessionStorage.removeItem(formKey)
    keep(null)
    revise(c.version)
    choose(id === 'project' ? preset : '')
    setEdit(id)
    select('')
    say('')
  }
  async function save(data: object, stay = false) {
    moveFocus()
    lock(true)
    try {
      const saved = await api<{ version: number; id: string }>('/reporting', {
        ...data,
        version: editRevision,
      })
      revise(saved.version)
      const fresh = await api<Catalog>('/reporting', { action: 'catalog' })
      update(fresh)
      const savedProject =
        'destination' in data && 'name' in data
          ? fresh.projects.find((q) => q.id === saved.id)
          : undefined
      if (!stay) {
        const target = savedProject
        if (target) setOrg(target.workspace || '')
        else if ('name' in data) {
          const group = fresh.workspaces.find((x) => x.name === data.name)
          if (group) setOrg(group.id)
        }
        const setup =
          target && !p && !target.sources.some((s) => allowed.includes(s.key))
        change(
          target &&
            (setup ||
              tab === 'Connections' ||
              (!p && target.destination !== 'local'))
            ? target.id
            : '',
          setup ? 'Storage' : 'Connections',
          'Projects',
          true,
        )
        if ('archived' in data) archive(false)
        revise(fresh.version)
      }
      if (
        savedProject &&
        savedProject.sources.some((s) => allowed.includes(s.key)) &&
        (tab === 'Connections' || !p) &&
        [tool.key, 'swarm'].includes(savedProject.destination)
      ) {
        markCopied(false)
        say('Destination saved. Review access for each source below.')
      } else {
        say('Saved locally. Access and existing reports are unchanged.')
      }
    } catch {
      say(
        'Could not save. Your entries are still in the form. Check them for private details, or check that Studio is running, then retry.',
      )
      // Shows the notice below if someone else changed the directory.
      await api<Catalog>('/reporting', { action: 'catalog' })
        .then(update)
        .catch(() => {})
    } finally {
      lock(false)
    }
  }
  // Name the entry to correct before asking Studio to save.
  function problem(data: {
    name: string
    workspace?: string | null
    domains?: string[]
    repositories?: string[]
  }): [string, string] | undefined {
    if (!data.domains)
      return c.workspaces.some((q) => q.id !== w?.id && same(q.name, data.name))
        ? ['name', 'Another workspace is already named ' + data.name + '.']
        : undefined
    if (
      c.projects.some(
        (q) =>
          q.id !== p?.id &&
          q.workspace === data.workspace &&
          same(q.name, data.name),
      )
    )
      return [
        'name',
        'Another project here is already named ' + data.name + '.',
      ]
    const domain = data.domains.find((d) => !validDomain(d))
    if (domain)
      return [
        'domains',
        'Domains: “' +
          domain +
          '” is not valid. Use a hostname such as example.org or example.org/help.',
      ]
    const repository = data.repositories?.find((q) =>
      /[?#]|:\/\/[^/ ]+@/.test(q),
    )
    if (repository)
      return [
        'repositories',
        'Repositories: use a repository name without credentials, ? or #.',
      ]
  }
  const destination = choice || p?.destination || preset
  const keys = p?.sources.map((s) => s.key) || []
  const missing = keys.filter((k) => !c.swarmProjects?.includes(k))
  const checked =
    p &&
    tab === 'Connections' &&
    destination === p.destination &&
    ['swarm', tool.key].includes(p.destination)
      ? p
      : undefined
  const swarm = checked?.destination === 'swarm'
  const channel = swarm ? 'Swarm' : tool.base
  function destinations(k: string) {
    return swarm
      ? c.swarmTargets?.[k] || []
      : c.staffSites?.[k]
        ? [c.staffSites[k]]
        : []
  }
  const unavailable =
    checked?.sources.filter((q) => !destinations(q.key).length) || []
  const setupText = checked
    ? 'Review and authorize ' +
      channel +
      ' for ' +
      checked.name +
      ' only. Verify ' +
      (swarm
        ? 'the repository ' +
          (checked.repositories.join(', ') || 'with me') +
          ' and permission to create unassigned drafts and read their progress'
        : 'the reporting account, intended site and environment ' +
          checked.domains.join(', ')) +
      '. Configure only the approved proof sources ' +
      unavailable.map((q) => q.key).join(', ') +
      '. Check access without filing anything.'
    : ''
  const value = (key: string, saved?: string) => kept?.values[key] ?? saved
  return (
    <section ref={section} className="panel directory">
      <div className="scopeNote">
        {p
          ? 'Project settings · ' +
            (c.workspaces.find((g) => g.id === p.workspace)?.name ||
              'Individual projects')
          : w
            ? 'Workspace settings · ' + w.name
            : edit === 'workspace'
              ? 'Workspace setup'
              : edit
                ? 'Project setup'
                : area === 'Application'
                  ? 'Application settings · Applies to all projects'
                  : area === 'Workspace'
                    ? 'Workspace defaults · ' +
                      (c.workspaces.find((g) => g.id === org)?.name ||
                        'Individual projects') +
                      ' · For new projects'
                    : area === 'Tools'
                      ? 'Project settings · ' +
                        display(c, activeProject || home.project)
                      : area === 'Find a setting'
                        ? 'Search all settings'
                        : area === 'Connections'
                          ? 'Connections · Choose a project'
                          : 'Project directory · Choose a project to change its settings'}
      </div>
      <div className="line">
        <h2 id="project-settings" tabIndex={-1}>
          {p
            ? p.name
            : w
              ? 'Workspace settings'
              : edit === 'workspace'
                ? 'New workspace'
                : edit
                  ? 'New project'
                  : area === 'Tools'
                    ? tab
                    : area}
        </h2>
        {edit && (
          <button className="light" disabled={busy} onClick={() => change('')}>
            ‹ Projects
          </button>
        )}
        <button
          className="light"
          onClick={() => {
            find('')
            change('', 'General', 'Find a setting')
          }}
        >
          Find a setting
        </button>
      </div>
      {!edit && area !== 'Application' && (
        <div className="configTabs">
          {['Projects', 'Connections', 'Workspace'].map((t) => (
            <button
              key={t}
              aria-pressed={area === t}
              onClick={() => {
                archive(false)
                change('', 'General', t)
              }}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      {p && (
        <>
          <label>
            Switch project
            <select value={p.id} onChange={(e) => change(e.target.value, tab)}>
              {c.projects
                .filter((q) => !q.archived || q.id === p.id)
                .map((q) => (
                  <option key={q.id} value={q.id}>
                    {c.workspaces.find((g) => g.id === q.workspace)?.name ||
                      'Individual projects'}{' '}
                    / {q.name}
                  </option>
                ))}
            </select>
          </label>
          <div className="configTabs">
            {sections.map((t) => (
              <button
                key={t}
                aria-pressed={t === tab}
                disabled={busy}
                onClick={() => {
                  tabTo(t)
                  say('')
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </>
      )}
      {p && p.id === active?.id && tab === 'General' && (
        <p>
          <a href="#agents">Agent setup for {p.name}</a>
        </p>
      )}
      <p role="status">{status}</p>
      {p && tab === 'Connections' && (
        <p>
          Choose where new reports go. Save a change here before setting up the
          provider or checking access. Nothing is sent.
        </p>
      )}
      {edit && editRevision !== c.version && (
        <p role="alert">
          The directory changed. Cancel and reopen before saving.
        </p>
      )}
      <fieldset disabled={busy}>
        {!edit ? (
          <>
            {area === 'Find a setting' && (
              <>
                <label>
                  Search settings
                  <input
                    type="search"
                    value={query}
                    placeholder="Try storage, access or YAML"
                    onChange={(e) => find(e.target.value)}
                  />
                </label>
                {index
                  .filter((r) =>
                    r.join(' ').toLowerCase().includes(query.toLowerCase()),
                  )
                  .map(([name, desc]) => (
                    <div className="settingRow" key={name}>
                      <button
                        className="light"
                        onClick={() => {
                          if (!sections.includes(name))
                            change('', 'General', name)
                          else if (name in panels) change('', name, 'Tools')
                          else if (active) change(active.id, name)
                          else if (name === 'General') change('project')
                          else {
                            change('')
                            say(
                              'Choose or create a project to edit ' +
                                name +
                                '.',
                            )
                          }
                        }}
                      >
                        {name}
                      </button>
                      <span>{desc}</span>
                    </div>
                  ))}
                {!index.some((r) =>
                  r.join(' ').toLowerCase().includes(query.toLowerCase()),
                ) && <p>No settings match. Try “project” or “access”.</p>}
              </>
            )}
            {['Projects', 'Connections', 'Workspace'].includes(area) && (
              <>
                <div className="configTools">
                  <label>
                    Workspace
                    <select
                      value={org}
                      onChange={(e) => {
                        setOrg(e.target.value)
                        filter('')
                        archive(false)
                      }}
                    >
                      {c.workspaces.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                        </option>
                      ))}
                      <option value="">Individual projects</option>
                    </select>
                  </label>
                  <button
                    className="light"
                    data-focus="workspace"
                    onClick={() => change('workspace')}
                  >
                    New workspace
                  </button>
                  {area === 'Workspace' && org && (
                    <button data-focus={org} onClick={() => change(org)}>
                      Rename workspace
                    </button>
                  )}
                  {area !== 'Workspace' && (
                    <button
                      data-focus="project"
                      onClick={() => change('project')}
                    >
                      New project
                    </button>
                  )}
                </div>
                {area === 'Workspace' ? (
                  <>
                    <h3>
                      New projects · {routing(c, preset, []).split(' · ')[0]}
                    </h3>
                    {org ? (
                      <button className="light" onClick={() => change(org)}>
                        Edit default destination
                      </button>
                    ) : (
                      <p>Choose a named workspace to set a default.</p>
                    )}
                    <p>
                      This preselects a destination when you create a project.
                      Each project still requires its own access.
                    </p>
                  </>
                ) : (
                  <>
                    <div className="configTools">
                      <input
                        type="search"
                        aria-label="Find a project"
                        placeholder="Find a project"
                        value={search}
                        onChange={(e) => filter(e.target.value)}
                      />
                      <button
                        className="light"
                        onClick={() => archive(!archived)}
                      >
                        {archived ? 'Active projects' : 'Archived projects'}
                      </button>
                    </div>
                    <div className="projectGrid legendRow">
                      <span>Project</span>
                      <span>Reports go to</span>
                      <span>Access</span>
                      <span>Next action</span>
                    </div>
                    {list
                      .filter((q) =>
                        q.name.toLowerCase().includes(search.toLowerCase()),
                      )
                      .map((q) => {
                        const connected = q.sources.some((s) =>
                          allowed.includes(s.key),
                        )
                        const [label, state] = routing(
                          c,
                          q.destination,
                          q.sources.map((s) => s.key),
                        ).split(' · ')
                        const needs =
                          state &&
                          state !== 'Configured' &&
                          q.destination !== 'jira'
                        const part = archived
                          ? 'History'
                          : !connected
                            ? 'Storage'
                            : needs || area === 'Connections'
                              ? 'Connections'
                              : 'General'
                        return (
                          <div className="projectGrid" key={q.id}>
                            <button
                              className="projectLink"
                              data-focus={q.id}
                              aria-label={'Manage ' + q.name}
                              onClick={() => change(q.id)}
                            >
                              {q.name}
                            </button>
                            <span>{label}</span>
                            <span>
                              <small
                                className={
                                  needs || !connected ? 'needsSetup' : ''
                                }
                              >
                                {!connected
                                  ? 'Storage not connected'
                                  : state || 'Local only'}
                              </small>
                            </span>
                            <button
                              className="light"
                              onClick={() => change(q.id, part)}
                            >
                              {archived
                                ? 'Restore options'
                                : !connected
                                  ? 'Connect storage'
                                  : needs
                                    ? state.startsWith('Setup')
                                      ? 'Set up connection'
                                      : 'Finish setup'
                                    : area === 'Connections'
                                      ? 'Check access'
                                      : 'Manage'}
                            </button>
                          </div>
                        )
                      })}
                    {!list.some((q) =>
                      q.name.toLowerCase().includes(search.toLowerCase()),
                    ) && <p>No matching projects in this workspace.</p>}
                  </>
                )}
              </>
            )}
            {area === 'Projects' && (
              <div className="configTabs">
                {Object.keys(panels)
                  .filter((t) => t !== 'Application')
                  .map((t) => (
                    <button key={t} onClick={() => change('', t, 'Tools')}>
                      {t}
                    </button>
                  ))}
              </div>
            )}
            {area === 'Projects' && unused.length > 0 && (
              <p>
                Unassigned storage · {unused.join(', ')}. Choose New project to
                label it.
              </p>
            )}
          </>
        ) : (
          <form
            key={edit}
            hidden={
              !!p && !['General', 'Connections', 'Standards'].includes(tab)
            }
            onChange={(e) => {
              mark(true)
              const values = Object.fromEntries(
                [...new FormData(e.currentTarget)].map(([k, v]) => [
                  k,
                  String(v),
                ]),
              )
              try {
                sessionStorage.setItem(
                  formKey,
                  JSON.stringify({ edit, version: editRevision, values }),
                )
              } catch {}
            }}
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const field = (key: string) => String(form.get(key) || '').trim()
              const values = (key: string) =>
                field(key)
                  .split(/[,\n]/)
                  .map((s) => s.trim())
                  .filter(Boolean)
              const name = field('name')
              const data =
                w || edit === 'workspace'
                  ? {
                      action: 'workspace-save',
                      id: w?.id,
                      name,
                      defaultDestination: field('defaultDestination'),
                    }
                  : {
                      action: 'project-save',
                      id: p?.id,
                      name,
                      workspace: field('workspace') || null,
                      source: field('source') || undefined,
                      domains: values('domains'),
                      repositories: values('repositories'),
                      environments: values('environments'),
                      aliases: values('aliases'),
                      destination: field('destination'),
                      auth: field('auth'),
                      instructions: field('instructions'),
                      standards: Object.fromEntries(
                        [
                          'editorial',
                          'references',
                          'design',
                          'coverage',
                          'delivery',
                        ].map((k) => [k, field(k)]),
                      ),
                    }
              const wrong = problem(data)
              if (wrong) {
                if (p) tabTo('General')
                say(wrong[1])
                e.currentTarget
                  .querySelector<HTMLElement>('[name=' + wrong[0] + ']')
                  ?.focus()
              } else void save(data)
            }}
          >
            <div className="fieldsGroup" hidden={!!p && tab !== 'General'}>
              <label>
                {w || edit === 'workspace' ? 'Workspace name' : 'Project name'}
                <input
                  name="name"
                  required
                  maxLength={80}
                  defaultValue={value('name', w?.name || p?.name)}
                />
              </label>
            </div>
            {(w || edit === 'workspace') && (
              <label>
                Default destination for new projects
                <select
                  name="defaultDestination"
                  defaultValue={value(
                    'defaultDestination',
                    w?.defaultDestination || 'local',
                  )}
                >
                  <option value="local">Local</option>
                  <option value={tool.key}>{tool.base}</option>
                  <option value="swarm">Swarm</option>
                  <option value="jira">Jira</option>
                </select>
                <small>Existing projects and credentials stay unchanged.</small>
              </label>
            )}
            {!w && edit !== 'workspace' && (
              <>
                <div className="fieldsGroup" hidden={!!p && tab !== 'General'}>
                  <label>
                    Workspace
                    <select
                      name="workspace"
                      onChange={(e) => {
                        if (!p) {
                          const next =
                            c.workspaces.find((g) => g.id === e.target.value)
                              ?.defaultDestination || 'local'
                          choose(next)
                          const field =
                            e.target.form?.elements.namedItem('destination')
                          if (field instanceof HTMLSelectElement)
                            field.value = next
                        }
                      }}
                      defaultValue={value(
                        'workspace',
                        p ? p.workspace || '' : org,
                      )}
                    >
                      <option value="">Individual projects</option>
                      {c.workspaces.map((q) => (
                        <option value={q.id} key={q.id}>
                          {q.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {!p && (
                    <label>
                      Proof storage
                      <select name="source" defaultValue={value('source', '')}>
                        <option value="">
                          New isolated storage · setup in CLI
                        </option>
                        {unused.map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <p>
                    Separate multiple entries with commas. Use hostnames with
                    optional path prefixes and repository names without
                    credentials.
                  </p>
                  <div className="columns">
                    {(
                      [
                        'domains',
                        'repositories',
                        'aliases',
                        'environments',
                      ] as const
                    ).map((k) => (
                      <label key={k}>
                        {k[0].toUpperCase() + k.slice(1)}
                        <input
                          name={k}
                          defaultValue={value(k, p?.[k].join(', '))}
                        />
                      </label>
                    ))}
                  </div>
                </div>
                <div
                  className="fieldsGroup"
                  hidden={!!p && tab !== 'Connections'}
                >
                  <label>
                    Preferred reporting destination
                    <select
                      name="destination"
                      onChange={(e) => choose(e.target.value)}
                      defaultValue={value(
                        'destination',
                        p?.destination || preset,
                      )}
                    >
                      <option value="local">Local</option>
                      <option value={tool.key}>{tool.base}</option>
                      <option value="swarm">Swarm</option>
                      <option value="jira">Jira</option>
                    </select>
                  </label>
                  <div role="status">
                    <strong>{routing(c, destination, keys)}</strong>
                    {destination === 'local' && (
                      <details>
                        <summary>Integrations · GitHub Issues and HTTP</summary>
                        <p>
                          Markdown and JSON exports are available locally. To
                          enable ticket submission, ask the workspace operator
                          to configure a private destination profile using
                          INTEGRATIONS.md. Keep credentials outside Studio.
                        </p>
                        {keys.map((key) => {
                          const p = c.ticketProviders?.[key]
                          return (
                            <p key={key}>
                              <strong>{key}</strong> ·{' '}
                              {!p
                                ? 'Local export only'
                                : p.error
                                  ? 'Check private profile'
                                  : p.label +
                                    ' · ' +
                                    p.origin +
                                    ' · ' +
                                    p.count +
                                    ' approved passes · ' +
                                    (p.codeOnly
                                      ? 'Browser and code'
                                      : 'Browser only') +
                                    ' · ' +
                                    (p.credential
                                      ? 'Token file present'
                                      : 'Token file missing')}
                            </p>
                          )
                        })}
                      </details>
                    )}
                    {destination === tool.key &&
                      (!keys.length ||
                        keys.some((k) => !c.connections?.includes(k))) && (
                        <p>
                          Ask your Proof Parlour worker to check {tool.base}{' '}
                          access for {p?.name || 'this project'} and confirm the
                          site and environment. Saving a preference leaves all
                          reports local.
                        </p>
                      )}
                    {destination === 'swarm' &&
                      (missing.length || !keys.length ? (
                        <>
                          <p>
                            Saving Swarm sets your preference. Your findings
                            stay local until the repository is authorized.
                          </p>
                          {p && (
                            <SwarmSetup
                              name={p.name}
                              keys={missing}
                              repos={p.repositories}
                            />
                          )}
                        </>
                      ) : (
                        <p>
                          Review drafts in Review. Sending requires separate
                          confirmation.
                        </p>
                      ))}
                  </div>
                </div>
                <div hidden={!!p && tab !== 'General'}>
                  <label>
                    Authentication profile name only
                    <input
                      name="auth"
                      maxLength={120}
                      defaultValue={value('auth', p?.auth)}
                    />
                  </label>
                </div>
                <div
                  className="fieldsGroup"
                  hidden={!!p && tab !== 'Standards'}
                >
                  <label>
                    Standing proof instructions
                    <textarea
                      name="instructions"
                      maxLength={1000}
                      defaultValue={value('instructions', p?.instructions)}
                    />
                  </label>
                  <details open={!!p}>
                    <summary>Project standards and handoff</summary>
                    {Object.entries({
                      editorial: 'House style and terminology',
                      references: 'Approved editions and sources',
                      design: 'Prototype and design constraints',
                      coverage: 'Languages, devices and sampling',
                      delivery: 'Instructions for fix owners',
                    }).map(([key, label]) => (
                      <label key={key}>
                        {label}
                        <textarea
                          name={key}
                          maxLength={1000}
                          defaultValue={value(key, p?.standards?.[key])}
                        />
                      </label>
                    ))}
                  </details>
                  <p>
                    Visible to Studio users. Never enter secrets. These defaults
                    grant no access and never send reports.
                  </p>
                </div>
              </>
            )}
            <div className="line">
              <button>Save changes</button>
              {dirty && p && (
                <small>
                  Includes edits to General, Standards and the preferred
                  destination.
                </small>
              )}
              <button
                type="button"
                className="light"
                onClick={() => change('')}
              >
                Cancel
              </button>
            </div>
          </form>
        )}
        {checked && (
          <section className="connectionPanel" aria-label="Reporting access">
            <h3>
              Access · {checked.name} · {channel}
            </h3>
            <p>
              These are the local settings for each proof source. Access at the
              destination is checked separately.
            </p>
            {checked.sources.map((q) => (
              <div className="connectionLine" key={q.key}>
                <b>{q.name || q.key}</b>
                <span>
                  {destinations(q.key).join(', ') || 'Setup required'}
                </span>
              </div>
            ))}
            {((!swarm && c.staffError) ||
              (swarm && c.swarmTargets === null)) && (
              <p role="alert">
                Check the integration settings and file permissions with the
                operator.
              </p>
            )}
            {!checked.sources.length ? (
              <p>Attach a proof source before requesting access.</p>
            ) : unavailable.length ? (
              <>
                <p>
                  Authorize these sources with your operator or CLI worker.
                  Review the request before sharing it.
                </p>
                <blockquote>{setupText}</blockquote>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(setupText)
                      markCopied(true)
                    } catch {
                      say('Select and copy the request above.')
                    }
                  }}
                >
                  {copied
                    ? 'Copied · paste into your worker'
                    : 'Copy authorization request'}
                </button>
              </>
            ) : (
              <p>
                All sources are configured. Review the destination and selection
                before sending.
              </p>
            )}
            <button
              className="light"
              disabled={busy}
              onClick={async () => {
                lock(true)
                try {
                  update(
                    await api<Catalog>('/reporting', { action: 'catalog' }),
                  )
                  markCopied(false)
                  say('Local settings checked. Nothing sent.')
                } catch {
                  say('Could not check local settings. Try again.')
                } finally {
                  lock(false)
                }
              }}
            >
              Recheck access
            </button>
          </section>
        )}
        {p && tab === 'Connections' && destination !== p.destination && (
          <p role="status">
            Save the destination above to review its access. Your existing
            connection is unchanged.
          </p>
        )}
        {p && (
          <div hidden={tab !== 'Connections' || destination !== p.destination}>
            <Connections
              key={'connections-' + p.id}
              project={p.id}
              sources={p.sources}
              c={c}
              allowed={allowed}
              api={api}
              update={update}
            />
          </div>
        )}
        {p && tab === 'Storage' && (
          <div className="directoryGroup">
            <h3>Proof storage</h3>
            {!p.archived && unused.length > 0 && (
              <>
                <label>
                  Link unassigned storage
                  <select
                    value={sourceToLink}
                    onChange={(e) => pickSource(e.target.value)}
                  >
                    <option value="">Choose a source</option>
                    {unused.map((key) => (
                      <option key={key}>{key}</option>
                    ))}
                  </select>
                </label>
                {unused.includes(sourceToLink) && (
                  <>
                    <p>
                      Linking requires your CLI worker. Review this request
                      before sharing it.
                    </p>
                    <Copy
                      text={
                        'Verify that the unassigned source ' +
                        sourceToLink +
                        ' belongs to project ' +
                        p.id +
                        '. With my confirmation use project-link to attach it. Keep existing permissions and reports unchanged.'
                      }
                    />
                  </>
                )}
              </>
            )}
            {!p.sources.some((s) => allowed.includes(s.key)) && (
              <p>Storage not connected</p>
            )}
            {p.sources.map((s) => (
              <div key={s.key}>
                <strong>{s.name}</strong> · <code>{s.key}</code>
                {allowed.includes(s.key) ? (
                  <div className="configTools">
                    <span>
                      {home.project === s.key
                        ? 'Active storage'
                        : 'Monitored storage'}
                    </span>
                    <button type="button" onClick={() => go(s.key)}>
                      Open proofs
                    </button>
                    <button
                      type="button"
                      className="light"
                      onClick={() => tabTo('Connections')}
                    >
                      Set up connection
                    </button>
                  </div>
                ) : (
                  <StorageSetup
                    storage={s.key}
                    home={home.project}
                    installed={installed}
                  />
                )}
              </div>
            ))}
          </div>
        )}
        {p && tab === 'History' && (
          <div className="directoryGroup">
            <h3>Proof history</h3>
            {p.sources.map((s) => (
              <div key={s.key}>
                <p>
                  {s.name} · <code>{s.key}</code>
                </p>
                {allowed.includes(s.key) ? (
                  <div className="configTools">
                    <button onClick={() => go(s.key)}>Open proofs</button>
                    {storage !== s.key && (
                      <button className="light" onClick={() => select(s.key)}>
                        Manage proofs in {s.name}
                      </button>
                    )}
                  </div>
                ) : (
                  <StorageSetup
                    storage={s.key}
                    home={home.project}
                    installed={installed}
                  />
                )}
                {storage === s.key &&
                  proofs.map((a) => (
                    <div key={a.id} className="line historyItem">
                      <span>
                        {a.title}
                        {p.proofs.includes(a.id) ? ' · Archived' : ''}
                      </span>
                      {!p.proofs.includes(a.id) && (
                        <button onClick={() => go(s.key, a.target)}>
                          Open proof
                        </button>
                      )}
                      <button
                        className="light"
                        disabled={['active', 'running'].includes(a.phase)}
                        onClick={() =>
                          save(
                            {
                              action: 'proof-archive',
                              proof: a.id,
                              id: p.id,
                              archived: !p.proofs.includes(a.id),
                            },
                            true,
                          )
                        }
                      >
                        {p.proofs.includes(a.id)
                          ? 'Restore proof'
                          : 'Archive proof'}
                      </button>
                    </div>
                  ))}
              </div>
            ))}
            <p>
              Archiving hides history from normal views. It keeps evidence,
              receipts and permissions intact.
            </p>
            <button
              disabled={dirty || !!kept}
              className="light"
              onClick={() =>
                save({
                  action: 'project-archive',
                  id: p.id,
                  archived: !p.archived,
                })
              }
            >
              {p.archived ? 'Restore project' : 'Archive project'}
            </button>
          </div>
        )}
      </fieldset>
      {!edit && area === 'Application' && panels.Application}
      {(p || area === 'Tools') && tab in panels && (
        <div>
          {(
            p
              ? !p.sources.some((s) => s.key === home.project)
              : activeProject && activeProject !== home.project
          ) ? (
            <div className="panel">
              <h3>Open this project’s Studio</h3>
              <p>
                This Studio manages run settings for {display(c, home.project)}.
                To change {tab.toLowerCase()} for another project, run its
                command in a terminal and open the address it prints.
              </p>
              {(p ? p.sources.map((s) => s.key) : [activeProject!])
                .filter((k) => allowed.includes(k))
                .map((k) => (
                  <Copy
                    key={k}
                    text={'proofparlour --project ' + k + ' studio --port 4381'}
                  />
                ))}
            </div>
          ) : (
            <>
              <p>
                Active storage · {display(c, home.project)} ·{' '}
                <code>{home.project}</code>
              </p>
              {panels[tab]}
            </>
          )}
        </div>
      )}
    </section>
  )
}
