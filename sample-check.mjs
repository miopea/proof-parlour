// Run the sample in an installed copy as a new user would: its own command, with nothing set for it.
// usage: INSTALLED_NODE sample-check.mjs INSTALLED_COMMAND
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { setTimeout as pause } from 'node:timers/promises'

const limit = Number(process.env.SAMPLE_LIMIT || 120000)
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !/^(PLAYWRIGHT|PROOF)_/.test(k)),
)
const child = spawn(process.argv[2], ['sandbox'], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const [line] = await once(child.stdout, 'data', {
    signal: AbortSignal.timeout(limit),
  })
  const origin = line.toString().trim()
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  // The request behind Run sample.
  const started = await fetch(origin + '/runs', {
    method: 'POST',
    headers: {
      origin,
      'sec-fetch-site': 'same-origin',
      'x-proof-action': 'synthetic',
    },
  })
  assert.equal(started.status, 200, await started.text())
  const until = Date.now() + limit
  let run
  do {
    await pause(500)
    const home = await (await fetch(origin + '/runs')).json()
    run = home.history[0]
  } while (!run?.total && Date.now() < until)
  assert.equal(run?.total, 9)
  console.log('The sample shows nine findings')
} finally {
  child.kill('SIGINT')
  if (child.exitCode === null) await once(child, 'exit')
}
