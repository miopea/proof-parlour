import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {pollWorker} from './worker.ts'

test('worker finishes an outstanding pull and interrupts idle waits on shutdown',{timeout:3000},async()=>{
 const stop=new AbortController()
 const job=Promise.withResolvers<boolean>()
 let pulls=0,finished=false
 const running=pollWorker(async()=>{
   pulls++
   await job.promise
   finished=true
   return false
 },stop.signal)
 stop.abort()
 assert.equal(finished,false)
 job.resolve(false)
 await running
 assert.equal(finished,true)
 await pollWorker(async()=>{pulls++;return false},stop.signal)
 assert.equal(pulls,1)
 const idle=new AbortController()
 const waiting=pollWorker(async()=>{pulls++;return false},idle.signal)
 await new Promise<void>(resolve=>setImmediate(resolve))
 idle.abort()
 await waiting
 assert.equal(pulls,2)
 await pollWorker(async()=>{pulls++;return false},new AbortController().signal,true)
 assert.equal(pulls,3)
})
import {unzipSync} from 'fflate'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connect,migrate} from './database.ts'
import {hosted} from './hosted.ts'
import {campaign} from './fixtures.ts'
import {fixtureConfig} from './journey.ts'
import {checkBook} from './contract.ts'
import {workspace} from './queue.ts'
import {passageMigration} from './passages.ts'

test('hosted project membership binds staff, runner, settings and inbox without trusting caller scope',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'parlour-scopes-'))
 const open=()=>connect(join(dir,'db'))
 const db=await open()
 await migrate(db)
 await db.query(passageMigration)
 const origin='https://studio.test'
 const keys=['a'.repeat(64),'b'.repeat(64)]
 const hashes=keys.map(key=>createHash('sha256').update(key).digest('hex'))
 const first={org:'org-one',origin,operators:['one'],reviewers:[],runnerHash:hashes[0],open,inboxDays:7}
 const second={org:'org-two',project:'books',operators:['two'],reviewers:[],runnerHash:hashes[1],inboxDays:7}
 assert.throws(()=>hosted(first,[{...second,agents:['one']}]),/Ambiguous/)
 assert.throws(()=>hosted(first,[{...second,runnerHash:hashes[0]}]),/Duplicate/)
 const server=hosted(first,[second]).listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(async()=>{server.close();await db.close();rmSync(dir,{recursive:true,force:true})})
 const addr=server.address()
 assert.ok(addr&&typeof addr!=='string')
 const url='http://127.0.0.1:'+addr.port
 const send=(user:string,path:string,data?:object,key=keys[0])=>fetch(url+path,{
   method:data?'POST':'GET',headers:{origin,'x-ms-client-principal-idp':'aad','x-ms-client-principal-id':user,
     'x-proof-runner':'Bearer '+key,'x-proof-action':path==='/runs'?'synthetic':path.slice(1),
     'sec-fetch-site':'same-origin','content-type':'application/json','x-project':'books'},
   body:data?JSON.stringify({...data,org:second.org,project:'books'}):undefined})
 const entry={id:crypto.randomUUID(),page:'https://example.org/page',quote:'First team only',note:''}
 assert.equal((await send('one','/passages',{action:'import',value:entry,confirmDays:7})).status,200)
 assert.deepEqual(await (await send('two','/reviews')).json(),[])
 assert.equal((await (await send('one','/reviews')).json()).length,1)
 assert.equal((await send('other','/reviews')).status,403)
 assert.equal((await send('two','/runs',{})).status,202)
 assert.equal(await (await send('two','/worker',{action:'pull'},keys[0])).json(),null)
 assert.ok((await (await send('one','/worker',{action:'pull'},keys[1])).json()).lease)
 assert.equal((await (await send('one','/runs')).json()).pending,null)
 assert.equal((await (await send('two','/runs')).json()).pending.state,'running')
})

