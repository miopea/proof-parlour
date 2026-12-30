import { z } from 'zod'
import { parse } from 'parse5'
import { createHash, randomUUID } from 'node:crypto'
import { policy } from './policy.mjs'
import { discover } from '../discovery.ts'
import { publicationPath, publicationOrigin } from '../publication.ts'
const id = z.string().uuid(),
  label = z
    .string()
    .trim()
    .min(1)
    .max(160)
    .regex(/^[^@\x00-\x1f]+$/)
const hash = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')
const entry = z.strictObject({
  path: publicationPath,
  language: label.max(16).default('en'),
  template: label.optional(),
  section: label.optional(),
  links: z.array(publicationPath).max(500).default([]),
  digest: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  title: label.optional(),
  words: z.number().int().nonnegative().optional(),
  features: z.array(label).max(16).default([]),
})
const campaign = { assignment: id },
  token = { ...campaign, lease: id, build: label }
export const expansionPage = entry
const spec = {
  site: publicationOrigin,
  prefix: z.preprocess(
    (p) => (p === '' ? '/' : p),
    publicationPath.default('/'),
  ),
  pages: z.array(entry).min(1).max(10000),
  budget: z.number().int().min(1).max(10000),
  include: z.array(publicationPath).max(500).default([]),
  minutesPerPage: z.number().positive().max(120).default(4),
  previous: id.optional(),
  profile: z.record(z.string(), z.string().max(2000)).optional(),
}
export const publishingCommands = {
  'publication-discover': {
    origin: z.string(),
    basePath: publicationPath.optional(),
    source: z.string().max(2097152),
  },
  'publication-plan': spec,
  'publication-start': {
    ...spec,
    ...campaign,
    approval: z.string().length(64),
  },
  'publication-status': {
    ...campaign,
    offset: z.number().int().nonnegative().default(0),
    filter: z
      .enum(['all', 'pending', 'reviewed', 'blocked', 'leased', 'sampled-out'])
      .default('all'),
  },
  'publication-claim': {
    ...campaign,
    worker: label,
    build: label,
    size: z.number().int().min(1).max(40).default(5),
  },
  'publication-control': {
    ...campaign,
    state: z.enum(['paused', 'active']),
    build: label,
  },
  'publication-heartbeat': token,
  'publication-release': token,
  'publication-record': {
    ...token,
    path: publicationPath,
    outcome: z.enum(['clear', 'concern', 'blocked']),
    note: label,
    review: z
      .strictObject({
        source: z.enum(['browser', 'saved-evidence']),
        language: label.max(16),
        reference: label,
        passages: z
          .strictObject({
            digest: z.string().regex(/^[a-f0-9]{64}$/),
            words: z.number().int().positive().max(10000000),
            ranges: z
              .array(
                z.tuple([
                  z.number().int().positive(),
                  z.number().int().positive(),
                  label,
                ]),
              )
              .min(1)
              .max(5000),
          })
          .optional(),
        reading: z.enum(['full', 'scan', 'none']),
        desktop: z.enum(['inspected', 'captured', 'none']),
        phone: z.enum(['inspected', 'captured', 'none']),
      })
      .optional(),
    evidence: id.optional(),
    seq: z.number().int().positive().optional(),
    observations: z
      .array(z.strictObject({ topic: label, value: label }))
      .max(20)
      .default([]),
  },
  'publication-retry': { ...campaign, path: publicationPath },
  'publication-score': {
    ...campaign,
    site: publicationOrigin,
    sameSample: z.literal(true),
    human: z.array(label).min(1).max(10000),
    reviews: z
      .array(
        z.strictObject({
          key: z.string().regex(/^[0-9a-f]{64}$/),
          verdict: z.enum(['match', 'novel', 'false-positive', 'uncertain']),
          reference: label.optional(),
        }),
      )
      .max(10000),
  },
  'publication-consistency': campaign,
  'publication-summary': {},
  'publication-signoff': { ...campaign, note: label },
}
function check(ok, reason) {
  if (!ok) throw Error(reason)
}
const within = (path, prefix) =>
  prefix === '/' ||
  path.split('?')[0] === prefix ||
  path.startsWith(prefix + '/')
