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
  workspaces: { id: string; name: string }[]
  projects: Profile[]
}
type Group = {
  id: string
  title: string
  phase: string
  members: { id: string }[]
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
          Proof history{' '}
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
export function Directory({
  c,
  home,
  installed,
  api,
  update,
  go,
}: {
  c: Catalog
  home: HomeData
  installed: boolean
  api: Call
  update: (c: Catalog) => void
  go: (k: string) => void
}) {
  const [kept, keep] = useState(() => keptForm(c))
  const [edit, setEdit] = useState(kept?.edit || ''),
    [status, say] = useState(''),
    [busy, lock] = useState(false)
  const allowed = [home.project, ...home.monitors]
  const unused = allowed.filter((k) => !owner(c, k))
  const [editRevision, revise] = useState(kept?.version ?? c.version)
  const p = c.projects.find((q) => q.id === edit)
  const w = c.workspaces.find((q) => q.id === edit)
  const [access, requestAccess] = useState<string>('')
  const [copied, markCopied] = useState(false)
  const [choice, choose] = useState(kept?.values.destination || '')
  const [storage, select] = useState('')
  const [proofs, show] = useState<
    { id: string; title: string; phase: string }[]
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
          show([
            ...g,
            ...r.investigations
              .filter(
                (i) => !g.some((a) => a.members.some((m) => m.id === i.id)),
              )
              .map((i) => ({ id: i.id, title: i.goal, phase: i.state })),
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
  function change(id: string) {
    // Opening a form focuses its name. Closing one returns to what opened it.
    moveFocus(() =>
      section.current?.querySelector<HTMLElement>(
        id ? '[name=name]' : '[data-focus="' + edit + '"]',
      ),
    )
    sessionStorage.removeItem(formKey)
    keep(null)
    revise(c.version)
    choose('')
    setEdit(id)
    select('')
    say('')
  }
  async function save(data: object, stay = false) {
    moveFocus()
    lock(true)
    try {
      const saved = await api<{ version: number }>('/reporting', {
        ...data,
        version: editRevision,
      })
      revise(saved.version)
      const fresh = await api<Catalog>('/reporting', { action: 'catalog' })
      update(fresh)
      const savedProject =
        'destination' in data && 'name' in data
          ? fresh.projects.find((q) =>
              p ? q.id === p.id : q.name === data.name,
            )
          : undefined
      if (!stay) change('')
      if (
        savedProject &&
        [tool.key, 'swarm'].includes(savedProject.destination)
      ) {
        requestAccess(savedProject.id)
        markCopied(false)
        say(
          'Preference saved. Check access below before preparing a submission.',
        )
      } else {
        requestAccess('')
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
  const destination = choice || p?.destination || 'local'
  const keys = p?.sources.map((s) => s.key) || []
  const missing = keys.filter((k) => !c.swarmProjects?.includes(k))
  const checked = c.projects.find((q) => q.id === access)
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
      <h2>Workspaces &amp; projects</h2>
      <p>
        Group apps by organization or keep them independent. Each project keeps
        its own proof history.
      </p>
      <p role="status">{status}</p>
      {!edit && checked && (
        <section className="connectionPanel" aria-label="Reporting access">
          <h3>
            {checked.name} · {channel}
          </h3>
          <p>
            These are the local settings for each proof source. Access at the
            destination is checked separately.
          </p>
          {checked.sources.map((q) => (
            <div className="connectionLine" key={q.key}>
              <b>{q.name || q.key}</b>
              <span>{destinations(q.key).join(', ') || 'Setup required'}</span>
            </div>
          ))}
          {((!swarm && c.staffError) || (swarm && c.swarmTargets === null)) && (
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
                Authorize these sources with your operator or CLI worker. Review
                the request before sharing it.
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
                update(await api<Catalog>('/reporting', { action: 'catalog' }))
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
          <button className="light" onClick={() => requestAccess('')}>
            Close setup
          </button>
        </section>
      )}
      {edit && editRevision !== c.version && (
        <p role="alert">
          The directory changed. Cancel and reopen before saving.
        </p>
      )}
      <fieldset disabled={busy}>
        {!edit ? (
          <>
            <div className="line">
              <button data-focus="project" onClick={() => change('project')}>
                New project
              </button>
              <button
                className="light"
                data-focus="workspace"
                onClick={() => change('workspace')}
              >
                New workspace
              </button>
            </div>
            {[...c.workspaces, { id: null, name: 'Individual projects' }].map(
              (w) => (
                <div key={w.id || 'none'} className="directoryGroup">
                  <div className="line">
                    <h3>{w.name}</h3>
                    {w.id && (
                      <button
                        className="light"
                        data-focus={w.id}
                        onClick={() => change(w.id!)}
                      >
                        Rename workspace
                      </button>
                    )}
                  </div>
                  {c.projects
                    .filter((q) => q.workspace === w.id)
                    .map((q) => {
                      const first = q.sources.find((s) =>
                        allowed.includes(s.key),
                      )
                      return (
                        <React.Fragment key={q.id}>
                          <div className="line">
                            <span>
                              <strong>{q.name}</strong>
                              {q.archived ? ' · Archived' : ''}
                              <br />
                              {routing(
                                c,
                                q.destination,
                                q.sources.map((s) => s.key),
                              )}
                              {!first && ' · Storage not connected'}
                            </span>
                            <div>
                              {!q.archived &&
                                ['swarm', tool.key].includes(q.destination) && (
                                  <button
                                    className="light"
                                    onClick={() => {
                                      requestAccess(q.id)
                                      markCopied(false)
                                      section.current?.scrollIntoView({
                                        block: 'start',
                                      })
                                    }}
                                  >
                                    Check access for {q.name}
                                  </button>
                                )}
                              {first && !q.archived && (
                                <button
                                  className="light"
                                  onClick={() => go(first.key)}
                                >
                                  Open
                                </button>
                              )}{' '}
                              <button
                                data-focus={q.id}
                                onClick={() => change(q.id)}
                              >
                                Manage {q.name}
                              </button>
                            </div>
                          </div>
                          {!first && !q.archived && (
                            <details open>
                              <summary>Connect storage for {q.name}</summary>
                              <StorageSetup
                                storage={q.sources[0].key}
                                home={home.project}
                                installed={installed}
                              />
                            </details>
                          )}
                        </React.Fragment>
                      )
                    })}
                </div>
              ),
            )}
            {unused.length > 0 && (
              <p>
                Unassigned storage · {unused.join(', ')}. Choose New project to
                label it.
              </p>
            )}
          </>
        ) : (
          <form
            key={edit}
            onChange={(e) => {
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
                  ? { action: 'workspace-save', id: w?.id, name }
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
                say(wrong[1])
                e.currentTarget
                  .querySelector<HTMLElement>('[name=' + wrong[0] + ']')
                  ?.focus()
              } else void save(data)
            }}
          >
            <label>
              {w || edit === 'workspace' ? 'Workspace name' : 'Project name'}
              <input
                name="name"
                required
                maxLength={80}
                defaultValue={value('name', w?.name || p?.name)}
              />
            </label>
            {!w && edit !== 'workspace' && (
              <>
                <label>
                  Workspace
                  <select
                    name="workspace"
                    defaultValue={value('workspace', p?.workspace || '')}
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
                <label>
                  Preferred reporting destination
                  <select
                    name="destination"
                    onChange={(e) => choose(e.target.value)}
                    defaultValue={value(
                      'destination',
                      p?.destination || 'local',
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
                        enable ticket submission, ask the workspace operator to
                        configure a private destination profile using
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
                          Saving Swarm sets your preference. Your findings stay
                          local until the repository is authorized.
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
                <label>
                  Authentication profile name only
                  <input
                    name="auth"
                    maxLength={120}
                    defaultValue={value('auth', p?.auth)}
                  />
                </label>
                <label>
                  Standing proof instructions
                  <textarea
                    name="instructions"
                    maxLength={1000}
                    defaultValue={value('instructions', p?.instructions)}
                  />
                </label>
                <details>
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
              </>
            )}
            <div className="line">
              <button>Save changes</button>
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
        {p && (
          <Connections
            key={'connections-' + p.id}
            project={p.id}
            sources={p.sources}
            c={c}
            allowed={allowed}
            api={api}
            update={update}
          />
        )}
        {p && (
          <div className="directoryGroup">
            <h3>Proof history</h3>
            {p.sources.map((s) => (
              <div key={s.key}>
                <p>
                  {s.name} · <code>{s.key}</code>
                </p>
                {allowed.includes(s.key) ? (
                  <button className="light" onClick={() => select(s.key)}>
                    Manage proofs in {s.name}
                  </button>
                ) : (
                  <StorageSetup
                    storage={s.key}
                    home={home.project}
                    installed={installed}
                  />
                )}
                {storage === s.key &&
                  proofs.map((a) => (
                    <div key={a.id} className="line">
                      <span>{a.title}</span>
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
    </section>
  )
}