test('remote review tools require dedicated identities and share scoped leases with REST',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'parlour-remote-'))
 const open=()=>connect(join(dir,'db'))
 const db=await open()
 await migrate(db)
 const options={org:'tenant',operators:['operator'],reviewers:['reader'],origin:'https://studio.test',runnerHash:'c'.repeat(64),open}
 assert.throws(()=>hosted({...options,agents:['operator']}),/separate/)
 const agents=['one','two']
 const server=hosted({...options,agents}).listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
   const addr=server.address()
   assert.ok(addr&&typeof addr==='object')
   const url='http://127.0.0.1:'+addr.port
   async function seed(org:string,project:string){
     const queue=workspace(db,{org,project,role:'operator',reviewer:'operator'})
     const id=crypto.randomUUID()
     await queue.save({id,config:{...campaign,revision:0,retention:'project database'},started:new Date(),engine:'fixture',node:process.version,
       sourceHashes:[],coverage:{documents:0,apiChecks:0,reviewed:0,submissions:0},inventory:[],api:[],journeys:[],
       findings:[{rule:'fixture',evidence:'Untrusted text',locations:[]}]})
     return {id,queue}
   }
   const {id,queue}=await seed('tenant','proofparlour')
   const other=await seed('other','proofparlour'),different=await seed('tenant','different')
   const headers={'content-type':'application/json; charset=utf-8',accept:'application/json, text/event-stream',
     'x-ms-client-principal-idp':'aad','x-ms-client-principal-id':'one',authorization:'Bearer test-fixture'}
   const request=(path:string,data:unknown,extra={})=>fetch(url+path,{method:'POST',headers:{...headers,...extra},body:JSON.stringify(data)})
   const api=(action:string,params={},extra={})=>request('/api/review/'+action,params,extra)
   const rpc=(method:string,params={},extra={})=>request('/mcp',{jsonrpc:'2.0',id:1,method,params},extra)
   const tool=async(name:string,args={})=>(await (await rpc('tools/call',{name:'campaign_'+name,arguments:args})).json()).result
   for(const extra of [{origin:'https://elsewhere.test'},{authorization:''},{cookie:'session=fixture'},
     {'x-ms-client-principal-id':'operator'},{'x-ms-client-principal-id':'unknown'},{'x-ms-client-principal-idp':'other'}]){
     assert.equal((await rpc('tools/list',{},extra)).status,403)
     assert.equal((await api('history',{},extra)).status,403)
   }
   for(const path of ['/reviews','/runs','/setup','/'])assert.equal((await fetch(url+path,{headers})).status,403)
   assert.equal((await fetch(url+'/mcp',{headers})).status,405)
   assert.equal((await rpc('tools/list',{},{accept:'text/html'})).status,406)
   assert.equal((await rpc('tools/list',{}, {'mcp-protocol-version':'unknown'})).status,400)
   assert.equal((await request('/mcp',{jsonrpc:'2.0',method:'notifications/initialized'})).status,202)
   assert.equal((await (await rpc('initialize',{protocolVersion:'2025-11-25'})).json()).result.serverInfo.name,'proofparlour')
   const names=(await (await rpc('tools/list')).json()).result.tools.map((t:any)=>t.name)
   assert.ok(names.includes('campaign_claim'))
   assert.ok(names.includes('campaign_claim_item'))
   for(const action of ['read','run','issue','restore','replay','passages']){
     assert.ok(!names.includes('campaign_'+action))
     assert.equal((await api(action,{id})).status,404)
   }
   assert.equal((await tool('brief',{id,org:'other'})).isError,true)
   for(const target of [other,different]){
     assert.equal((await tool('evidence',{id:target.id,item:'0'})).isError,true)
     assert.equal((await api('brief',{id:target.id})).status,400)
     assert.equal(await (await api('claim',{id:target.id})).json(),null)
     assert.equal(await (await api('claim_item',{id:target.id,item:'0'})).json(),null)
   }
   const status=await (await api('checkin')).json()
   assert.deepEqual(status.runs.map((r:any)=>r.run_id),[id])
   assert.equal(status.automaticInference,false)
   assert.equal(JSON.parse((await tool('brief',{id})).content[0].text).counts.Waiting,1)
   assert.equal((await (await api('evidence',{id,item:'0'})).json()).finding.evidence,'Untrusted text')
   const waiting=(await (await api('brief',{id})).json()).waiting
   assert.deepEqual(waiting.map((j:any)=>j.item),[0])
   assert.deepEqual(Object.keys(waiting[0]).sort(),['item','priority','rule'])
   for(const item of ['','-1','01','1.0',0])assert.equal((await api('claim_item',{id,item})).status,400)
   assert.equal(await (await api('claim_item',{id,item:'1'})).json(),null)
   const {lease}=JSON.parse((await tool('claim_item',{id,item:'0'})).content[0].text)
   assert.equal(await (await api('claim_item',{id,item:'0'},{'x-ms-client-principal-id':'two'})).json(),null)
   assert.deepEqual((await (await api('brief',{id})).json()).waiting,[])
   assert.ok(lease)
   assert.equal(await (await api('claim',{id})).json(),null)
   assert.equal((await api('heartbeat',{lease},{'x-ms-client-principal-id':'two'})).status,400)
   assert.equal((await api('checkpoint',{lease,note:'Review heading'})).status,200)
   const finding={lease,note:'Heading is missing'}
   assert.equal((await api('finding',finding,{'x-ms-client-principal-id':'two'})).status,400)
   const observed=JSON.parse((await tool('finding',finding)).content[0].text)
   assert.equal(observed.added,true)
   assert.deepEqual(await (await api('finding',finding)).json(),{event:observed.event,added:false})
   assert.equal((await queue.read(id)).jobs[0].events.length,1)
   assert.equal((await api('finish',{lease,outcome:'needs-evidence',note:'Missing context'})).status,200)
   assert.equal((await api('finding',finding)).status,400)
   assert.equal((await queue.read(id)).jobs[0].reviewer,'agent:one')
   assert.deepEqual((await (await api('brief',{id})).json()).decisions,{staff:0,agents:1,cli:0})
   assert.deepEqual(await (await api('retests',{id})).json(),[])
   assert.equal((await (await api('brief',{id})).json()).evidenceOpen[0].item,0)
   const pending=await queue.triage(id,0,'retest','Operator-only context',observed.event)
   const retests=await (await api('retests',{id})).json()
   assert.equal(retests[0].item,0)
   assert.ok(!JSON.stringify(retests).includes('Operator-only context'))
   await queue.triage(id,0,'not-reproduced','Heading rendered',pending.event)
   assert.deepEqual((await (await api('brief',{id})).json()).evidenceOpen,[])
   assert.deepEqual(await (await api('retests',{id})).json(),[])
   assert.equal((await tool('release',{lease})).isError,true)
   agents.splice(0,1)
   assert.equal((await rpc('tools/list')).status,403)
 }finally{server.close();await db.close();rmSync(dir,{recursive:true,force:true})}
})

