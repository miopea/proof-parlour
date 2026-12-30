import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync,existsSync} from 'node:fs'
import {reviewChanges,previewChanges,fetchChanges} from './changes.ts'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {connect,migrate,localActivity,trackLocal} from './database.ts'
import {authenticate,issue,local} from './queue.ts'
import {campaign} from './fixtures.ts'
import {spawnSync} from 'node:child_process'
import {randomBytes,createHash} from 'node:crypto'
import {verifyWake} from './routing.ts'
import {evidenceFiles} from './evidence.ts'
import {encode,initial} from './settings.ts'
import {staffInbox,passageMigration} from './passages.ts'
import {approveJourney,fixtureConfig,journeys} from './journey.ts'

test('CLI activity links to a run and clears after failure or expiry',async()=>{
 const db=await connect(':memory:')
 try{
   await migrate(db)
   await assert.rejects(trackLocal(db,'publication',async id=>{
     const pending=await localActivity(db)
     assert.equal(pending?.id,id)
     assert.equal(pending?.kind,'publication')
     throw Error('interrupted')
   }),/interrupted/)
   assert.equal(await localActivity(db),undefined)
   await db.query("INSERT INTO local_activity VALUES('old','sample',0,1)")
   assert.equal(await localActivity(db),undefined)
   assert.equal(await trackLocal(db,'sample',async()=>42),42)
   assert.equal(await localActivity(db),undefined)
 }finally{await db.close()}
})

test('journey approval binds the build, viewport, source and current limits',()=>{
 const where={build:campaign.builds[0],viewport:'desktop',route:campaign.start}
 const source={...sample(),inventory:[{...where,status:200,language:'en',persona:'visitor',template:'library',
   contentHash:'b'.repeat(64),collectedAt:new Date().toISOString()}],journeys:[
     {...where,state:'blocked',destination:campaign.pages[1]},
     {...where,state:'discovered',destination:'https://outside.test/'},
     {...where,state:'discovered',destination:campaign.pages[2]}]}
 assert.deepEqual(journeys(source,initial),[])
 source.journeys.push({...where,state:'discovered',destination:campaign.pages[1]})
 const [{approval}]=journeys(source,initial)
 assert.throws(()=>approveJourney(source,{...initial,revision:1},approval))
 assert.throws(()=>approveJourney({...source,id:crypto.randomUUID()},initial,approval))
 assert.throws(()=>approveJourney(source,{...initial,settings:{...initial.settings,maxPagesPerJourney:1}},approval))
 const job=approveJourney(source,initial,approval)
 assert.deepEqual(fixtureConfig(job).pages,campaign.pages.slice(0,2))
 assert.throws(()=>fixtureConfig({...job,replay:{...job.replay!,length:3}}))
})

function sample(){
 return {id:crypto.randomUUID(),started:new Date(),engine:'fixture',node:process.version,
   config:{...campaign,revision:0,retention:'local database' as const},sourceHashes:[],
   coverage:{documents:0,apiChecks:0,submissions:0,reviewed:0},inventory:[],journeys:[],api:[],
   findings:[{rule:'test',evidence:'Example evidence',locations:[]}]}
}

test('CLI and stdio MCP enforce team membership and reject scope overrides',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-team-'))
 const file=join(dir,'db')
 const db=await connect(file)
 try{
   await migrate(db)
   const role='operator',project='p',reviewer='member'
   const token=await issue(db,{org:'one',role,project,reviewer})
   const outsider=await issue(db,{org:'two',role,project,reviewer})
   const queue=await authenticate(db,token)
   const report=sample()
   await queue.save(report)
   function command(member:string,args:string[],input=''){
     return spawnSync(process.execPath,['work.ts','--team',...args],{encoding:'utf8',input,
       env:{...process.env,PROOF_TEAM_DB:file,PROOF_MEMBER:member,OPENAI_API_KEY:'unused'}})
   }
   function call(member:string,name:string,args:object){
     const input=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'campaign_'+name,arguments:args}})
     const res=command(member,['mcp'],input+'\n')
     assert.equal(res.status,0,res.stderr)
     return JSON.parse(res.stdout).result
   }
   const id=report.id
   assert.equal(command(outsider,['read',id]).status,1)
   assert.equal(command('', ['history']).status,1)
   assert.equal(call(outsider,'read',{id}).isError,true)
   assert.equal(call(token,'read',{id,org:'two'}).isError,true)
   assert.equal(call(outsider,'claim',{id}).content[0].text,'null')
   const {lease}=JSON.parse(call(token,'claim',{id}).content[0].text)
   assert.ok(lease)
   assert.equal(call(outsider,'finish',{lease,outcome:'confirmed',note:'bad'}).isError,true)
   assert.equal(command(token,['finish',lease,'confirmed','different channel']).status,1)
   const twin=await issue(db,{org:'one',role,project,reviewer})
   assert.equal(call(twin,'finish',{lease,outcome:'confirmed',note:'different credential'}).isError,true)
   assert.ok(!call(token,'checkpoint',{lease,note:'inspect'}).isError)
   assert.ok(!call(token,'finish',{lease,outcome:'dismissed',note:'by design'}).isError)
   assert.equal((await queue.read(id)).jobs[0].outcome,'dismissed')
   const decisions={staff:0,agents:1,cli:0}
   assert.deepEqual(JSON.parse(call(token,'brief',{id}).content[0].text).decisions,decisions)
   assert.deepEqual((await queue.inspect(id)).decisions,decisions)
   const summary=(await queue.summary(id)).review
   assert.equal(summary.staff,0)
   assert.equal(summary.agents,1)
   const copy=await authenticate(db,await issue(db,{org:'one',role,project:'copy',reviewer}))
   const saved=await queue.backup()
   assert.ok(!JSON.stringify(saved).includes(token))
   await copy.restore(saved)
   assert.deepEqual((await copy.read(id)).decisions,decisions)
   const next=sample()
   await queue.save(next)
   const assigned=await queue.claim(next.id)
   assert.equal(call(token,'release',{lease:assigned!.lease}).isError,true)
   await queue.finish(assigned!.lease,'confirmed','Manual review')
   assert.deepEqual((await queue.read(next.id)).decisions,{staff:1,agents:0,cli:0})
 }finally{await db.close();rmSync(dir,{recursive:true,force:true})}
})

