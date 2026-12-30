import {test} from 'node:test'
import assert from 'node:assert/strict'
import {simulateRoute,previewGrant} from './routing.ts'
import {deliverWake,previewWake} from './notify.ts'
import {signWake,verifyWake} from './routing.ts'
import {wakeInbox} from './wake-inbox.ts'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'

test('grant previews explain blocked scopes and cannot activate a provider',()=>{
 const grant={provider:'bedrock',accountRef:'test-account',project:'book',scope:'titles',trigger:'operator',starts:10,expires:30,budgetUnits:7}
 const request={project:'book',scope:'titles',trigger:'operator',maxUnits:6,hardLimit:true}
 const preview=(patch={},now=20)=>previewGrant({grant,request:{...request,...patch}},now)
 assert.equal(preview().decision,'would allow')
 assert.equal(preview().maximumReservation,6)
 assert.equal(preview().active,false)
 assert.equal(preview().externalCalls,0)
 for(const patch of [{project:'other'},{scope:'other'},{trigger:'schedule'},{maxUnits:8},{hardLimit:false}]){
   assert.equal(preview(patch).decision,'queued')
   assert.equal(preview(patch).maximumReservation,0)
 }
 assert.equal(preview({},30).decision,'queued')
 assert.throws(()=>preview({credential:'secret'}))
 assert.throws(()=>previewGrant({grant:{...grant,accountRef:'sk-example'},request}))
})

test('receiver preserves one content-free event across concurrency, restart, retry and ack',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-wake-'))
 t.after(()=>rmSync(dir,{recursive:true,force:true}))
 for(const channel of ['webhook','switchboard','swarm'] as const){
   const binding={org:'fixture',project:'library',channel}
   const file=join(dir,channel+'.sqlite')
   const key=Buffer.alloc(32,channel.length)
   const id=crypto.randomUUID()
   let now=2000
   async function start(){
     const inbox=wakeInbox(file,binding,()=>now)
     const server=inbox.receiver(key.toString('hex')).listen(0,'127.0.0.1')
     await once(server,'listening')
     const address=server.address()
     assert.ok(address&&typeof address!=='string')
     const url='http://127.0.0.1:'+address.port+'/wake/'+channel
     const send=async(message=signWake(id,now,key),event=id,target=url)=>{
       const response=await fetch(target,{method:'POST',headers:{'Content-Type':'application/json',
         'Idempotency-Key':event,'X-Proof-Signature':'sha256='+message.signature},body:message.body})
       assert.equal(await response.text(),'')
       return response.status
     }
     return {url,send,inbox,stop:async()=>{await new Promise<void>(done=>server.close(()=>done()));inbox.close()}}
   }
   let current=await start()
   try{
     const {send,url,inbox}=current
     assert.throws(()=>wakeInbox(file,{...binding,org:'another'}),/another binding/)
     assert.throws(()=>wakeInbox(file,{...binding,project:'another'}),/another binding/)
     assert.equal((await fetch(url)).status,404)
     assert.equal(await send(undefined,id,url+'?detail=1'),404)
     assert.equal(await send(signWake(id,now-301,key)),403)
     assert.equal(await send(signWake(id,now+301,key)),403)
     assert.equal(await send(signWake(id,now,Buffer.alloc(32,255))),403)
     assert.equal(await send(undefined,crypto.randomUUID()),403)
     assert.deepEqual(inbox.pending(),[])
     assert.deepEqual((await Promise.all([send(),send()])).sort(),[202,204])
     assert.deepEqual(inbox.pending().map(x=>({...x})),[{event:id,received:now}])
     await current.stop()
     now+=15
     current=await start()
     assert.equal(await current.send(),204)
     assert.equal(current.inbox.pending().length,1)
     assert.deepEqual(current.inbox.acknowledge(id),{added:1})
     assert.deepEqual(current.inbox.acknowledge(id),{added:0})
     assert.equal(await current.send(),204)
     assert.deepEqual(current.inbox.pending(),[])
   }finally{await current.stop()}
 }
})

