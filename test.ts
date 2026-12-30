import test from 'node:test'
import assert from 'node:assert/strict'
import {openStore} from './core.ts'
import {DatabaseSync} from 'node:sqlite'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const sample={id:crypto.randomUUID(),page:'https://example.org/page?token=secret#name',quote:'the the link'}
test('guest invitations constrain page, lifetime and receipt while anonymous feedback is opt-in and limited',()=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-invitation-'))
 const file=join(dir,'db')
 const store=openStore(file),clock=new DatabaseSync(file)
 const page='https://example.org/page'
 try{
   assert.throws(()=>store.invite(sample.page))
   assert.throws(()=>store.invite(page,1441))
   const {token,id}=store.invite(page)
   const entry={...sample,id,page}
   assert.throws(()=>store.feedback(token,{...entry,id:crypto.randomUUID()}))
   assert.throws(()=>store.feedback(token,{...entry,page:page+'/elsewhere'}))
   assert.throws(()=>store.feedback('',entry))
   assert.deepEqual(store.feedback(token,entry),{receipt:id})
   assert.deepEqual(store.feedback(token,entry),{receipt:id})
   assert.throws(()=>store.feedback(token,{...entry,quote:'other'}))
   assert.throws(()=>store.feedback('',entry,page))
   assert.equal(store.list().length,1)
   assert.equal(store.revoke(id).revoked,1)
   assert.throws(()=>store.access(token,page))
   const expired=store.invite(page)
   clock.exec('UPDATE invitations SET expires=unixepoch()-1')
   assert.throws(()=>store.feedback(expired.token,{...entry,id:expired.id},page))
   for(let i=0;i<20;i++)store.feedback('',{...entry,id:crypto.randomUUID()},page)
   assert.throws(()=>store.feedback('',{...entry,id:crypto.randomUUID()},page),/limit/)
   assert.equal(store.list().length,21)
 }finally{store.close();clock.close();rmSync(dir,{recursive:true,force:true})}
})
test('independent local captures share an open receipt but keep different feedback separate',()=>{
 const store=openStore(':memory:')
 try{
   const first=store.add(sample)
   const second={...sample,id:crypto.randomUUID(),page:'https://example.org/page#fragment'}
   assert.deepEqual(store.add(second),{added:0,receipt:first.receipt})
   assert.equal(store.list().length,1)
   assert.equal(store.add({...second,note:'New question'}).added,1)
   assert.throws(()=>store.add(second),/reused/)
   const {token,id}=store.invite('https://example.org/page')
   assert.deepEqual(store.feedback(token,{...sample,id,page:'https://example.org/page'}),{receipt:id})
   assert.equal(store.list().length,3)
   store.finish(String(store.claim(sample.id)!.lease),'Reviewed')
   assert.equal(store.add({...sample,id:crypto.randomUUID()}).added,1)
 }finally{store.close()}
})
test('targeted passage claim cannot fall through to another or finish after release',()=>{
 const store=openStore(':memory:')
 try{
   const id=crypto.randomUUID()
   store.add(sample)
   store.add({...sample,id,note:'Second question'})
   assert.throws(()=>store.add({...sample,id:crypto.randomUUID(),quote:'hidden\0value'}))
   const selected=store.claim(id)!
   assert.equal(selected.id,id)
   assert.equal(store.claim(id),null)
   assert.equal(store.claim()?.id,sample.id)
   store.release(String(selected.lease))
   assert.throws(()=>store.finish(String(selected.lease),'late'),/expired/)
   assert.equal(store.claim()?.id,id)
 }finally{store.close()}
})
test('expired work returns to waiting and rejects stale writes before and after reclaim',()=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-'))
 const path=join(dir,'db')
 const store=openStore(path)
 const clock=new DatabaseSync(path)
 try{
   store.add(sample)
   const first=String(store.claim()!.lease)
   clock.exec('UPDATE reviews SET expires=unixepoch()-1')
   assert.equal(store.list()[0].state,'Waiting')
   assert.throws(()=>store.finish(first,'late'),/expired/)
   const second=store.claim()!
   assert.equal(second.id,sample.id)
   assert.notEqual(second.lease,first)
   assert.throws(()=>store.finish(first,'late'),/expired/)
   store.finish(String(second.lease),'Recovered')
   assert.equal(store.list()[0].result,'Recovered')
 }finally{clock.close();store.close();rmSync(dir,{recursive:true,force:true})}
})
test('redacts query and fragment, identifies candidate and prevents duplicate',()=>{
 const db=openStore(':memory:')
 assert.equal(db.add(sample).added,1);assert.equal(db.add(sample).added,0)
 assert.throws(()=>db.add({...sample,quote:'changed'}))
 assert.throws(()=>db.add({...sample,page:'file:///local'}))
 assert.doesNotMatch(JSON.stringify(db.list()),/secret|#name/)
 assert.equal(db.list()[0].candidates.length,1);db.close()
})
test('parallel stores share one claim and persist completion',()=>{
 const dir=mkdtempSync(join(tmpdir(),'proof-'))
 try{
 const a=openStore(join(dir,'db')),b=openStore(join(dir,'db'))
 a.add(sample);const {lease}=a.claim()!
 assert.equal(b.claim(),null)
 assert.throws(()=>b.finish('wrong','x'))
 b.finish(String(lease),'verified');assert.throws(()=>b.finish(String(lease),'again'))
 assert.equal(a.list()[0].result,'verified');a.close();b.close()
 }finally{rmSync(dir,{recursive:true,force:true})}
})
test('MCP handshake, tools and empty queue, without outbound AI',()=>{
 const req=['initialize','tools/list','tools/call'].map((method,id)=>JSON.stringify({jsonrpc:'2.0',method,id,params:{name:'proof_claim'}})).join('\n')
 const r=spawnSync(process.execPath,['proof.ts','mcp'],{input:req+'\n',encoding:'utf8',env:{...process.env,PROOF_DB:':memory:',OPENAI_API_KEY:'ignored'}})
 assert.equal(r.status,0,r.stderr)
 const replies=r.stdout.trim().split('\n').map(line=>JSON.parse(line).result)
 assert.equal(replies[0].serverInfo.name,'proofparlour');assert.equal(replies[1].tools.length,3)
 assert.equal(replies[2].content[0].text,'null')
})
