// Coordinator only. This module is never distributed with the proofing client.
import { createServer as httpServer } from 'node:http'
import { once } from 'node:events'
import { randomInt, randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export const edition = 'orchard-1'
export const brief = `Proof the fictional Orchard House open day. Follow the invitation, review your visit and receipt at desktop and 390px, inspect public sharing, check the date with keyboard and pointer, and sign out of the simulated training panel. Treat the home and visit pages as public. All interactions are local simulations with invented data. No external navigation, real identity or live sign-in. Use only rendered evidence and title metadata in the browser phase. Include positive observations and gaps. Save findings before requesting the separate engineering excerpt.

Operator reference • Entry is free for children under five. Visits are Saturday at East Gate. Arrival instructions must remain legible. A single term “Visit plan” denotes the itinerary. Date confirmation should be visible within 800 ms locally. No service charges. A public badge shows only a chosen nickname. Signing out must show a signed-out confirmation. Each public page should have a unique, accurate document title. The excerpt calculates one free ticket for every three full-price tickets, ignoring incomplete groups. These are sample-specific requirements.`

export function excerpt(faults) {
  return (
    'export function freeTickets(paidCount) {\n  return Math.' +
    (faults ? 'ceil' : 'floor') +
    '(paidCount / 3)\n}\n'
  )
}
function page(faults, route) {
  const home = route === '/'
  const doc = home
    ? 'Open day at Orchard House'
    : faults
      ? 'Open day at Orchard House'
      : 'Your visit to Orchard House'
  const label = home || !faults ? 'Visit plan' : 'Trip ledger'
  const html = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>${doc}</title>
 <style>
 *{box-sizing:border-box}body{max-width:44rem;margin:auto;background:#fffbf1;color:#253c34;font:18px/1.55 system-ui;padding:1rem}
 a{color:#245144}a,button{display:inline-block;padding:.7rem}button{background:#234338;color:white;border:0;border-radius:.4rem;font:inherit;cursor:pointer}
 :focus-visible{outline:3px solid #8c4625;outline-offset:3px}
 section:target{outline:3px solid #8c4625}nav{display:flex;gap:.5em}section{background:white;border:1px solid #c4cdc6;padding:1rem;border-radius:1rem;margin:1rem 0}
 h1,h2{font-family:Georgia,serif;line-height:1.15} .arrival{background:#e5eee9;padding:.6rem}
 @media(max-width:420px){.arrival{${faults ? 'max-height:2.7rem;overflow:hidden;' : ''}}}
 </style><nav><a href="/">Open day</a><a href="/visit">${label}</a></nav><main>
 ${
   home
     ? `<h1>Meet us in the orchard</h1><p>Join us on Saturday to pick apples and learn how we make cider.</p>
 <p>Children ${faults ? 'over' : 'under'} five enter free.</p>
 <p class="arrival">Arrival instructions<br>Enter through East Gate.</p>
 <a href="/visit#${faults ? 'receipt' : 'arrival'}">Read arrival directions</a>
 <section><h2>Open day date</h2><button id="date" ${faults ? '' : 'aria-label="Show date"'}><span aria-hidden="true">Show date</span></button> <output id="day"></output></section>
 <script>document.querySelector('#date').onclick=()=>{document.querySelector('#day').value='Checking…';setTimeout(()=>document.querySelector('#day').value='Saturday',${faults ? 1450 : 40})}</script>`
     : `<h1>Saturday visit</h1>
 <section id="arrival"><h2>Arrival directions</h2>Follow the apple signs to East Gate. Gates open at ten.</section>
 <section id="receipt"><h2>Receipt</h2><p>Two adult tickets at $8 each. Total $${faults ? 18 : 16}.</p></section>
 <section><h2>Public badge preview</h2><p>River${faults ? ' · member 814' : ''}</p></section>
 <section><h2>Training panel</h2><p id="state">Signed in as River</p><button id="leave">Sign out</button></section>
 <script>document.querySelector('#leave').onclick=()=>{document.querySelector('#leave').remove();document.querySelector('#state').textContent='${faults ? 'Welcome back, River' : 'Signed out'}'}</script>`
 }
 </main></html>`
  return html
}
export async function serve(faults) {
  const s = httpServer((req, res) => {
    if (
      req.headers.host !== '127.0.0.1:' + s.address().port ||
      req.method !== 'GET' ||
      !['/', '/visit'].includes(req.url)
    ) {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy':
        "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    })
    res.end(page(faults, req.url))
  })
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  return { server: s, url: 'http://127.0.0.1:' + s.address().port }
}

export function prepare(folder) {
  mkdirSync(folder, { mode: 0o700 })
  const positive = randomInt(2)
  const builds = [randomUUID(), randomUUID()]
  writeFileSync(
    join(folder, 'coordinator.json'),
    JSON.stringify({ edition, builds, positive }),
    { flag: 'wx', mode: 0o600 },
  )
  return builds
}
export function schedule(folder) {
  const data = JSON.parse(
    readFileSync(join(folder, 'coordinator.json'), 'utf8'),
  )
  if (
    data.edition !== edition ||
    ![0, 1].includes(data.positive) ||
    data.builds.length !== 2 ||
    new Set(data.builds).size !== 2
  )
    throw Error('Wrong benchmark schedule')
  return data
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [op, folder, build] = process.argv.slice(2)
  if (op === 'prepare') console.log(prepare(folder))
  else {
    const { builds, positive } = schedule(folder)
    if (!builds.includes(build)) throw Error('Unknown trial')
    const faults = builds[positive] === build
    if (op === 'serve') console.log(build, (await serve(faults)).url, brief)
    else if (op === 'excerpt') console.log(excerpt(faults))
    else throw Error('Use prepare, serve or excerpt')
  }
}
