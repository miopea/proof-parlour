import React, { useState } from 'react'
import type { Catalog } from './catalog'
import { tool } from './tool'
export type Integration = {
  category: string
  automatic: boolean
  found: boolean
  enabled: boolean
  connected?: boolean
  provider: string
  name: string
  customName: string
  providers: { id: string; name: string }[]
  destination?: string
  credential?: string
  problem?: string
}
type Kind = 'issues' | 'tasks'
type Call = <T>(path: string, payload?: unknown) => Promise<T>
const purpose = {
  issues: 'Report findings where people who run the site track problems.',
  tasks: 'Turn findings into work for the team that fixes them.',
}
function Connection({
  kind,
  state,
  busy,
  save,
  reset,
}: {
  kind: Kind
  state: Integration
  busy: boolean
  save: (values: object) => void
  reset: () => void
}) {
  const [enabled, turn] = useState(state.enabled)
  const [provider, choose] = useState(state.provider || state.providers[0].id)
  const [name, rename] = useState(state.customName)
  return (
    <fieldset className="connectionChoice" disabled={busy}>
      <legend>{state.category}</legend>
      <p>{purpose[kind]}</p>
      <label className="connectionSwitch">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => turn(e.target.checked)}
        />{' '}
        Use {state.category} in this project
      </label>
      <label>
        {state.category} provider
        <select value={provider} onChange={(e) => choose(e.target.value)}>
          {state.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {state.category} display name · optional
        <input
          value={name}
          maxLength={40}
          placeholder={
            provider === tool.key
              ? tool.base
              : state.providers.find((p) => p.id === provider)?.name
          }
          onChange={(e) => rename(e.target.value)}
        />
      </label>
      <div>
        <button
          type="button"
          onClick={() =>
            save({
              enabled,
              provider,
              ...(name.trim() ? { name: name.trim() } : {}),
            })
          }
        >
          Save {state.category}
        </button>{' '}
        {!state.automatic && (
          <button type="button" className="light" onClick={reset}>
            Use the default for {state.category}
          </button>
        )}
      </div>
    </fieldset>
  )
}
export function Connections({
  project,
  sources,
  c,
  allowed,
  api,
  update,
}: {
  project: string
  sources: { key: string; name: string }[]
  c: Catalog
  allowed: string[]
  api: Call
  update: (c: Catalog) => void
}) {
  const [busy, lock] = useState(false)
  const [message, say] = useState('')
  const [checks, record] = useState<Record<string, string>>({})
  const visible = sources.filter((s) => c.integrations?.[s.key])
  // Every workspace of a project follows the same choice, so the first one speaks for all.
  const first = c.integrations?.[sources[0]?.key]
  async function run(work: () => Promise<string>) {
    lock(true)
    say('')
    try {
      say(await work())
    } catch (e) {
      const { reason } = e as { reason?: string }
      say(
        reason ||
          'Could not finish. Reload Settings and check the current values.',
      )
    } finally {
      lock(false)
    }
  }
  function change(kind: Kind, request: object, done: string) {
    return run(async () => {
      await api('/integrations', {
        kind,
        project,
        revision: first!.revision,
        ...request,
      })
      record({})
      update(await api<Catalog>('/reporting', { action: 'catalog' }))
      return done
    })
  }
  return (
    <section className="connectionPanel" aria-label="Connections">
      <h3>Connections</h3>
      <p>
        Findings stay on this computer until you confirm a send in Review. Set
        each kind on its own. Saving or checking here never sends a report.
      </p>
      {!first ? (
        <p>
          Connect this project’s storage to this Studio to set its connections.
        </p>
      ) : (
        <div className="columns">
          {(['issues', 'tasks'] as const).map((kind) => (
            <Connection
              key={kind + first.revision}
              kind={kind}
              state={first[kind]}
              busy={busy}
              save={(values) =>
                change(
                  kind,
                  { action: 'set', ...values },
                  first[kind].category + ' saved. Nothing was sent.',
                )
              }
              reset={() =>
                change(
                  kind,
                  { action: 'reset' },
                  first[kind].category +
                    ' follows the connection your operator set up.',
                )
              }
            />
          ))}
        </div>
      )}
      <p role="status">{message}</p>
      {visible.map((s) =>
        (['issues', 'tasks'] as const).map((kind) => {
          const state = c.integrations![s.key][kind]
          const id = s.key + kind
          return (
            <div className="connectionLine" key={id}>
              <div>
                <b>
                  {state.category}
                  {sources.length > 1 ? ' · ' + s.name : ''}
                </b>
                <br />
                {!state.enabled
                  ? state.problem && state.automatic
                    ? state.problem
                    : 'Off · findings stay local'
                  : state.connected
                    ? 'On · ' +
                      (state.destination?.startsWith(state.name)
                        ? ''
                        : state.name + ' · ') +
                      state.destination
                    : 'On · ' + state.name + ' · Setup required'}
                {state.enabled && (
                  <>
                    <br />
                    <small>
                      {state.problem || 'Authorization · ' + state.credential}
                    </small>
                  </>
                )}
                {checks[id] && (
                  <p role="status">
                    {checks[id]}
                  </p>
                )}
              </div>
              {state.enabled && state.connected && allowed.includes(s.key) && (
                <button
                  type="button"
                  className="light"
                  disabled={busy}
                  aria-label={
                    'Check ' + state.category + ' connection for ' + s.name
                  }
                  onClick={() =>
                    run(async () => {
                      const { message } = await api<{ message: string }>(
                        '/integrations',
                        { action: 'check', kind, storage: s.key },
                      )
                      record((old) => ({ ...old, [id]: message }))
                      return 'Checked without sending a report.'
                    })
                  }
                >
                  Check connection
                </button>
              )}
            </div>
          )
        }),
      )}
      <p>
        Addresses and tokens stay in private files that only your operator edits.
        See INTEGRATIONS.md.
      </p>
    </section>
  )
}