test('notification delivery binds destination and scope, never follows redirects, and acknowledges one event',async()=>{
 const event=crypto.randomUUID(),key='ab'.repeat(32)
 const destination='https://queue.example.org/events'
 let attempts=0,delivered=0
 const queue={
   wakeScope:()=>({org:'org',project:'books'}),
   nextWake:async(secret:Buffer)=>{attempts++;return delivered?null:signWake(event,100,secret)},
   acknowledge:async(id:string)=>{assert.equal(id,event);return {added:++delivered}}
 }
 const {sha256}=previewWake(queue,destination)
 const lookup=async()=>['8.8.8.8']
 for(const url of ['https://queue.example.org/events?token=x','http://localhost/','https://user@example.org/'])
   assert.throws(()=>previewWake(queue,url))
 await assert.rejects(deliverWake(queue,destination+'2',sha256,key))
 await assert.rejects(deliverWake({...queue,wakeScope:()=>({org:'other',project:'books'})},destination,sha256,key))
 await assert.rejects(deliverWake(queue,destination,sha256,''))
 await assert.rejects(deliverWake(queue,destination,sha256,key,undefined,async()=>['8.8.8.8','127.0.0.1']))
 assert.equal(attempts,0)
 const send=(status:number)=>deliverWake(queue,destination,sha256,key,async(url,ip,msg,id)=>{
   assert.equal(url,destination)
   assert.equal(ip,'8.8.8.8')
   assert.equal(id,event)
   assert.deepEqual(verifyWake(msg,100,Buffer.from(key,'hex')),{event,issued:100,type:'work-available'})
   return status
 },lookup)
 assert.equal((await send(302)).state,'unacknowledged')
 assert.equal((await send(503)).state,'unacknowledged')
 assert.equal((await send(202)).state,'delivered')
 assert.equal((await send(202)).state,'no due work')
 assert.equal(delivered,1)
})
const scope={provider:'synthetic',project:'book',trigger:'operator' as const,accountRef:'fixture',scope:'run-1'}
const grant={...scope,starts:10,expires:50,budgetUnits:5}
const request={...scope,maxUnits:2}
test('no ambient authorization, scope escalation or fallback after failure',()=>{
 const previous=process.env.OPENAI_API_KEY
 try{
   process.env.OPENAI_API_KEY='unused'
   const route=simulateRoute(grant,()=>20)
   assert.equal(route.attempt(request,'success').state,'queued')
   assert.throws(()=>route.activate('other'))
   route.activate(route.preview().id)
   for(const key of Object.keys(scope))assert.equal(route.attempt({...request,[key]:'other'},'success').state,'queued')
   assert.equal(route.attempt(request,'uncapped').state,'queued')
   assert.equal(route.preview().calls,0)
   assert.equal(route.attempt(request,'failure').state,'queued')
   assert.equal(route.preview().calls,1)
   route.revoke()
   assert.throws(()=>route.activate(route.preview().id))
   assert.equal(route.attempt(request,'success').state,'queued')
   assert.equal(route.preview().calls,1)
 }finally{
   if(previous===undefined)delete process.env.OPENAI_API_KEY
   else process.env.OPENAI_API_KEY=previous
 }
})
test('simulated route enforces expiry and maximum cost before every attempt',()=>{
 let now=9
 const route=simulateRoute(grant,()=>now)
 route.activate(route.preview().id)
 assert.equal(route.attempt(request,'success').state,'queued')
 now=10
 assert.equal(route.attempt(request,'success').state,'simulated')
 for(const maxUnits of [-1,0,NaN,Infinity,4])assert.equal(route.attempt({...request,maxUnits},'success').state,'queued')
 now=50
 assert.equal(route.attempt(request,'success').state,'queued')
 assert.equal(route.preview().reserved,2)
})
