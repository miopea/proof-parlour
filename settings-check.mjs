import { build } from './web/node_modules/esbuild/lib/main.js'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const js = await build({
  stdin: {
    loader: 'tsx',
    resolveDir: process.cwd() + '/web',
    contents: `
import React from 'react'
import {createRoot} from 'react-dom/client'
import {Directory} from './catalog'
import {useUpdates} from './updates'
const project={id:'p',name:'Example',workspace:'w',destination:'team-reports',domains:['example.test'],repositories:[],aliases:[],environments:[],sources:[{key:'a',name:'Primary'},{key:'b',name:'Second'}],proofs:[],standards:{editorial:'Original'},instructions:'Short'}
const catalog={version:1,projects:[project],workspaces:[{id:'w',name:'Example workspace'}],connections:['a'],staffSites:{a:'Example site'}}
window.calls=[]
const api=async(path,data)=>{
 if(path!='/reporting')throw Error(path)
 if(data.action==='catalog')return {...catalog}
 window.calls.push(data)
 Object.assign(project,data)
 catalog.version++
 return {...catalog,id:'p'}
}
function Test(){
 const [c,update]=React.useState(catalog)
 const updates=useUpdates(true,async()=>{window.checks=(window.checks||0)+1;return {current:'1.0.0',latest:'1.1.0',available:true}})
 return <Directory panels={{Application:updates.panel,'Run defaults':'Limits',Schedule:'Schedule',Rules:'Edit rules'}} c={c} home={{project:'a',monitors:[],investigations:[]}} api={api} installed={true} go={()=>{}} update={update}/>
}
createRoot(document.body).render(<Test/>)
`,
  },
  bundle: true,
  write: false,
  loader: { '.css': 'empty' },
})
const b = await chromium.launch({
  channel: process.env.PROOF_BROWSER_CHANNEL || 'chromium',
})
try {
  const p = await b.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(3000)
  await p.route('**/*', (r) =>
    r.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta name="viewport" content="width=device-width"><body></body>',
    }),
  )
  await p.goto('http://localhost/')
  await p.addStyleTag({
    content:
      readFileSync('web/app.css', 'utf8') +
      readFileSync('web/settings.css', 'utf8'),
  })
  await p.addScriptTag({ content: js.outputFiles[0].text })
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  for (const width of [1280, 390]) {
    await p.setViewportSize({ width, height: 840 })
    await click('Finish setup')
    await p.getByText('Copy authorization request').waitFor()
    assert.equal(
      await p.evaluate(() => document.documentElement.scrollWidth),
      width,
    )
    await click('General')
    await p.getByLabel('Project name').fill('Example')
    await click('Standards')
    assert.equal(
      await p.getByLabel('House style and terminology').inputValue(),
      'Original',
    )
    await click('Save changes')
    await click('Find a setting')
    await p.getByLabel('Search settings').fill('YAML')
    await click('Rules')
    await p.getByText('Edit rules').waitFor()
    await click('Projects')
  }
  await click('Find a setting')
  await click('Application')
  assert.equal(await p.evaluate(() => window.checks), undefined)
  await p.getByRole('checkbox').check()
  await p.getByText(/Version 1.1.0 is available/).waitFor()
  await click('Check now')
  assert.equal(await p.evaluate(() => window.checks), 2)
  const calls = await p.evaluate(() => window.calls)
  assert.equal(calls.length, 2)
  assert.ok(
    calls.every(
      (x) =>
        x.action === 'project-save' &&
        x.destination === 'team-reports' &&
        x.instructions === 'Short' &&
        x.standards.editorial === 'Original',
    ),
  )
  assert.deepEqual(errors, [])
  console.log('Settings navigation, saved fields and responsive layout passed')
} finally {
  await b.close()
}
