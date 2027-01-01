import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { reporting } from './workers/reporting.mjs'

test('workspace defaults never reroute an existing project or allow a Studio storage link', () => {
  const db = new DatabaseSync(':memory:')
  const read = () => reporting(db, { action: 'catalog' }, 'studio')
  const save = (action, data) =>
    reporting(db, { action, version: read().version, ...data }, 'studio')
  try {
    const { id: workspace } = save('workspace-save', {
      name: 'Example',
      defaultDestination: 'swarm',
    })
    assert.equal(read().workspaces[0].defaultDestination, 'swarm')
    const { id } = save('project-save', {
      name: 'Website',
      workspace,
      destination: 'local',
      domains: [],
      aliases: [],
      repositories: [],
      environments: [],
      instructions: '',
      auth: '',
    })
    save('workspace-save', { name: 'Editorial', id: workspace })
    assert.equal(read().workspaces[0].defaultDestination, 'swarm')
    save('workspace-save', {
      name: 'Editorial',
      id: workspace,
      defaultDestination: 'jira',
    })
    assert.equal(read().projects[0].destination, 'local')
    assert.equal(read().projects[0].id, id)
    assert.throws(() =>
      save('workspace-save', { name: 'Other', defaultDestination: 'invalid' }),
    )
    assert.throws(() =>
      save('project-link', { id, source: 'other', name: 'Other' }),
    )
  } finally {
    db.close()
  }
})
