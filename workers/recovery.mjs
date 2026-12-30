import { lastBudget, expansionPage } from './publishing.mjs'
import { randomUUID, createHash } from 'node:crypto'
import { z } from 'zod'
import { methodsFor } from './methods.mjs'
const id = z.uuid(),
  opts = {
    assignment: id,
    expand: z
      .strictObject({
        inventory: z.array(expansionPage).max(10000).default([]),
        newPages: z.number().int().min(0).max(500).default(0),
        rereadScans: z.boolean().default(true),
        reserve: z.number().int().min(0).default(0),
      })
      .optional(),
    prefix: z
      .string()
      .regex(/^(?:[/]|(?:[/][a-zA-Z0-9_-]+)*)$/)
      .optional(),
    fullArticles: z.boolean().optional(),
    bothViews: z.boolean().optional(),
    build: z.string().min(1).max(64),
  }
export const recoveryCommands = {
  'resume-plan': opts,
  resume: {
    ...opts,
    approval: z.string().regex(/^[a-f0-9]{64}$/),
    confirmed: z.literal(true),
  },
}
function check(v, msg) {
  if (!v) throw Error(msg)
}
export function recover(db, x, cli) {
  check(cli, 'Continue from the Proof Parlour CLI')
  const sql = (q) => db.prepare(q)
  const selected = sql(
    'select snapshot from proof_quality where assignment=?',
  ).get(x.assignment)
  check(selected, 'Select an assessed proof')
  const root = JSON.parse(selected.snapshot).followUpOf || x.assignment
  const family = sql(
    `select a.*,q.snapshot,r.personas,r.destination from proof_assignments a join proof_quality q on q.assignment=a.id join proof_requirements r on r.assignment=a.id where a.id=? or json_extract(q.snapshot,'$.followUpOf')=? order by a.rowid`,
  ).all(root, root)
  const parent = family[0]
  check(
    parent?.id === root && ['limited', 'finished'].includes(parent.phase),
    'Choose a closed proof',
  )
  const original = JSON.parse(parent.snapshot)
  check(original.scope.build === x.build, 'Build changed. Plan a new proof.')
  const live = family.find((a) => a.phase === 'active')
  if (live) return { assignment: live.id, existing: true, root }
  const closed = family.filter((a) => ['limited', 'finished'].includes(a.phase))
  const complete = new Set(),
    latest = new Map()
  for (const row of closed) {
    const q = JSON.parse(row.snapshot)
    check(q.scope.build === x.build, 'Cannot combine different builds')
    for (const r of q.reviews) {
      const k = JSON.stringify([r.area, r.unit])
      if (['concern', 'reviewed'].includes(r.status)) complete.add(k)
      latest.set(k, r)
    }
  }
  const areas = {},
    outstanding = []
  for (const [area, units] of Object.entries(original.scope.areas)) {
    if (!Array.isArray(units)) {
      areas[area] = units
      continue
    }
    const rest = units.filter(
      (unit) => !complete.has(JSON.stringify([area, unit])),
    )
    areas[area] = rest.length ? rest : 'Covered in earlier proof'
    for (const unit of rest)
      outstanding.push(
        latest.get(JSON.stringify([area, unit])) || {
          area,
          unit,
          status: 'pending',
        },
      )
  }
  const scope = { ...original.scope, areas }
  if (!Array.isArray(areas.code)) delete scope.repository
  const has = sql(
    "select 1 from sqlite_master where name='publication_plans'",
  ).get()
  const plan =
    has &&
    closed
      .slice()
      .reverse()
      .map((a) => sql('select * from publication_plans where id=?').get(a.id))
      .find(Boolean)
  const pages = plan
    ? sql(
        'select state,count(*) n from publication_pages where id=? group by state',
      ).all(plan.id)
    : []
  let todo = pages.reduce(
    (n, r) =>
      n + (['pending', 'leased', 'blocked'].includes(r.state) ? r.n : 0),
    0,
  )
  check(
    x.expand || outstanding.length || todo || (plan && !plan.signoff),
    'No outstanding work',
  )
  const profile = JSON.parse(plan?.profile || '{}')
  if (plan && x.prefix !== undefined && x.prefix !== '/') {
    check(
      !profile.prefix ||
        profile.prefix === x.prefix ||
        (profile.prefix === '/' && x.prefix === ''),
      'Keep the approved application prefix',
    )
    check(
      !sql(
        "select 1 from publication_pages where id=? and path<>? and instr(path,?||'/')<>1",
      ).get(plan.id, x.prefix, x.prefix),
      'Prefix does not match inventory',
    )
    profile.prefix = x.prefix
  }
  if (plan && x.prefix === '/')
    check(
      !profile.prefix || profile.prefix === '/',
      'Keep the approved application prefix',
    )
  const budget = closed
    .slice()
    .reverse()
    .map((a) => lastBudget(db, a.id))
    .find(Boolean)
  const extra = [],
    scans = []
  let inventory = []
  if (x.expand) {
    check(
      plan && budget && budget.limit !== null && !todo && plan.signoff,
      'Expand a signed-off sample with a recorded page allowance',
    )
    const prior = sql(
      'select path,data,state,record from publication_pages where id=? order by position',
    ).all(plan.id)
    const seen = new Set(
      prior.filter((r) => r.state !== 'sampled-out').map((r) => r.path),
    )
    if (x.expand.rereadScans)
      for (const r of prior)
        if (
          r.state === 'reviewed' &&
          JSON.parse(r.record || '{}')?.review?.reading === 'scan'
        )
          scans.push(r.path)
    const pool = new Map(
      prior
        .filter((r) => r.state === 'sampled-out')
        .map((r) => [r.path, JSON.parse(r.data)]),
    )
    const prefix = (profile.prefix || '/').replace(/\/$/, '')
    for (const page of x.expand.inventory) {
      check(
        !prefix || page.path === prefix || page.path.startsWith(prefix + '/'),
        'Keep the approved application prefix',
      )
      if (!seen.has(page.path)) pool.set(page.path, page)
    }
    const capacity = Math.floor(
      (budget.limit - budget.loads - x.expand.reserve) / 2,
    )
    check(
      capacity >= scans.length,
      'Insufficient allowance for scans and reserve',
    )
    const n = Math.min(x.expand.newPages, capacity - scans.length)
    const counts = new Map()
    const group = (p) =>
      JSON.stringify([
        p.language,
        p.template || p.section || p.path.split('/')[1],
      ])
    const add = (p) => counts.set(group(p), (counts.get(group(p)) || 0) + 1)
    for (const r of prior) if (seen.has(r.path)) add(JSON.parse(r.data))
    const buckets = new Map()
    for (const p of [...pool.values()].sort(
      (a, b) => (b.words || 0) - (a.words || 0) || a.path.localeCompare(b.path),
    )) {
      const k = group(p)
      if (!buckets.has(k)) buckets.set(k, [])
      buckets.get(k).push(p)
    }
    while (extra.length < n && buckets.size) {
      let best,
        score = Infinity
      for (const [k] of buckets)
        if ((counts.get(k) || 0) < score) {
          best = k
          score = counts.get(k) || 0
        }
      const list = buckets.get(best),
        page = list.shift()
      if (!list.length) buckets.delete(best)
      extra.push(page.path)
      inventory.push(page)
      add(page)
    }
    check(
      extra.length || scans.length,
      'Supply new approved inventory paths or select scans for a full read',
    )
    todo = extra.length + scans.length
    profile.requireBothViews = 'yes'
    profile.requireFullReads = 'yes'
    profile.requirePassages = 'yes'
    for (const [area, task] of [
      ['editorial', 'Read in full'],
      ['design', 'Inspect desktop and phone'],
    ]) {
      areas[area] = Array.isArray(areas[area]) ? areas[area] : []
      for (let start = 0; start < todo; start += 12) {
        const unit =
          task +
          ' · expansion ' +
          closed.length +
          ' · pages ' +
          (start + 1) +
          '–' +
          Math.min(todo, start + 12)
        areas[area].push(unit)
        outstanding.push({ area, unit, status: 'pending' })
      }
      check(
        areas[area].length <= 100,
        'Split this expansion into smaller batches',
      )
    }
  }
  if (x.fullArticles) profile.requireFullArticles = 'yes'
  if (x.bothViews) profile.requireBothViews = 'yes'
  const preview = {
    root,
    scope,
    outstanding,
    profile,
    publication: plan
      ? { origin: plan.origin, remaining: todo, source: plan.id }
      : null,
    prior: closed.map((r) => r.id),
    destination: x.expand ? parent.destination : 'local',
    budget,
    ...(x.expand
      ? {
          expansion: {
            scans,
            extra,
            reserve: x.expand.reserve,
            estimatedLoads: todo * 2,
            remainingLoads: budget.limit - budget.loads,
            remainingLinks:
              budget.linkLimit === undefined
                ? undefined
                : budget.linkLimit - budget.links,
            inventoryDigest: createHash('sha256')
              .update(JSON.stringify(inventory))
              .digest('hex'),
          },
        }
      : {}),
    personas: JSON.parse(parent.personas),
  }
  const approval = createHash('sha256')
    .update(JSON.stringify(preview))
    .digest('hex')
  if (x.action === 'resume-plan') return { ...preview, approval }
  check(
    x.approval === approval,
    'Review the current outstanding work before resuming',
  )
  const next = randomUUID()
  sql(
    "insert into proof_assignments values(?,?,?,'active','Resuming outstanding work',unixepoch())",
  ).run(
    next,
    parent.title.slice(0, 135) + ' - follow-up ' + closed.length,
    x.expand ? parent.mode : 'local',
  )
  sql("insert into proof_modes values(?,'opportunity')").run(next)
  sql('insert into proof_requirements values(?,?,?)').run(
    next,
    parent.personas,
    preview.destination,
  )
  sql('insert into proof_quality values(?,?)').run(
    next,
    JSON.stringify({
      scope,
      methods: methodsFor(scope),
      reviews: [],
      followUpOf: root,
      resumedFrom: closed.map((a) => a.id),
    }),
  )
  if (plan) {
    check(plan.build === x.build, 'Publication build mismatch')
    sql("insert into publication_plans values(?,?,?,?,'active',?,null)").run(
      next,
      plan.origin,
      plan.build,
      plan.approval,
      JSON.stringify(profile),
    )
    sql(
      `insert into publication_pages(id,path,data,position,state,record) select ?,path,data,position,case when state in ('leased','blocked') then 'pending' else state end,record from publication_pages where id=?`,
    ).run(next, plan.id)
    if (x.expand) {
      const reset = sql(
        "update publication_pages set state='pending',record=null where id=? and path=?",
      )
      for (const path of scans) reset.run(next, path)
      const save = sql(
        "insert or replace into publication_pages(id,path,data,position,state) values(?,?,?,?,'pending')",
      )
      const offset =
        sql('select max(position) n from publication_pages where id=?').get(
          next,
        ).n + 1
      inventory.forEach((p, i) =>
        save.run(
          next,
          p.path,
          JSON.stringify({
            ...p,
            template: p.template || 'page',
            section: p.section || 'Other',
            status: 'new',
          }),
          offset + i,
        ),
      )
    }
  }
  if (budget)
    sql(
      "insert into proof_activity(assignment,at,kind,label) values(?,unixepoch(),'milestone',?)",
    ).run(
      next,
      'Budget · ' +
        budget.loads +
        ' of ' +
        (budget.limit ?? 'uncapped') +
        ' loads · ' +
        budget.links +
        (budget.linkLimit === undefined ? '' : ' of ' + budget.linkLimit) +
        ' link checks',
    )
  return {
    assignment: next,
    budget,
    root,
    checks: outstanding.length,
    pages: todo,
    destination: preview.destination,
  }
}