function discoverPage(x) {
  const result = discover(x.origin, x.source, x.basePath)
  if (!x.basePath) return result
  const assetOrigins = new Set()
  const doc = parse(x.source),
    tags = [],
    features = new Set()
  let title = '',
    language = 'en',
    words = 0
  function walk(n) {
    const tag = n.tagName
    if (
      [
        'script',
        'noscript',
        'style',
        'template',
        'form',
        'textarea',
        'select',
      ].includes(tag) ||
      n.attrs?.some((a) =>
        [
          'data-private',
          'data-proof-private',
          'hidden',
          'contenteditable',
        ].includes(a.name),
      )
    )
      return
    if (['img', 'video', 'audio', 'source'].includes(tag)) {
      for (const { name, value } of n.attrs || []) {
        if (!['src', 'poster', 'srcset'].includes(name)) continue
        for (const item of name === 'srcset' ? value.split(',') : [value]) {
          try {
            const u = new URL(item.trim().split(/\s+/)[0], x.origin)
            if (
              assetOrigins.size < 50 &&
              u.origin !== x.origin &&
              !u.username &&
              !u.password &&
              publicationOrigin.safeParse({ origin: u.origin, build: 'asset' })
                .success
            )
              assetOrigins.add(u.origin)
          } catch {}
        }
      }
    }
    if (tag === 'html')
      language = n.attrs.find((a) => a.name === 'lang')?.value || 'en'
    if (tag === 'title') title = n.childNodes[0]?.value || ''
    if (
      tag &&
      [
        'main',
        'article',
        'nav',
        'header',
        'footer',
        'aside',
        'video',
        'audio',
        'figure',
        'picture',
        'img',
        'table',
        'time',
        'h1',
      ].includes(tag)
    ) {
      features.add(tag)
      tags.push(tag)
    }
    if (n.nodeName === '#text')
      words += n.value.trim().split(/\s+/).filter(Boolean).length
    for (const child of n.childNodes || []) walk(child)
  }
  walk(doc)
  const type =
    ['video', 'audio', 'article', 'table'].find((t) => features.has(t)) ||
    'page'
  return {
    ...result,
    assetOrigins: [...assetOrigins].sort(),
    page: entry.parse({
      path: x.basePath,
      language,
      features: [...features],
      words,
      links: result.paths.slice(0, 500),
      template: type + '-' + hash([...features].sort()).slice(0, 7),
      digest: hash(x.source),
      ...(label.safeParse(title).success ? { title } : {}),
    }),
  }
}
function plan(db, x) {
  const map = new Map(),
    linked = new Set(),
    prior = new Map()
  const prefix = x.prefix.replace(/\/$/, '') || '/'
  if (x.previous) {
    const old = db
      .prepare('select origin from publication_plans where id=?')
      .get(x.previous)
    check(
      policy().current(old?.origin) === policy().current(x.site.origin),
      'Choose an earlier inventory for this origin',
    )
    for (const row of db
      .prepare('select path,data from publication_pages where id=?')
      .all(x.previous))
      prior.set(row.path, JSON.parse(row.data))
  }
  for (const p of x.pages) {
    check(
      within(p.path, prefix) && !map.has(p.path),
      'Duplicate or out-of-scope path',
    )
    const parts = p.path
      .split('?')[0]
      .slice(prefix === '/' ? 1 : prefix.length + 1)
      .split('/')
      .filter(Boolean)
    const section = p.section || parts[0] || 'Home'
    const template =
      p.template ||
      (parts.length < 2
        ? 'landing'
        : parts
            .slice(0, -1)
            .map((v) => (/\d/.test(v) ? ':id' : v))
            .join('/') + '/:page')
    const before = prior.get(p.path)
    const status = !x.previous
      ? 'baseline'
      : !before
        ? 'new'
        : !p.digest || !before.digest
          ? 'unknown'
          : p.digest === before.digest
            ? 'unchanged'
            : 'changed'
    const page = { ...p, section, template, status }
    map.set(p.path, page)
    for (const link of p.links) if (link !== p.path) linked.add(link)
  }
  check(
    x.include.every((p) => map.has(p)) && new Set(x.include).size <= x.budget,
    'Required paths must fit the inventory and budget',
  )
  const groups = new Map(),
    selected = new Set(x.include)
  const rank = { new: 0, changed: 1, unknown: 2, baseline: 2, unchanged: 3 }
  const pages = [...map.values()].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      (b.words || 0) - (a.words || 0) ||
      a.path.localeCompare(b.path),
  )
  for (const p of pages) {
    const k = JSON.stringify([p.section, p.template, p.language])
    if (!groups.has(k)) groups.set(k, [])
    groups.get(k).push(p)
  }
  const queues = [...groups.values()].map((g) =>
    g.filter((p) => !selected.has(p.path)),
  )
  while (selected.size < Math.min(pages.length, x.budget)) {
    for (const q of queues) {
      if (q.length) selected.add(q.shift().path)
      if (selected.size >= x.budget) break
    }
  }
  const sample = [...selected]
  const links = new Set(
    pages
      .filter((p) => selected.has(p.path))
      .flatMap((p) => p.links)
      .filter((path) => within(path, prefix) && !selected.has(path)),
  )
  const approval = hash([
    x.site,
    prefix,
    pages,
    sample,
    x.profile,
    x.previous,
    x.minutesPerPage,
  ])
  return {
    pages,
    summary: {
      site: x.site,
      approval,
      inventory: pages.length,
      loadEstimate: {
        desktopAndPhone: sample.length * 2,
        additionalLinkChecks: links.size,
        excludingJourneysAndRetries: true,
      },
      sample,
      minutes: Math.ceil(selected.size * x.minutesPerPage),
      groups: [...groups.values()].map((g) => ({
        section: g[0].section,
        template: g[0].template,
        language: g[0].language,
        total: g.length,
        selected: g.filter((p) => selected.has(p.path)).length,
      })),
      missingFromInventory: [...linked].filter(
        (p) => within(p, prefix) && !map.has(p),
      ),
      noObservedInbound: linked.size
        ? pages
            .filter((p) => !linked.has(p.path) && p.path !== prefix)
            .map((p) => p.path)
        : [],
      removed: [...prior.keys()].filter((k) => !map.has(k)),
    },
  }
}
function init(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS publication_plans(id TEXT PRIMARY KEY,origin TEXT,build TEXT,approval TEXT,state TEXT,profile TEXT,signoff TEXT);
 CREATE TABLE IF NOT EXISTS publication_pages(id TEXT,path TEXT,data TEXT,position INTEGER,state TEXT,worker TEXT,lease TEXT,expires INTEGER,record TEXT,PRIMARY KEY(id,path));
 CREATE INDEX IF NOT EXISTS publication_order ON publication_pages(id,state,position);`)
}
// Worker-reported totals are provisional. Never use them for signoff,
// page completion or quality decisions.
export function reportedCoverage(db, id, selected) {
  if (
    !db.prepare("select 1 from sqlite_master where name='proof_activity'").get()
  )
    return {}
  const result = {}
  const put = (name, n) => {
    if (n !== undefined && Number(n) <= selected) result[name] = Number(n)
  }
  for (const { label } of db
    .prepare(
      "select label from proof_activity where assignment=? and kind='milestone' order by at,seq",
    )
    .iterate(id)) {
    // Existing workers have already sent these specific completed-work phrases.
    for (const part of label.split(/[.!?]\s+|[.!?]$/)) {
      const both = /^All (\d+) pages inspected at both sizes$/i.exec(part)
      if (both && Number(both[1]) === selected) {
        put('desktop', both[1])
        put('phone', both[1])
      }
      const view =
        /^(desktop|phone) view (?:of (?:all )?(\d+) sampled pages inspected|inspected for the first (\d+) pages(?: with .*)?)$/i.exec(
          part,
        )
      if (view) put(view[1].toLowerCase(), view[2] ?? view[3])
      const read =
        /^(?:All )?(\d+) (?:remaining )?sampled articles read in full$/i.exec(
          part,
        )
      if (read) put('articles', read[1])
      const counts =
        /^Coverage \[articles=(\d+), desktop=(\d+), phone=(\d+)\]$/.exec(part)
      if (counts && counts.slice(1).every((n) => Number(n) <= selected)) {
        put('articles', counts[1])
        put('desktop', counts[2])
        put('phone', counts[3])
      }
    }
  }
  return result
}
export function lastBudget(db, id) {
  if (
    !db.prepare("select 1 from sqlite_master where name='proof_activity'").get()
  )
    return
  const last = db
    .prepare(
      "select label from proof_activity where assignment=? and kind='milestone' and label like 'Budget · %' order by seq desc limit 1",
    )
    .get(id)
  const m = last?.label.match(
    /^Budget · (\d+) of (\d+|uncapped) loads · (\d+)(?: of (\d+))? link checks(?: · (\d+) estimated loads)?/,
  )
  if (!m) return
  return {
    loads: Number(m[1]),
    limit: m[2] === 'uncapped' ? null : Number(m[2]),
    links: Number(m[3]),
    linkLimit: m[4] ? Number(m[4]) : undefined,
    estimate: m[5] ? Number(m[5]) : undefined,
  }
}
function summary(db, id) {
  const p = db
    .prepare(
      'select id,origin,build,state,signoff from publication_plans where id=?',
    )
    .get(id)
  if (!p) return
  const rows = db
    .prepare(
      "select case when state='leased' and expires<=unixepoch() then 'pending' else state end bucket,count(*) n from publication_pages where id=? group by bucket",
    )
    .all(id)
  const counts = Object.fromEntries(rows.map((r) => [r.bucket, r.n]))
  const total = rows.reduce((s, r) => s + r.n, 0)
  return {
    ...p,
    uncertainLinks:
      db
        .prepare(
          "select count(*) n from sqlite_master where type='table' and name in ('proof_members','observations','inspections')",
        )
        .get().n === 3
        ? db
            .prepare(
              "select json_extract(o.detail,'$.engine') engine,o.seq from proof_members m join observations o on o.id=m.investigation join inspections d on d.id=o.id and d.seq=o.seq where m.group_id=? and d.outcome='clear' and d.stage='journey' and o.action='follow' and json_extract(o.detail,'$.destinationReached') is not 1 and o.route=(select route from observations a where a.id=o.id and a.seq<o.seq order by a.seq desc limit 1)",
            )
            .all(id)
        : [],
    languages: db
      .prepare(
        "select json_extract(record,'$.review.language') language,count(*) pages from publication_pages where id=? and state='reviewed' and json_extract(record,'$.review.language') is not null group by 1 order by 2 desc,1",
      )
      .all(id),
    budget: lastBudget(db, id),
    counts,
    ...db
      .prepare(
        `select count(*) filter(where json_extract(record,'$.review.reading')='full' and state='reviewed') fullReads,
    count(*) filter(where json_extract(record,'$.review.reading')='full' and state='reviewed' and json_extract(record,'$.review.passages.digest') is not null) passageReads,
    count(*) filter(where json_extract(record,'$.review.reading')='scan') scans,
    count(*) filter(where json_extract(record,'$.review.desktop')='inspected') desktopInspected,
    count(*) filter(where json_extract(record,'$.review.phone')='inspected') phoneInspected,
    count(*) filter(where json_extract(record,'$.review.desktop')='captured') desktopCaptured,
    count(*) filter(where json_extract(record,'$.review.phone')='captured') phoneCaptured
    from publication_pages where id=? and state!='sampled-out'`,
      )
      .get(id),
    total,
    selected: total - (counts['sampled-out'] || 0),
    workers: db
      .prepare(
        "select worker,count(*) pages,max(expires) expires from publication_pages where id=? and state='leased' and expires>unixepoch() group by worker",
      )
      .all(id),
  }
}
export function publicationGaps(db, id) {
  if (
    !db
      .prepare("select 1 from sqlite_master where name='publication_plans'")
      .get()
  )
    return []
  const p = summary(db, id)
  if (!p) return []
  const remaining = p.selected - (p.counts.reviewed || 0)
  return remaining || !p.signoff
    ? [
        {
          id,
          publication: true,
          reason: remaining
            ? remaining + ' publication pages pending or blocked'
            : 'Cross-page review not signed off',
        },
      ]
    : []
}
export function publishing(db, x, cli) {
  const a = x.action,
    key = x.assignment
  const sql = (q) => db.prepare(q)
  check(
    cli || ['publication-summary', 'publication-status'].includes(a),
    'Use the CLI for publication work',
  )
  if (a === 'publication-discover') return discoverPage(x)
  if (
    a === 'publication-summary' &&
    !sql("select 1 from sqlite_master where name='publication_plans'").get()
  )
    return []
  if (cli) init(db)
  if (a === 'publication-summary')
    return sql('select id from publication_plans order by rowid desc limit 30')
      .all()
      .map((r) => {
        const campaign = summary(db, r.id)
        if (campaign.state === 'active')
          campaign.reported = reportedCoverage(db, r.id, campaign.selected)
        return campaign
      })
  if (a === 'publication-plan') return plan(db, x).summary
  const active = sql(
    "select 1 from proof_assignments where id=? and phase='active'",
  ).get(key)
  if (a === 'publication-start') {
    const { pages, summary: s } = plan(db, x)
    check(
      active && s.approval === x.approval,
      'Preview the exact inventory and approve the sample first',
    )
    const quality = sql(
      'select snapshot from proof_quality where assignment=?',
    ).get(key)
    check(
      !quality || JSON.parse(quality.snapshot).scope.build === x.site.build,
      'Wrong assignment build',
    )
    check(
      !x.previous ||
        !sql(
          "select 1 from proof_modes where assignment=? and kind='fresh'",
        ).get(key),
      'Fresh proof cannot read previous results',
    )
    sql("insert into publication_plans values(?,?,?,?,'active',?,null)").run(
      key,
      x.site.origin,
      x.site.build,
      x.approval,
      JSON.stringify({ ...x.profile, prefix: x.prefix }),
    )
    const selected = new Map(s.sample.map((v, i) => [v, i]))
    const add = sql(
      'insert into publication_pages(id,path,data,position,state) values(?,?,?,?,?)',
    )
    for (const [n, p] of pages.entries())
      add.run(
        key,
        p.path,
        JSON.stringify(p),
        selected.get(p.path) ?? pages.length + n,
        selected.has(p.path) ? 'pending' : 'sampled-out',
      )
    return summary(db, key)
  }
  const p = summary(db, key)
  check(p, 'Unknown publication campaign')
  if (a === 'publication-status') {
    const rows = sql(
      "select path,json_extract(data,'$.template') template,json_extract(data,'$.section') section,json_extract(data,'$.language') language,json_extract(data,'$.status') change,case when state='leased' and expires<=unixepoch() then 'pending' else state end bucket,case when expires>unixepoch() then worker end worker,json_extract(record,'$.note') note,json_extract(record,'$.review.reading') reading,json_extract(record,'$.review.desktop') desktop,json_extract(record,'$.review.phone') phone from publication_pages where id=? and (?='all' or bucket=?) order by position limit 50 offset ?",
    ).all(key, x.filter, x.filter, x.offset)
    return { ...p, rows }
  }
  if (a === 'publication-score') {
    check(
      ['finished', 'limited'].includes(
        sql('select phase from proof_assignments where id=?').get(key)?.phase,
      ) &&
        p.origin === x.site.origin &&
        p.build === x.site.build,
      'Freeze the proof and compare the same build first',
    )
    const human = new Set(x.human),
      matched = new Set(),
      remaining = new Set(
        sql(
          'select distinct f.key from visitor_findings f join proof_members m on m.investigation=f.id where m.group_id=?',
        )
          .all(key)
          .map((r) => r.key),
      )
    check(human.size === x.human.length, 'Use distinct human references')
    let novel = 0,
      falsePositives = 0,
      uncertain = 0,
      duplicates = 0
    for (const r of x.reviews) {
      check(remaining.delete(r.key), 'Unknown or repeated finding')
      if (r.verdict === 'match') {
        check(human.has(r.reference), 'Unknown human reference')
        if (matched.has(r.reference)) duplicates++
        matched.add(r.reference)
      } else if (r.verdict === 'novel') novel++
      else if (r.verdict === 'false-positive') falsePositives++
      else uncertain++
    }
    const confirmed = matched.size + novel
    return {
      matched: matched.size,
      missed: [...human].filter((v) => !matched.has(v)),
      novel,
      falsePositives,
      uncertain,
      duplicates,
      unjudged: remaining.size,
      provisional: !!remaining.size || !!uncertain,
      recall: matched.size / human.size,
      precision:
        confirmed + falsePositives
          ? confirmed / (confirmed + falsePositives)
          : null,
    }
  }
  if (a === 'publication-consistency') {
    const topics = new Map()
    const add = (k, v, path) => {
      if (!topics.has(k)) topics.set(k, new Map())
      const m = topics.get(k)
      if (!m.has(v)) m.set(v, [])
      m.get(v).push(path)
    }
    const titles = new Map()
    for (const row of sql(
      'select path,data,record from publication_pages where id=?',
    ).all(key)) {
      const data = JSON.parse(row.data)
      if (data.title) {
        const k = data.language + ' · ' + data.title
        if (!titles.has(k)) titles.set(k, [])
        titles.get(k).push(row.path)
      }
      for (const fact of JSON.parse(row.record || '{}').observations || [])
        add(fact.topic, fact.value, row.path)
    }
    return {
      conflicts: [...topics]
        .filter(([, v]) => v.size > 1)
        .map(([topic, v]) => ({ topic, values: [...v] })),
      repeatedTitles: [...titles].filter(([, paths]) => paths.length > 1),
      signoff: p.signoff,
    }
  }
  check(active, 'Closed proof')
  if (a === 'publication-control') {
    check(
      x.build === p.build,
      'Build changed. Keep the original and plan the new build separately.',
    )
    sql('update publication_plans set state=? where id=?').run(x.state, key)
    if (x.state === 'paused')
      sql(
        "update publication_pages set state='pending',lease=null,worker=null,expires=null where id=? and state='leased'",
      ).run(key)
    return summary(db, key)
  }
  check(p.state === 'active', 'Resume the campaign first')
  if (x.build && x.build !== p.build) {
    sql("update publication_plans set state='paused' where id=?").run(key)
    sql(
      "update publication_pages set state='pending',lease=null,worker=null,expires=null where id=? and state='leased'",
    ).run(key)
    return {
      paused: true,
      reason:
        'Build changed. Re-scope the new build or verify the original before resuming.',
    }
  }
  if (a === 'publication-retry') {
    check(
      sql(
        "update publication_pages set state='pending' where id=? and path=? and state='blocked'",
      ).run(key, x.path).changes,
      'Not blocked',
    )
    sql('update publication_plans set signoff=null where id=?').run(key)
    return summary(db, key)
  }
  if (a === 'publication-signoff') {
    check(
      !p.counts.pending && !p.counts.leased,
      'Resolve outstanding pages first',
    )
    sql('update publication_plans set signoff=? where id=?').run(x.note, key)
    return summary(db, key)
  }
  if (a === 'publication-claim') {
    const lease = randomUUID()
    const rows = sql(
      "select path from publication_pages where id=? and (state='pending' or (state='leased' and expires<=unixepoch())) order by position limit ?",
    ).all(key, x.size)
    const take = sql(
      "update publication_pages set state='leased',worker=?,lease=?,expires=unixepoch()+900 where id=? and path=?",
    )
    for (const r of rows) take.run(x.worker, lease, key, r.path)
    if (rows.length)
      sql(
        "insert or ignore into proof_activity(assignment,at,kind,label) values(?,unixepoch(),'publication',?)",
      ).run(key, 'Worker claimed ' + rows.length + ' publication page(s)')
    return {
      lease: rows.length ? lease : null,
      paths: rows.map((r) => r.path),
      seconds: 900,
      profile: JSON.parse(
        sql('select profile from publication_plans where id=?').get(key)
          .profile,
      ),
    }
  }
  const leased = "id=? and lease=? and expires>unixepoch() and state='leased'"
  if (a === 'publication-heartbeat' || a === 'publication-release') {
    const update =
      a === 'publication-release'
        ? "state='pending',worker=null,lease=null,expires=null"
        : 'expires=unixepoch()+900'
    const changes = sql(
      'update publication_pages set ' + update + ' where ' + leased,
    ).run(key, x.lease).changes
    check(changes, 'Lease expired or replaced')
    if (a === 'publication-heartbeat')
      sql(
        "insert or ignore into proof_activity(assignment,at,kind,label) values(?,unixepoch(),'publication','Worker renewed its publication claim')",
      ).run(key)
    return { changes }
  }
  check(a === 'publication-record', 'Unknown operation')
  const profile = JSON.parse(
    sql('select profile from publication_plans where id=?').get(key).profile,
  )
  const page = sql(
    'select data from publication_pages where id=? and path=?',
  ).get(key, x.path)
  check(page, 'Unknown page')
  const { language, template } = JSON.parse(page.data)
  if (x.review)
    check(
      x.review.language === language,
      'Review language must match the inventory',
    )
  const inventory = JSON.parse(page.data)
  if (x.review?.passages) {
    const { words, ranges } = x.review.passages
    let next = 1
    const evidence = new Set()
    for (const [start, end, ref] of ranges) {
      check(
        start === next &&
          end >= start &&
          end - start < 2500 &&
          !evidence.has(ref),
        'Use consecutive word ranges up to 2500 words with distinct evidence references',
      )
      evidence.add(ref)
      next = end + 1
    }
    check(
      next === words + 1 && (!inventory.words || inventory.words === words),
      'Passage coverage must match the full word count',
    )
  }
  if (x.outcome !== 'blocked') {
    if (
      x.review?.reading === 'full' &&
      (profile.requirePassages === 'yes' || inventory.words > 2500)
    )
      check(
        x.review.passages,
        'Attach passage ranges and a digest for full reading or record a scan or blocker',
      )
    if (x.review)
      check(
        x.review.reading === 'full' ||
          x.review.desktop === 'inspected' ||
          x.review.phone === 'inspected',
        'A scan or screenshot alone cannot establish review',
      )
    if (
      profile.requireFullArticles === 'yes' &&
      /^article(?:-|$)/.test(template)
    )
      check(
        x.review?.reading === 'full',
        'Read this article in full or record the blocker',
      )
    if (profile.requireFullReads === 'yes')
      check(
        x.review?.reading === 'full',
        'Read the expanded sample in full or record the blocker',
      )
    if (profile.requireBothViews === 'yes')
      check(
        x.review?.desktop === 'inspected' && x.review?.phone === 'inspected',
        'Inspect both layouts or record the blocker',
      )
    check(x.evidence || x.review, 'Attach evidence or a direct agent review')
  }
  if (x.evidence) {
    const o = sql(
      'select o.route,o.language,o.blocked,i.scope,i.state,o.action,m.group_id from proof_members m join investigations i on m.investigation=i.id join observations o on o.id=i.id where i.id=? and o.seq=?',
    ).get(x.evidence, x.seq || 0)
    const prior =
      JSON.parse(
        sql('select snapshot from proof_quality where assignment=?').get(key)
          ?.snapshot || '{}',
      ).resumedFrom || []
    check(
      o &&
        !o.blocked &&
        (o.group_id === key || (prior.includes(o.group_id) && x.review)) &&
        o.action !== 'cli',
      'Use matching browser evidence from this assignment or linked proof',
    )
    const site = JSON.parse(o.scope).site
    const imported = o.state === 'imported'
    const expected = imported ? profile.target : p.origin
    check(
      expected && site.origin === expected && site.build === p.build,
      'Wrong target or build',
    )
    const prefix = (profile.prefix || '').replace(/\/$/, '')
    const pathOK =
      o.route === x.path ||
      (imported &&
        prefix &&
        (prefix + o.route === x.path || (o.route === '/' && prefix === x.path)))
    check(
      pathOK &&
        (o.language === language ||
          (imported && !o.language && x.review?.language === language)),
      'Use the exact page and confirm any missing import language',
    )
  }
  const record = JSON.stringify({
    outcome: x.outcome,
    review: x.review,
    note: x.note,
    evidence: x.evidence,
    seq: x.seq,
    observations: x.observations,
  })
  check(
    sql(
      'update publication_pages set record=?,state=?,lease=null,expires=null where ' +
        leased +
        ' and path=?',
    ).run(
      record,
      x.outcome === 'blocked' ? 'blocked' : 'reviewed',
      key,
      x.lease,
      x.path,
    ).changes,
    'Stale or unrelated lease',
  )
  const progress = summary(db, key)
  sql('update proof_assignments set updated=unixepoch(),note=? where id=?').run(
    'Publication · ' +
      (progress.counts.reviewed || 0) +
      ' of ' +
      progress.selected +
      ' reviewed · ' +
      (progress.counts.blocked || 0) +
      ' blocked',
    key,
  )
  return progress
}