for(const backend of ['sqlite','postgres']){
 test(backend+' membership, concurrent leases, recovery, stale builds and restart',
   {skip:backend==='postgres'&&!process.env.PROOF_TEST_POSTGRES},async()=>{
   const dir=mkdtempSync(join(tmpdir(),'proof-queue-'))
   const target=backend==='sqlite'?join(dir,'db'):process.env.PROOF_TEST_POSTGRES!
   const a=await connect(target),b=await connect(target)
   try{
     await migrate(a)
     await migrate(b)
     const org=crypto.randomUUID(),project='books'
     await a.query(passageMigration)
     const inbox=staffInbox(a,{org,project,reviewer:'a'},7)
     const colleague=staffInbox(b,{org,project,reviewer:'b'},7)
     const foreign=staffInbox(b,{org:org+'2',project,reviewer:'b'},7)
     const entry={id:crypto.randomUUID(),quote:'Synthetic quote',page:'https://books.test/page',note:''}
     await assert.rejects(inbox.submit({...entry,page:entry.page+'?key=private'}))
     assert.equal((await inbox.submit(entry)).added,1)
     assert.equal((await inbox.submit(entry)).added,0)
     await assert.rejects(colleague.submit(entry),/conflict/)
     assert.deepEqual(await inbox.submit({...entry,id:crypto.randomUUID()}),{added:0,receipt:entry.id})
     assert.deepEqual(await foreign.list(),[])
     assert.equal(await foreign.claim(entry.id),null)
     const claims=await Promise.all([inbox.claim(entry.id),colleague.claim(entry.id)])
     assert.equal(claims.filter(Boolean).length,1)
     const token=claims.find(Boolean)!.lease
     assert.ok(!JSON.stringify(await inbox.list()).includes(token))
     await assert.rejects((claims[0]?colleague:inbox).complete(token,'Wrong reviewer'),/expired/)
     await a.query('UPDATE staff_passages SET expires=0 WHERE id=$1',entry.id)
     await assert.rejects((claims[0]?inbox:colleague).complete(token,'Late'),/expired/)
     const retry=await inbox.claim(entry.id)
     await inbox.complete(retry!.lease,'Observed')
     assert.equal((await colleague.list())[0].result,'Observed')
     await a.query('UPDATE staff_passages SET remove_at=0 WHERE id=$1',entry.id)
     assert.deepEqual(await inbox.list(),[])
     assert.deepEqual(await a.query('SELECT id FROM staff_passages WHERE id=$1',entry.id),[])
     const mirror=staffInbox(b,{org,project,reviewer:'a'},7)
     const concurrent=await Promise.all([inbox.submit({...entry,id:crypto.randomUUID()}),mirror.submit({...entry,id:crypto.randomUUID()})])
     assert.equal(new Set(concurrent.map(r=>r.receipt)).size,1)
     assert.equal(concurrent.reduce((total,r)=>total+r.added,0),1)
     assert.equal((await colleague.submit({...entry,id:crypto.randomUUID()})).added,1)
     const distinct={...entry,id:crypto.randomUUID(),note:'Separate observation'}
     assert.equal((await inbox.submit(distinct)).added,1)
     await assert.rejects(inbox.submit({...entry,id:distinct.id}),/conflict/)
     assert.equal((await inbox.list()).length,3)
     const admin=await issue(a,{org,project,reviewer:'a',role:'operator'})
     const operator=await authenticate(a,admin)
     const peer=await authenticate(b,await issue(a,{org,project,reviewer:'b',role:'reviewer'}))
     const scoped=(project:string)=>issue(a,{org,project,reviewer:'operator',role:'operator'}).then(t=>authenticate(a,t))
     {
       const visits=await scoped('visits')
       const report=sample()
       const where={route:campaign.start,viewport:'phone',build:campaign.builds[0]}
       const page={...where,status:200,persona:'visitor',language:'en',template:'library',contentHash:'a'.repeat(64),collectedAt:new Date().toISOString()}
       const inventory=[page,{...page,build:campaign.builds[1]},{...page,viewport:'desktop'},{...page,route:campaign.pages[1],status:404}]
       await visits.save({...report,inventory,coverage:{...report.coverage,documents:4},findings:[
         {rule:'one',evidence:'Sensitive example',locations:[where,where]},
         {rule:'two',evidence:'Second example',locations:[{...where,build:{guide:where.build.guide,press:where.build.press}}]}]})
       const detail=await visits.inspect(report.id)
       assert.deepEqual(detail.visits,[[0,1],[],[],[]])
       assert.equal(detail.pages.withWaiting,1)
       const claim=await visits.claim(report.id,1)
       await visits.finish(claim!.lease,'needs-evidence','Private request')
       const summary=await visits.summary(report.id)
       assert.deepEqual(summary.collection.pages,{withFindings:1,withWaiting:1,withOpenEvidence:1,withStaffDecisions:1,
         withAgentDecisions:0,withCliDecisions:0,unsuccessful:1})
       assert.doesNotMatch(JSON.stringify(summary),/press.test|example|Private request/)
     }
     const feedback=await scoped('feedback')
     const check=sample()
     await feedback.save(check)
     const ticket=await feedback.claim(check.id)
     await feedback.finish(ticket!.lease,'needs-evidence','Check interaction')
     assert.equal((await feedback.summary(check.id)).review.evidenceOpen,1)
     await assert.rejects(feedback.triage(check.id,0,'not-reproduced','Visible','0'),/Retest required/)
     const pendingCheck=await feedback.triage(check.id,0,'retest','Check focus','0')
     await feedback.triage(check.id,0,'not-reproduced','Panel received focus',pendingCheck.event)
     const followupCounts={requested:0,verified:0,reopened:0,notReproduced:1}
     assert.deepEqual((await feedback.summary(check.id)).verification,followupCounts)
     const recovered=await scoped('feedback-restored')
     const followupArchive=await feedback.backup()
     await assert.rejects(recovered.restore({...followupArchive,events:followupArchive.events.slice(1)}),/Invalid retest history/)
     await recovered.restore(followupArchive)
     assert.deepEqual((await recovered.summary(check.id)).verification,followupCounts)
     const restoredReview=(await recovered.summary(check.id)).review
     assert.equal(restoredReview.needsEvidence,1)
     assert.equal(restoredReview.evidenceOpen,0)
     assert.equal((await recovered.read(check.id)).jobs[0].outcome,'needs-evidence')
     const exceptions=await scoped('exceptions')
     const ledger=await scoped('ledger')
     const source=await scoped('source')
     const builds=[{publication:'a'.repeat(40)},{publication:'b'.repeat(40)}]
     const visitor=sample()
     const saved=join(dir,'comparison.json')
     await source.save({...visitor,config:{...visitor.config,environment:'publication',persona:'visitor',builds,
       pages:['https://example.org/','https://example.org/'],viewports:campaign.viewports.filter(v=>v.name==='phone')},
       inventory:builds.map(build=>({route:'https://example.org/',viewport:'phone',build,status:200,language:'en',persona:'visitor',
         template:'article',contentHash:'f'.repeat(64),collectedAt:new Date().toISOString()}))})
     await assert.rejects(reviewChanges(source,visitor.id,saved),/independent/)
     await assert.rejects(reviewChanges(peer,visitor.id,saved),/Operator/)
     const repo='example/book'
     await assert.rejects(previewChanges(source,visitor.id,repo),/independent/)
     await assert.rejects(previewChanges(peer,visitor.id,repo),/Operator/)
     const claimSource=await source.claim(visitor.id)
     await source.finish(claimSource!.lease,'confirmed','Observed on phone')
     const data={base_commit:{sha:builds[0].publication},total_commits:1,commits:[{sha:builds[1].publication}],
       files:[{filename:'book.html',status:'modified',additions:1,deletions:2,patch:'private source'}]}
     writeFileSync(saved,JSON.stringify(data))
     const reviewed=await source.read(visitor.id)
     const partial={...source,read:async()=>({...reviewed,report:{...reviewed.report,inventory:reviewed.report.inventory.slice(1)}})}
     await assert.rejects(previewChanges(partial,visitor.id,repo),/complete visitor/)
     const automated={...source,read:async()=>({...reviewed,jobs:reviewed.jobs.map(j=>({...j,decisionSource:'agents'}))})}
     await assert.rejects(previewChanges(automated,visitor.id,repo),/independent/)
     {
     const plan=await previewChanges(source,visitor.id,repo)
     const live={...data,status:'ahead',merge_base_commit:data.base_commit}
     let reads=0
     const credential=()=>{reads++;return 'fixture-token'}
     const run=(request:typeof fetch)=>fetchChanges(source,visitor.id,repo,plan.approval,request,credential)
     for(const invalid of ['example/..','example/.','example/name?query','https://example.com']){
       await assert.rejects(previewChanges(source,visitor.id,invalid),/OWNER/)
     }
     await assert.rejects(fetchChanges(source,visitor.id,'example/other',plan.approval,async()=>Response.json(live),credential),/approve/)
     const other={...source,wakeScope:()=>({...source.wakeScope(),org:'other'})}
     await assert.rejects(fetchChanges(other,visitor.id,repo,plan.approval,async()=>Response.json(live),credential),/approve/)
     assert.equal(reads,0)
     const result=await run(async(url,init)=>{
       assert.equal(url,'https://api.github.com/repos/example/book/compare/'+builds.map(b=>b.publication).join('...'))
       assert.equal(init?.redirect,'error')
       assert.ok(init?.signal)
       assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer fixture-token')
       return Response.json(live)
     })
     assert.equal(reads,1)
     assert.equal(result.files[0].filename,'book.html')
     assert.doesNotMatch(JSON.stringify(result),/private source|fixture-token/)
     await assert.rejects(run(async()=>Response.json({...live,status:'diverged'})),/forward/)
     await assert.rejects(run(async()=>Response.json({...live,merge_base_commit:data.commits[0]})),/forward/)
     await assert.rejects(run(async()=>new Response(new Uint8Array(8388609))),/8 MiB/)
     await assert.rejects(run(async()=>{throw Error('fixture-token')}),{message:'GitHub comparison unavailable or exceeds 8 MiB'})
     await assert.rejects(run(async()=>new Response('private',{status:403})),/unavailable/)
     await assert.rejects(run(async()=>{
       await source.triage(visitor.id,0,'confidence','high','0')
       return Response.json(live)
     }),/Review changed/)
     }
     const diff=await reviewChanges(source,visitor.id,saved)
     assert.equal(diff.files.length,1)
     assert.doesNotMatch(JSON.stringify(diff),/private source/)
     for(const commits of [data.commits,[data.commits[0],data.commits[0]],[data.base_commit,data.commits[0]]]){
       writeFileSync(saved,JSON.stringify({...data,total_commits:2,commits}))
       await assert.rejects(reviewChanges(source,visitor.id,saved),/complete/)
     }
     data.commits[0].sha='c'.repeat(40)
     writeFileSync(saved,JSON.stringify(data))
     await assert.rejects(reviewChanges(source,visitor.id,saved),/match/)
     const pair=[crypto.randomUUID(),crypto.randomUUID()]
     const observedPage={build:campaign.builds[0],viewport:'desktop',route:campaign.start,status:200,
       language:'en',persona:'visitor',template:'article',contentHash:'a'.repeat(64),collectedAt:'2026-01-01T00:00:00.000Z'}
     for(const run of pair){
       const where={build:campaign.builds[0],viewport:'desktop',route:campaign.start}
       const collectedAt=run===pair[0]?observedPage.collectedAt:'2026-01-02T00:00:00.000Z'
       await ledger.save({...sample(),id:run,inventory:[{...observedPage,collectedAt}],findings:['missing-title','word-choice'].map(rule=>({rule,evidence:'Observed',locations:[where]}))})
       assert.equal(await ledger.claim(run,99),null)
       await assert.rejects(ledger.claim(run,-1))
       for(const item of [1,0]){
         const job=(await ledger.claim(run,item))!
         assert.equal(await ledger.claim(run,item),null)
         assert.equal(job.item,item)
         const first=await ledger.finding(job.lease,'Observed')
         assert.equal((await ledger.finding(job.lease,'Observed')).added,false)
         await ledger.finish(job.lease,'confirmed','Reproduced in fixture')
         await assert.rejects(ledger.finding(job.lease,'Late'),/expired/)
         await ledger.triage(run,item,'confidence','high',first.event)
       }
     }
     for(const inventory of [[],[observedPage],[{...observedPage,status:404,collectedAt:'2026-01-03T00:00:00.000Z'}]]){
       const copy=sample()
       await ledger.save({...copy,inventory,findings:(await ledger.read(pair[0])).report.findings.slice(0,1)})
       const job=(await ledger.claim(copy.id,0))!
       await ledger.finish(job.lease,'confirmed','Fixture')
       const held=await ledger.reconcile(pair[0],copy.id)
       assert.ok('items' in held)
       assert.equal(held.items[0].hold,'Independent page observations required')
       const reverse=await ledger.reconcile(copy.id,pair[0])
       assert.ok('items' in reverse)
       assert.equal(reverse.items[0].hold,'Independent page observations required')
       assert.deepEqual((await ledger.reconcile(pair[0],copy.id,held.sha256)).receipts,[])
     }
     const recording=await ledger.reconcile(pair[0],pair[1])
     assert.ok('sha256' in recording&&recording.sha256)
     assert.deepEqual(recording.items.map(row=>row.comparison),['Repeated','Repeated'])
     assert.deepEqual(recording.absent,[])
     await assert.rejects(peer.summary(pair[0]),/Operator/)
     await assert.rejects(operator.summary(pair[0]),/unavailable/)
     const counts=await ledger.summary(pair[0])
     assert.equal(counts.review.confirmed,2)
     assert.doesNotMatch(JSON.stringify(counts),/Observed|Reproduced in fixture|missing-title|word-choice|https?:/)
     await assert.rejects(ledger.reconcile(pair[0],pair[1],'bad'),/Review/)
     const result=await ledger.reconcile(pair[0],pair[1],recording.sha256)
     assert.equal(result.receipts?.length,1)
     assert.equal(result.held,1)
     assert.equal((await ledger.reconcile(pair[0],pair[1],recording.sha256)).receipts?.[0].added,0)
     {
       const receipt=result.receipts![0].receipt
       const legacy=createHash('sha256').update(JSON.stringify([campaign.name,campaign.standards,'missing-title','Observed',
         [[campaign.start,'desktop',...Object.values(campaign.builds[0])]]])).digest('hex')
       await a.query('UPDATE local_reports SET fingerprint=$1 WHERE receipt=$2',legacy,receipt)
       assert.deepEqual(await ledger.record(pair[0],0),{receipt,added:0})
       const file=JSON.parse(JSON.stringify(await ledger.reportLinks(pair[0],'index')))
       assert.doesNotMatch(JSON.stringify(file),/Observed|Reproduced|missing-title|https?:/)
       assert.equal(file.records.length,2)
       await assert.rejects(peer.reportLinks(pair[0],'index'),/Operator/)
       await assert.rejects(operator.reportLinks(pair[0],'index'),/unavailable/)
       const preview=()=>ledger.reportLinks(pair[1],'preview',file)
       const [one,two]=file.records
       one.reference='https://example.test'
       await assert.rejects(preview(),/Invalid/)
       one.reference='REF-1'
       file.records.push(one)
       await assert.rejects(preview(),/Duplicate/)
       file.records.pop()
       const plan=await preview()
       assert.ok('sha256' in plan)
       const last=(await ledger.read(pair[1])).jobs[0].events.at(-1).id
       await ledger.triage(pair[1],0,'comment','Review again',last)
       await assert.rejects(ledger.reportLinks(pair[1],'apply',file,plan.sha256),/Preview/)
       const fresh=await preview()
       assert.ok('sha256' in fresh)
       assert.deepEqual(await ledger.reportLinks(pair[1],'apply',file,fresh.sha256),{added:1})
       const retry=await preview()
       assert.ok('added' in retry&&retry.added===0)
       assert.equal((await ledger.read(pair[0])).jobs[0].events.at(-1).value,'REF-1')
       one.reference='REF-2'
       two.reference='REF-3'
       const conflict=await preview()
       assert.ok('conflicts' in conflict&&conflict.conflicts===1)
       await assert.rejects(ledger.reportLinks(pair[1],'apply',file,conflict.sha256),/Preview/)
       assert.equal((await ledger.read(pair[1])).jobs[1].events.at(-1).action,'confidence')
       for(const variant of [{config:{...sample().config,persona:'reader'}},{engine:'other'}]){
         const run={...sample(),...variant,findings:(await ledger.read(pair[0])).report.findings}
         await ledger.save(run)
         const lease=(await ledger.claim(run.id,0))!.lease
         await ledger.finish(lease,'confirmed','Scope test')
         assert.notEqual((await ledger.record(run.id,0)).receipt,receipt)
         await assert.rejects(ledger.reportLinks(run.id,'preview',file),/No exact/)
       }
     }
     const changed=sample()
     await ledger.save({...changed,engine:'different',findings:[
       {rule:'missing-title',evidence:'Observed',locations:[{build:campaign.builds[0],viewport:'desktop',route:campaign.start}]},
       {rule:'lost-links',evidence:'Additional observation',locations:[]}]})
     const compared=await ledger.reconcile(pair[0],changed.id)
     assert.ok('items' in compared&&compared.items)
     assert.deepEqual(compared.items.map(row=>row.comparison),['Scope changed','New'])
     assert.deepEqual(compared.absent,[{item:1,rule:'word-choice',retestReason:'Comparison settings changed'}])
     const location={build:campaign.builds[0],viewport:'desktop',route:campaign.start}
     const visit={...location,status:200,language:'en',persona:'visitor',template:'article',
       contentHash:'a'.repeat(64),collectedAt:new Date().toISOString()}
     for(const [inventory,reason] of [
       [[], 'Missing or ambiguous page observation'],
       [[{...visit,build:campaign.builds[1]}],'Missing or ambiguous page observation'],
       [[{...visit,status:404}],'Page request unsuccessful'],
       [[visit],null]
     ] as const){
       const next=sample()
       await ledger.save({...next,inventory:[...inventory],findings:[
         {rule:'missing-title',evidence:'Different details',locations:[location]}]})
       const preview=await ledger.reconcile(pair[0],next.id)
       assert.ok('absent' in preview)
       assert.equal(preview.absent?.find(row=>row.item===1)?.retestReason,reason)
       assert.equal(preview.absent?.find(row=>row.item===0)?.retestReason,reason??'Similar finding still present')
     }
     await assert.rejects(ledger.reconcile(changed.id,changed.id))
     await assert.rejects(ledger.reconcile(pair[0],changed.id,recording.sha256))
     const reader=await authenticate(b,await issue(b,{org,project:'exceptions',reviewer:'reader',role:'reviewer'}))
     const original=sample()
     await exceptions.save(original)
     let storageTime=Date.now()
     const files=evidenceFiles(exceptions,dir,()=>storageTime)
     assert.throws(()=>evidenceFiles(peer,dir),/Operator/)
     const sibling=evidenceFiles(operator,dir)
     await assert.rejects(sibling.save(original.id,1))
     const snapshot=await files.save(original.id,1)
     assert.throws(()=>sibling.get(snapshot.key))
     assert.equal((await files.verify(snapshot.key,snapshot.sha256)).run,original.id)
     await assert.rejects(files.verify(snapshot.key,'0'.repeat(64)),/verification failed/)
     await assert.rejects(sibling.verify(snapshot.key,snapshot.sha256),/verification failed/)
     assert.throws(()=>files.get('../db'))
     assert.doesNotMatch(JSON.stringify(files.get(snapshot.key)),/Example evidence|https:/)
     for(const host of ['books.blob.core.windows.net','objects.example.org']){
       const destination='https://'+host+'/review/'+files.objectKey(snapshot.key)
       const plan=files.plan(snapshot.key,'upload',destination)
       assert.throws(()=>sibling.plan(snapshot.key,'delete',destination))
       const signed=destination+'?signature=fixture'
       let sent=false
       const send:typeof fetch=async(input,init)=>{
         sent=true
         assert.equal(input,signed)
         assert.equal(init?.method,'PUT')
         assert.equal(init?.redirect,'error')
         assert.equal(new Headers(init?.headers).get('if-none-match'),'*')
         assert.equal(new Headers(init?.headers).get('x-ms-blob-type'),host.startsWith('books.')?'BlockBlob':null)
         assert.doesNotMatch(String(init?.body),/Example evidence|signature/)
         return new Response(null,{status:201})
       }
       await assert.rejects(files.transfer(snapshot.key,'delete',destination,plan.approval,signed,send))
       assert.equal(sent,false)
       await files.transfer(snapshot.key,'upload',destination,plan.approval,signed,send)
       assert.equal(sent,true)
       const saved=JSON.stringify(files.get(snapshot.key))
       const restore=files.plan(snapshot.key,'restore',destination,snapshot.sha256)
       const recover=(body:string,approval=restore.approval)=>files.transfer(snapshot.key,'restore',destination,
         approval,signed,async(input,init)=>{
           assert.equal(input,signed)
           assert.equal(init?.method,'GET')
           assert.equal(init?.redirect,'error')
           return new Response(body)
         },snapshot.sha256)
       const verify=files.plan(snapshot.key,'verify',destination,snapshot.sha256)
       assert.notEqual(verify.approval,restore.approval)
       assert.throws(()=>files.plan(snapshot.key,'verify',destination))
       const inspect=(body:string,digest=snapshot.sha256,approval=verify.approval)=>files.transfer(snapshot.key,'verify',destination,
         approval,signed,async(input,init)=>{
           assert.equal(input,signed)
           assert.equal(init?.method,'GET')
           assert.equal(init?.credentials,'omit')
           assert.equal(init?.redirect,'error')
           return new Response(body)
         },digest)
       assert.equal((await inspect(saved)).operation,'verify')
       await assert.rejects(inspect(saved,snapshot.sha256,restore.approval),/approved/)
       await assert.rejects(inspect(saved+' '),/verify failed/)
       const modified=JSON.parse(saved)
       modified.findings[0].locations++
       const altered=JSON.stringify(modified)
       const digest=createHash('sha256').update(altered).digest('hex')
       const other=files.plan(snapshot.key,'verify',destination,digest)
       await assert.rejects(inspect(altered,digest,other.approval),/verify failed/)
       assert.equal(JSON.stringify(files.get(snapshot.key)),saved)
       assert.throws(()=>files.plan(snapshot.key,'restore',destination))
       await assert.rejects(recover(saved,plan.approval),/approved/)
       await assert.rejects(recover(saved),/restore failed/)
       files.remove(snapshot.key)
       await inspect(saved)
       assert.throws(()=>files.get(snapshot.key))
       await assert.rejects(recover(saved+' '),/restore failed/)
       storageTime+=86400000
       await assert.rejects(inspect(saved),/verify failed/)
       await assert.rejects(recover(saved),/restore failed/)
       storageTime-=86400000
       const otherUrl='https://'+host+'/review/'+sibling.objectKey(snapshot.key)
       const otherPlan=sibling.plan(snapshot.key,'restore',otherUrl,snapshot.sha256)
       await assert.rejects(sibling.transfer(snapshot.key,'restore',otherUrl,otherPlan.approval,
         otherUrl+'?signature=fixture',async()=>new Response(saved),snapshot.sha256),/restore failed/)
       assert.throws(()=>files.get(snapshot.key))
       await recover(saved)
       assert.equal(JSON.stringify(files.get(snapshot.key)),saved)
     }
     const another=await files.save(original.id,1)
     const keep=await files.save(original.id,7)
     const invalid=crypto.randomUUID()
     const file=join(dir,...files.objectKey(invalid).split('/').slice(1))
     writeFileSync(file,'private invalid data')
     storageTime+=86400000
     const preview=files.retention()
     assert.equal(preview.expired,2)
     assert.equal(preview.snapshots.at(-1)?.key,keep.key)
     assert.deepEqual(preview.invalid,[invalid])
     assert.doesNotMatch(JSON.stringify(preview),/private invalid|Example evidence|https:/)
     assert.deepEqual(sibling.retention().snapshots,[])
     await assert.rejects(files.verify(snapshot.key,snapshot.sha256),/verification failed/)
     assert.throws(()=>files.get(snapshot.key),/expired/)
     assert.deepEqual(files.purge(),{expired:1,invalid:[invalid],failed:[]})
     assert.equal(existsSync(file),true)
     assert.equal(files.get(keep.key).run,original.id)
     assert.equal(files.purge().expired,0)
     assert.throws(()=>files.get(another.key))
     await assert.rejects(exceptions.triage(original.id,0,'except-7d','Not reviewed','0'),/dismissed/)
     const firstReview=await reader.claim(original.id)
     await reader.finish(firstReview!.lease,'dismissed','Deliberate wording')
     await assert.rejects(reader.triage(original.id,0,'except-7d','No rights','0'),/Operator/)
     const approval=await exceptions.triage(original.id,0,'except-7d','Approved wording','0')
     const elsewhere=await scoped('separate')
     const same=sample()
     await elsewhere.save(same)
     assert.ok(await elsewhere.claim(same.id))
     await exceptions.save(same)
     const held=(await reader.read(same.id)).jobs[0]
     assert.equal(held.state,'Excepted')
     assert.equal(held.outcome,null)
     assert.equal(held.exceptionUntil,held.events[0].at+7*86400)
     assert.equal(Number((await exceptions.history())[0].waiting),0)
     assert.equal(await reader.claim(same.id),null)
     assert.equal(await exceptions.nextWake(randomBytes(32)),null)
     const archiveCopy=await scoped('imported')
     await archiveCopy.restore(await exceptions.backup())
     assert.equal((await archiveCopy.read(same.id)).jobs[0].events[0].action,'archived-except-7d')
     assert.ok(await archiveCopy.claim(same.id))
     const withdrawn=await exceptions.triage(same.id,0,'withdraw','Reconsider',approval.event)
     assert.ok(await reader.claim(same.id))
     await exceptions.triage(original.id,0,'except-30d','Approved again',withdrawn.event)
     const revised=sample()
     revised.findings[0].evidence='Changed evidence'
     await exceptions.save(revised)
     assert.ok(await reader.claim(revised.id))
     const expiring=sample()
     await exceptions.save(expiring)
     assert.equal(await reader.claim(expiring.id),null)
     await a.query("UPDATE issue_events SET created=1 WHERE org=$1 AND project='exceptions'",org)
     await a.query('UPDATE jobs SET expires=1 WHERE run_id=$1',expiring.id)
     assert.equal((await reader.read(expiring.id)).jobs[0].state,'Waiting')
     assert.ok(await reader.claim(expiring.id))
     const proposed=await reader.triage(original.id,0,'propose-rule','Check captions separately',
       (await reader.read(original.id)).jobs[0].events.at(-1)!.id)
     await assert.rejects(reader.triage(original.id,0,'approve-rule','Approved',proposed.event),/Operator/)
     const declined=await exceptions.triage(original.id,0,'reject-rule','Needs examples',proposed.event)
     await assert.rejects(exceptions.triage(original.id,0,'approve-rule','Late decision',declined.event),/proposal/)
     const report=sample()
     const id=report.id
     const phone=encode({...initial,settings:{...initial.settings,phoneWidth:375}})
     const desktop=encode({...initial,settings:{...initial.settings,desktopWidth:1320}})
     const conflict=encode({...initial,settings:{...initial.settings,phoneWidth:360}})
     await assert.rejects(peer.apply(phone,0),/Operator/)
     await assert.rejects(operator.preview(phone+'secret: never\n'),/Invalid/)
     await assert.rejects(operator.preview(phone.replace('375','999')),/Invalid/)
     assert.equal((await operator.preview(phone)).changes.length,1)
     assert.equal((await operator.configuration()).revision,0)
     await operator.apply(phone,0)
     await assert.rejects(operator.apply(desktop,0),/Revision/)
     assert.equal((await operator.preview(conflict)).conflicts[0].field,'phoneWidth')
     await assert.rejects(operator.apply(conflict,1),/conflict/)
     assert.equal((await operator.apply(desktop,1)).revision,2)
     assert.deepEqual((await peer.configuration()).settings,{...initial.settings,phoneWidth:375,desktopWidth:1320})
     assert.equal((await peer.configuration(1)).settings.desktopWidth,1280)
     const due=Math.floor(Date.now()/1000)+300
     await assert.rejects(peer.book(due,15,1,2),/Operator/)
     await assert.rejects(operator.book(due,15,1,1),/Revision/)
     await assert.rejects(operator.book(due,1,2,2),/Invalid/)
     const plan=await operator.book(due,15,2,2)
     assert.equal(await operator.pull(),null)
     await assert.rejects(operator.book(due,15,2,2),/unavailable/)
     await a.query('UPDATE schedules SET due=0 WHERE id=$1',plan!.id)
     const scheduled=await operator.pull()
     assert.equal(scheduled!.revision.revision,2)
     assert.equal((await peer.plan())?.remaining,1)
     assert.equal(await operator.pull(),null)
     await operator.cancel(plan!.id)
     assert.equal(await peer.plan(),null)
     await a.query('DELETE FROM requests WHERE id=$1',scheduled!.id)
     await assert.rejects(authenticate(a,'bad'),/Membership/)
     await assert.rejects(peer.save(report),/Operator/)
     assert.equal((await operator.save(report)).added,1)
     assert.equal((await operator.save(report)).added,0)
     const assigned=await operator.triage(id,0,'owner','Editor','0')
     await assert.rejects(peer.triage(id,0,'severity','high',assigned.event),/Operator/)
     await assert.rejects(peer.triage(id,0,'comment','outdated','0'),/changed/)
     const comment=await peer.triage(id,0,'comment','Observed on phone',assigned.event)
     await assert.rejects(operator.triage(id,0,'retest','premature',comment.event),/Review/)
     const key=randomBytes(32)
     await assert.rejects(peer.nextWake(key),/Operator/)
     const message=(await operator.nextWake(key))!
     const now=Math.floor(Date.now()/1000)
     const wake=verifyWake(message,now,key)
     assert.doesNotMatch(message.body,/Example|books|evidence/)
     assert.throws(()=>verifyWake({...message,body:message.body+' '},now,key))
     assert.throws(()=>verifyWake(message,now+600,key))
     assert.equal(await operator.nextWake(key),null)
     await a.query('UPDATE wakes SET due=0 WHERE event=$1',wake.event)
     assert.equal(verifyWake((await operator.nextWake(key))!,now,key).event,wake.event)
     assert.equal((await operator.acknowledge(wake.event)).added,1)
     assert.equal((await operator.acknowledge(wake.event)).added,0)
     await assert.rejects(operator.record(id,0),/Confirmed/)
     await assert.rejects(operator.save({...report,engine:'changed'}),/conflict/)
     const [first,second]=await Promise.all([operator.claim(id),peer.claim(id)])
     assert.equal([first,second].filter(Boolean).length,1)
     const [owner,other]=first?[operator,peer]:[peer,operator]
     const {lease}=(first||second)!
     await assert.rejects(other.finish(lease,'confirmed','foreign write'),/expired/)
     for(const outsider of [local(a),
       await authenticate(a,await issue(a,{org:crypto.randomUUID(),project,reviewer:'a',role:'operator'})),
       await authenticate(a,await issue(a,{org,project:'other',reviewer:'a',role:'operator'}))]){
       assert.equal(await outsider.claim(id),null)
       assert.equal((await outsider.configuration()).revision,0)
       assert.equal((await outsider.acknowledge(wake.event)).added,0)
       await assert.rejects(outsider.record(id,0),/unavailable/)
       assert.ok(!(await outsider.history()).some(r=>r.run_id===id))
       await assert.rejects(outsider.read(id),/unavailable/)
       await assert.rejects(outsider.triage(id,0,'comment','foreign',comment.event),/unavailable/)
       await assert.rejects(outsider.release(lease),/expired/)
       await assert.rejects(outsider.heartbeat(lease),/expired/)
       await assert.rejects(outsider.checkpoint(lease,'bad'),/expired/)
       await assert.rejects(outsider.finish(lease,'confirmed','bad'),/expired/)
     }
     await owner.heartbeat(lease)
     await owner.checkpoint(lease,'Check the index')
     assert.ok(!JSON.stringify(await owner.read(id)).includes(lease))
     await owner.release(lease)
     const next=await other.claim(id)
     assert.equal(next!.checkpoint,'Check the index')
     await a.query('UPDATE jobs SET expires=0 WHERE lease=$1',next!.lease)
     await assert.rejects(other.heartbeat(next!.lease),/expired/)
     const rescued=await owner.claim(id)
     assert.equal(rescued!.attempts,3)
     await assert.rejects(other.finish(next!.lease,'confirmed','late'),/expired/)
     await owner.finish(rescued!.lease,'confirmed','Verified defect')
     const retest=await operator.triage(id,0,'retest','Verify revised page',comment.event)
     await operator.triage(id,0,'reopened','Repeated on new build',retest.event)
     const recorded=await operator.record(id,0)
     assert.equal(recorded.added,1)
     assert.deepEqual(await operator.record(id,0),{receipt:recorded.receipt,added:0})
     assert.equal(await peer.claim(id),null)
     const later=sample()
     await operator.save(later)
     assert.equal((await peer.read(later.id)).jobs[0].events.at(-1).action,'reopened')
     const old=await peer.claim(later.id)
     await operator.save(sample())
     await assert.rejects(peer.finish(old!.lease,'dismissed','late'),/expired/)
     assert.equal((await peer.read(later.id)).jobs[0].state,'Stale')
     const latest=(await operator.history())[0].run_id
     const active=await operator.claim(latest)
     await operator.checkpoint(active!.lease,'Resume here')
     const backup=await operator.backup()
     assert.equal(backup.format,'proofparlour/project-v2')
     assert.equal(backup.runs.length,3)
     assert.equal(backup.revisions.length,2)
     assert.equal(backup.receipts[0].receipt,recorded.receipt)
     assert.deepEqual(backup.events.map(e=>e.operation),['owner','comment','retest','reopened'])
     assert.ok(!JSON.stringify(backup).includes(active!.lease))
     {
       const path=join(dir,'recovery.json'),destination=join(dir,'verified.sqlite')
       const cli=(...args:string[])=>spawnSync(process.execPath,['proofparlour.ts',...args],{
         encoding:'utf8',env:{...process.env,PROOF_DB:destination}})
       const data=JSON.stringify(backup)
       writeFileSync(path,data)
       const verified=cli('verify-archive',path)
       assert.equal(verified.status,0,verified.stderr)
       const sha256=createHash('sha256').update(data).digest('hex')
       assert.deepEqual(JSON.parse(verified.stdout),{sha256,runs:3,revisions:2,events:4,receipts:1,
         decisions:1,waiting:1,stale:1,checkpoints:1,archivedExceptions:0})
       assert.equal(existsSync(destination),false)
       writeFileSync(path,data+' ')
       assert.equal(cli('restore',path,sha256).status,1)
       assert.equal(existsSync(destination),false)
       writeFileSync(path,'{"sensitive archive text":')
       const broken=cli('verify-archive',path)
       assert.equal(broken.status,1)
       assert.doesNotMatch(broken.stderr,/sensitive archive text/)
       writeFileSync(path,JSON.stringify({...backup,events:backup.events.slice(-1)}))
       assert.equal(cli('verify-archive',path).status,1)
       assert.equal(existsSync(destination),false)
       writeFileSync(path,data)
       assert.equal(cli('restore',path,sha256).status,0)
       const recoveredDb=await connect(destination)
       try{
         const portable=local(recoveredDb)
         const roundTrip=await portable.backup()
         assert.deepEqual(roundTrip,backup)
         assert.deepEqual(await portable.record(id,0),{receipt:recorded.receipt,added:0})
         assert.equal((await portable.read(latest)).jobs[0].state,'Waiting')
         assert.equal((await portable.read(latest)).jobs[0].checkpoint,'Resume here')
         await assert.rejects(portable.heartbeat(active!.lease),/expired/)
         const back=await scoped('portable-return')
         await back.restore(JSON.parse(JSON.stringify(roundTrip)))
         assert.deepEqual(await back.backup(),backup)
         assert.deepEqual(await back.record(id,0),{receipt:recorded.receipt,added:0})
       }finally{await recoveredDb.close()}
     }
     await assert.rejects(peer.backup(),/Operator/)
     await assert.rejects(peer.restore(backup),/Operator/)
     await assert.rejects(operator.restore(backup),/empty/)
     const restored=await authenticate(b,await issue(b,{org,project:'restored',reviewer:'a',role:'operator'}))
     const bad=structuredClone(backup)
     bad.runs[0].jobs.length=0
     await assert.rejects(restored.restore(bad),/Invalid/)
     await assert.rejects(restored.restore({...backup,token:'secret'}),/Invalid/)
     await assert.rejects(restored.restore({...backup,events:backup.events.slice(-1)}),/Invalid retest/)
     assert.equal((await restored.history()).length,0)
     assert.equal((await restored.configuration()).revision,0)
     await assert.rejects(restored.restore({...backup,revisions:backup.revisions.slice(1)}),/Invalid/)
     await assert.rejects(restored.restore({...backup,events:[{...backup.events[0],run_id:crypto.randomUUID()}]}),/Invalid/)
     assert.equal((await restored.restore({...backup,format:'proofwright/project-v2'})).restored,3)
     assert.deepEqual(await restored.backup(),backup)
     assert.deepEqual(await restored.configuration(1),await operator.configuration(1))
     assert.equal((await restored.read(later.id)).jobs[0].events.at(-1).action,'reopened')
     assert.deepEqual(await restored.record(id,0),{receipt:recorded.receipt,added:0})
     assert.equal(await restored.plan(),null)
     assert.equal(await restored.pending(),null)
     const legacy=await authenticate(b,await issue(b,{org,project:'legacy',reviewer:'a',role:'operator'}))
     assert.equal((await legacy.restore({format:'proof-lab/project-v1',runs:backup.runs})).restored,3)
     assert.equal((await legacy.configuration()).revision,0)
     assert.equal((await restored.read(id)).jobs[0].outcome,'confirmed')
     assert.equal((await restored.read(later.id)).jobs[0].state,'Stale')
     assert.equal((await restored.claim(latest))!.checkpoint,'Resume here')
     await assert.rejects(restored.release(active!.lease),/expired/)
     const fresh=await connect(target)
     try{
       const reopened=await authenticate(fresh,admin)
       assert.equal((await reopened.read(id)).jobs[0].result,'Verified defect')
       assert.equal((await reopened.history()).length,3)
     }finally{await fresh.close()}
   }finally{await a.close();await b.close();rmSync(dir,{recursive:true,force:true})}
 })
}
