// Maintainer checks. Keep separate from the participant's installation.
import assert from 'node:assert/strict'
import { openBrowser } from './workers/visitor.mjs'
import { brief } from './workers/marsh.mjs'
for (const build of ['trial-27', 'trial-64', 'marsh-42', 'marsh-19']) {
  const control = build === 'marsh-42' || build === 'trial-27'
  const session = await openBrowser(
    { ...brief(build), assets: [], persona: 'visitor', viewport: 'desktop' },
    true,
    () => true,
  )
  try {
    let view
    const doAction = async (op, arg) =>
      (view = await session.act(op, arg ? [String(arg)] : []))
    const by = (op, label) =>
      doAction(op, view.items.find((x) => x.label === label).id)
    await doAction('open', '/')
    assert.equal(view.blocked, 0)
    assert.ok(Object.values(view.checks).every((x) => !x))
    assert.match((await doAction('read')).text, /third marks/)
    await by('click', 'Larger text')
    const enlarged = await doAction('read')
    assert.equal(enlarged.text.includes('third marks'), control)
    assert.equal(enlarged.text.includes('must not enter'), control)
    await doAction('viewport', 'landscape')
    const before = await doAction('shot')
    assert.ok(before.png.length > 500)
    await by('click', 'Zoom in')
    assert.notEqual(view.pageState, before.pageState)
    assert.equal(view.focus, 'Close')
    await by('click', 'Close')
    assert.equal(view.focus === 'Zoom in', control)
    await by('follow', 'See guided walk times')
    assert.equal(view.route, '/visit')
    assert.equal((await doAction('read')).text.includes('Daily at'), control)
    await doAction('open', '/')
    assert.equal((await doAction('key', 'Tab')).focus, 'Languages')
    await doAction('key', 'Space')
    const lang = await doAction('key', 'Tab')
    assert.match(lang.focus, /Fran/)
    await doAction('key', 'Enter')
    assert.equal(view.language === 'fr', control)
    await by('follow', view.items.find((x) => x.href === '/archive').label)
    assert.equal(view.language, 'en')
    assert.equal(view.blocked, 0)
    if (build.startsWith('trial-')) {
      for (const size of ['phone', 'landscape', 'tablet', 'desktop']) {
        await doAction('viewport', size)
        await doAction('open', '/')
        await by('click', 'Larger text')
        await by('click', 'Smaller text')
        assert.match((await doAction('read')).text, /third marks/)
        const graphic = () =>
          view.items.filter((x) => x.role === 'img').at(-1).id
        const small = await doAction('measure', graphic())
        await by('click', 'Zoom in')
        const large = await doAction('measure', graphic())
        assert.ok(large.dimensions.artWidth > small.dimensions.artWidth, size)
        assert.ok(!large.checks.overflow)
        await by('click', 'Close')
      }
    }
    console.log(build, 'offline exercise verified')
  } finally {
    await session.close()
  }
}

import { score } from './exercise-score.mjs'
const trials = ['automatic', 'agent', 'parlour'].flatMap((method) =>
  ['marsh-19', 'marsh-42'].map((build) => ({
    method,
    build,
    seconds: 1,
    tokens: null,
    incomplete: [],
    findings: [],
  })),
)
trials[4].findings = [
  { id: 'a', verified: 'wrong-bird' },
  { id: 'b', verified: 'wrong-bird' },
]
trials[5].findings = [{ id: 'c', verified: null }]
trials[5].incomplete = ['French archive']
const summary = score(trials)[2]
assert.deepEqual(
  [
    summary.found,
    summary.misses.length,
    summary.falsePositives,
    summary.controlFlags,
    summary.duplicates,
    summary.open,
    summary.tokens,
  ],
  [1, 5, 1, 1, 1, 1, null],
)
assert.throws(() => score(trials.slice(1)))
assert.throws(() => score([...trials.slice(0, 5), trials[0]]))

trials[5].findings = [
  { id: 'extra', verified: null, discovery: 'portrait-zoom' },
  { id: 's', kind: 'suggestion', verified: null },
]
const adjudicated = score(trials)[2]
assert.equal(adjudicated.falsePositives, 0)
assert.equal(adjudicated.discoveries.length, 1)
assert.equal(adjudicated.suggestions, 1)