test('App Service operator, reviewer and runner stay in their own scopes',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-hosted-'))
 const open=()=>connect(join(dir,'db'))
 const db=await open()
 await migrate(db)
 await db.close()
 const key=randomBytes(32).toString('hex')
 const origin='https://studio.test'
 const storage=(await import('./blob-fixture.ts')).fixtureBlob()
 const start=()=>hosted({blobs:storage.store,org:'org',operators:['op'],reviewers:['r'],origin,runnerHash:createHash('sha256').update(key).digest('hex'),open})
 let server=start()
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 try{
   const addr=server.address()
   assert.ok(addr&&typeof addr==='object')
   let url='http://127.0.0.1:'+addr.port
   async function recycle(){
     await new Promise<void>(resolve=>server.close(()=>resolve()))
     server=start().listen(0,'127.0.0.1')
     await once(server,'listening')
     const address=server.address()
     assert.ok(address&&typeof address!=='string')
     url='http://127.0.0.1:'+address.port
   }
   const staff=(id:string)=>({'x-ms-client-principal-id':id,'x-ms-client-principal-idp':'aad'})
   const launch=(id:string,from=origin)=>fetch(url+'/runs',{method:'POST',headers:{
     ...staff(id),origin:from,'sec-fetch-site':'same-origin','x-proof-action':'synthetic'}})
   const worker=(action:string,fields={},token=key)=>fetch(url+'/worker',{method:'POST',headers:{
     'X-Proof-Runner':'Bearer '+token,'content-type':'application/json'},body:JSON.stringify({action,...fields})})
   assert.equal((await fetch(url)).status,403)
   assert.deepEqual(await (await fetch(url+'/api/ready')).json(),{ready:true,version:'development'})
   assert.equal((await fetch(url+'/api/ready',{method:'POST'})).status,403)
   assert.equal((await fetch(url+'/runs')).status,403)
   assert.equal((await fetch(url,{headers:staff('other')})).status,403)
   const page=await fetch(url,{headers:staff('r')})
   assert.equal(page.status,200)
   const html=await page.text()
   assert.equal((await fetch(url+'/capture.zip')).status,403)
   assert.equal((await fetch(url+'/capture.zip',{headers:staff('other')})).status,403)
   assert.ok(html.includes('href="/capture-check"'))
   for(const headers of [{},staff('other')])assert.equal((await fetch(url+'/capture-check',{headers})).status,403)
   const practice=await fetch(url+'/capture-check',{headers:staff('r')})
   assert.equal(practice.status,200)
   assert.equal(practice.headers.get('cache-control'),'no-store')
   assert.match(practice.headers.get('content-security-policy')!,/default-src 'none'/)
   const example=await practice.text()
   assert.match(example,/data-proof-private/)
   assert.doesNotMatch(example,/<script|<form|<iframe|<img|https?:/i)
   const download=await fetch(url+'/capture.zip',{headers:staff('r')})
   assert.equal(download.status,200)
   assert.equal(download.headers.get('content-type'),'application/zip')
   const bytes=Buffer.from(await download.arrayBuffer())
   assert.ok(html.includes(createHash('sha256').update(bytes).digest('hex')))
   const files=unzipSync(bytes)
   const manifest=JSON.parse(Buffer.from(files['manifest.json']).toString())
   assert.ok(html.includes('Download Capture '+manifest.version))
   assert.ok(files[manifest.action.default_icon[16]])
   assert.ok(files['assets/percy-curious-icon.svg'])
   assert.equal(Object.keys(files).length,14)
   assert.ok(html.includes('<title>The Proof Parlour · Proofs</title>'))
   assert.ok(html.includes('<small>Hosted workspace</small>'))
   assert.ok(html.includes('>The Proof Parlour</b>'))
   const policy=page.headers.get('content-security-policy')!
   assert.ok(policy.includes("img-src 'self'"))
   assert.ok(policy.includes("script-src 'sha256-"+createHash('sha256').update(html.split('<script>')[1].split('</script>')[0].replaceAll('\r\n','\n')).digest('base64')+"'"))
   assert.equal((await fetch(url+'/assets/percy-curious.svg')).status,403)
   for(const face of ['curious','focused','aha','skeptical','delighted','sleepy']){
     for(const variant of ['','-icon']){
       const image=await fetch(url+'/assets/percy-'+face+variant+'.svg',{headers:staff('r')})
       assert.equal(image.headers.get('content-type'),'image/svg+xml')
       assert.equal(image.headers.get('x-content-type-options'),'nosniff')
       const svg=await image.text()
       assert.match(svg,/id="monocle"/)
       assert.doesNotMatch(svg,/<image|<script|<foreignObject|href=|onload=/i)
     }
   }
   for(const path of ['percy-curious.svg?x','percy-unknown.svg','%2e%2e%2fhosted.ts','modern-original.svg']){
     assert.equal((await fetch(url+'/assets/'+path,{headers:staff('op')})).status,404)
   }
   assert.equal((await launch('r')).status,403)
   assert.equal((await fetch(url+'/passages',{method:'POST',headers:{...staff('op'),origin,
     'sec-fetch-site':'same-origin','x-proof-action':'passages','content-type':'application/json'},
     body:JSON.stringify({action:'import'})})).status,403)
   assert.equal((await fetch(url+'/setup',{headers:staff('r')})).status,403)
   const reconcile=(id:string,action:string)=>fetch(url+'/reconcile',{method:'POST',headers:{
     ...staff(id),origin,'sec-fetch-site':'same-origin','x-proof-action':'reconcile','content-type':'application/json'},
     body:JSON.stringify({action,id:'latest',value:'previous'})})
   assert.equal((await reconcile('r','preview')).status,403)
   assert.equal((await reconcile('op','record')).status,403)
   assert.equal((await reconcile('op','preview')).status,409)
   const setup=await (await fetch(url+'/setup',{headers:staff('op')})).json()
   assert.equal(setup.revision,0)
   for(const action of ['setup','issues']){
     const response=await fetch(url+'/'+action,{method:'POST',headers:{...staff('r'),origin,'sec-fetch-site':'same-origin',
       'x-proof-action':action,'content-type':'application/json'},body:JSON.stringify({action:action==='setup'?'book':'owner'})})
     assert.equal(response.status,403)
   }
   assert.equal((await launch('op','https://other.test')).status,403)
   assert.equal((await worker('pull',{},'bad')).status,403)
   assert.equal((await worker('history')).status,400)
   const {queued}=await (await launch('op')).json()
   assert.ok(queued)
   assert.equal((await launch('op')).status,409)
   const job=await (await worker('pull')).json()
   assert.equal(job.id,queued)
   assert.equal(await (await worker('pull')).json(),null)
   const report={id:job.id,config:{...campaign,revision:0,retention:'project database'},started:new Date(),
     engine:'fixture',node:process.version,sourceHashes:[],coverage:{documents:0,apiChecks:0,reviewed:0,submissions:0},
     findings:[],journeys:[],inventory:[],api:[]}
   const {lease}=job
   await recycle()
   assert.equal(await (await worker('pull')).json(),null)
   assert.equal((await worker('complete',{lease:'expired',report})).status,409)
   assert.equal((await worker('complete',{lease,report:{...report,config:{...report.config,start:'https://other.test'}}})).status,400)
   assert.equal((await worker('complete',{lease,report})).status,400)
   const inventory=campaign.builds.flatMap((build,i)=>campaign.viewports.flatMap(v=>
     [campaign.pages[0],campaign.pages[1],campaign.pages[2+i]].map(route=>({
       route,viewport:v.name,build,status:200,language:'en',persona:'visitor',template:'library',contentHash:'c'.repeat(64),collectedAt:new Date()
     }))))
   const api=campaign.builds.flatMap(build=>campaign.api.map(endpoint=>({build,endpoint,status:200,elapsedMs:1,
     ...checkBook({body:'{"id":1,"title":"Field notes"}',status:200,elapsedMs:1,mediaType:'application/json'})})))
   const complete={...report,inventory,api,coverage:{...report.coverage,documents:inventory.length,apiChecks:api.length}}
   assert.equal((await worker('complete',{lease,report:{...complete,inventory:inventory.map((p,i)=>i?p:inventory[1])}})).status,400)
   assert.equal((await worker('complete',{lease,report:complete})).status,200)
   await recycle()
   assert.equal((await worker('complete',{lease,report})).status,409)
   const data=await (await fetch(url+'/runs',{headers:staff('r')})).json()
   assert.equal(data.history[0].run_id,queued)
   const snapshot=(action:string,fields={},who='op')=>fetch(url+'/evidence',{method:'POST',headers:{
     ...staff(who),origin,'sec-fetch-site':'same-origin','x-proof-action':'evidence','content-type':'application/json'},
     body:JSON.stringify({action,id:queued,...fields})})
   assert.equal((await snapshot('preview',{},'r')).status,403)
   assert.equal((await snapshot('preview',{project:'other'})).status,409)
   const plan=await (await snapshot('preview')).json()
   assert.equal(plan.pages,inventory.length)
   const consent={approval:plan.approval}
   assert.equal((await snapshot('save',{approval:'0'.repeat(64)})).status,409)
   assert.equal((await snapshot('save',consent,'r')).status,403)
   assert.equal(storage.methods.length,0)
   assert.equal((await (await snapshot('save',consent)).json()).state,'saved')
   assert.equal((await (await snapshot('save',consent)).json()).state,'verified')
   await recycle()
   assert.equal((await (await snapshot('verify',consent)).json()).state,'verified')
   storage.alter()
   assert.equal((await snapshot('verify',consent)).status,409)
   assert.equal((await snapshot('delete',consent)).status,409)
   assert.ok(!storage.methods.includes('DELETE'))
   assert.equal((await fetch(url+'/summary/'+queued,{headers:staff('r')})).status,403)
   const links=(role:string)=>fetch(url+'/report-links',{method:'POST',headers:{
     ...staff(role),origin,'sec-fetch-site':'same-origin','x-proof-action':'report-links','content-type':'application/json'},
     body:JSON.stringify({id:queued,action:'index'})})
   assert.equal((await links('r')).status,403)
   assert.deepEqual((await (await links('op')).json()).records,[])
   const summary=await (await fetch(url+'/summary/'+queued,{headers:staff('op')})).json()
   assert.equal(summary.collection.documents,inventory.length)
   assert.doesNotMatch(JSON.stringify(summary),/https?:|lease|visitor|press\.test/)
   assert.equal(data.canLaunch,false)
   assert.equal(data.pending,null)
   assert.ok(!JSON.stringify(data).includes(lease))
   const second=await (await launch('op')).json()
   const task=await (await worker('pull')).json()
   const where={route:campaign.start,viewport:'desktop',build:campaign.builds[0]}
   const row={...where,status:200,language:'en',persona:'visitor',template:'library',contentHash:'c'.repeat(64),collectedAt:new Date()}
   const source={...complete,id:second.queued,
     journeys:[{...where,state:'discovered',destination:campaign.pages[1]},{...where,state:'blocked',reason:'form requires review'}]}
   assert.equal((await worker('complete',{lease:task.lease,report:source})).status,200)
   const {proposals}=await (await fetch(url+'/runs/'+source.id,{headers:staff('r')})).json()
   assert.equal(proposals.length,1)
   const replay=(who:string,approval:string)=>fetch(url+'/replay',{method:'POST',headers:{...staff(who),
     origin,'sec-fetch-site':'same-origin','content-type':'application/json','x-proof-action':'replay'},
     body:JSON.stringify({id:source.id,approval})})
   assert.equal((await replay('r',proposals[0].approval)).status,403)
   assert.equal((await replay('op','wrong')).status,409)
   assert.equal((await replay('op',proposals[0].approval)).status,202)
   const assignment=await (await worker('pull')).json()
   assert.ok(!JSON.stringify(assignment).includes('https://'))
   const config={...fixtureConfig(assignment.revision),retention:'project database'}
   const reply={...report,id:assignment.id,config}
   const finish=(report:unknown)=>worker('complete',{lease:assignment.lease,report})
   assert.equal((await finish({...reply,config:source.config})).status,400)
   assert.equal((await finish(reply)).status,400)
   assert.equal((await finish({...reply,inventory:[row,{...row,route:campaign.pages[1]}],
     coverage:{...report.coverage,documents:2}})).status,200)
 }finally{server.close();rmSync(dir,{recursive:true,force:true})}
})
