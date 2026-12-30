// Optional integration test. A fresh Codex home contains only the two local servers.
// No turn/start, model invocation, browser or production database.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import assert from 'node:assert/strict'
import {openStore} from './core.ts'
import {campaign} from './fixtures.ts'
import {connect,migrate} from './database.ts'
import {local} from './queue.ts'

const dir=mkdtempSync(join(tmpdir(),'parlour-mcp-'))
const file=join(dir,'review.sqlite')
const quote='Read the the guide.'
const id=randomUUID()
const capture=openStore(file)
const db=await connect(file)
let child
try{
 await migrate(db)
 const queue=local(db)
 const entry={id:randomUUID(),page:'https://example.org/read?private=1#part',quote}
 assert.equal(capture.add(entry).added,1)
 assert.equal(capture.add(entry).added,0)
 await queue.save({id,started:new Date(),engine:'fixture',node:process.version,
   config:{...campaign,revision:0,retention:'local database'},sourceHashes:[],
   coverage:{documents:0,apiChecks:0,submissions:0,reviewed:0},inventory:[],journeys:[],api:[],
   findings:[{rule:'test',evidence:'Synthetic observation',locations:[]}]})
 const config=Object.entries({excerpt:'proof.ts',campaign:'work.ts'}).map(([server,script])=>
   '[mcp_servers.'+server+']\ncommand = '+JSON.stringify(process.execPath)+
   '\nargs = '+JSON.stringify([join(import.meta.dirname,script),'mcp'])+
   '\nenv = { PROOF_DB = '+JSON.stringify(file)+' }\n').join('\n')
 writeFileSync(join(dir,'config.toml'),config,{mode:0o600})
 const env={CODEX_HOME:dir}
 for(const key of ['PATH','HOME','USERPROFILE','SYSTEMROOT','TEMP','TMP','TMPDIR','LOCALAPPDATA','APPDATA','WINDIR','PATHEXT']){
   if(process.env[key])env[key]=process.env[key]
 }
 child=spawn(process.env.CODEX_BINARY||'codex',['app-server','--stdio'],{
   cwd:dir,env,stdio:['pipe','pipe','ignore'],windowsHide:true})
 let seq=0
 const waiting=new Map()
 const send=value=>child.stdin.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n')
 const rpc=(method,params)=>new Promise((resolve,reject)=>{
   const id=++seq
   const timer=setTimeout(()=>{waiting.delete(id);reject(Error('Timed out during '+method))},30000)
   waiting.set(id,reply=>{
     clearTimeout(timer)
     if(reply.error)reject(Error('Codex did not complete '+method))
     else resolve(reply.result)
   })
   send({id,method,params})
 })
 createInterface({input:child.stdout}).on('line',line=>{
   const reply=JSON.parse(line)
   if(reply.method&&reply.id!=null)return send({id:reply.id,error:{code:-32601,message:'Unsupported'}})
   waiting.get(reply.id)?.(reply)
   waiting.delete(reply.id)
 })
 await once(child,'spawn')
 await rpc('initialize',{clientInfo:{name:'proof_parlour_check',version:'1.0.0'},capabilities:{experimentalApi:true}})
 send({method:'initialized'})
 const {thread}=await rpc('thread/start',{ephemeral:true,cwd:dir})
 const threadId=thread.id
 for(const serverName of ['excerpt','campaign']){
   const {data}=await rpc('mcpServerStatus/list',{threadId,serverName})
   const server=data.find(s=>s.name===serverName)
   assert.ok(server?.tools[serverName==='excerpt'?'proof_claim':'campaign_checkin'],'Tool unavailable on '+serverName)
 }
 async function call(tool,args={},expectError=false){
   const server=tool.startsWith('proof_')?'excerpt':'campaign'
   const reply=await rpc('mcpServer/tool/call',{threadId,server,tool,arguments:args})
   assert.equal(!!reply.isError,expectError,tool)
   if(!expectError)return JSON.parse(reply.content[0].text)
 }
 assert.equal((await call('proof_status')).Waiting,1)
 const draft=await call('proof_claim')
 assert.equal(draft.page,'https://example.org/read')
 assert.equal(draft.quote,quote)
 assert.equal(await call('proof_claim'),null)
 assert.equal((await call('proof_finish',{lease:draft.lease,result:'Remove the repeated word.'})).saved,true)
 assert.equal(capture.list()[0].state,'Reviewed')
 assert.equal((await call('campaign_checkin')).automaticInference,false)
 const target={id,item:'0'}
 assert.equal((await call('campaign_brief',{id})).waiting.length,1)
 assert.equal((await call('campaign_evidence',target)).finding.rule,'test')
 const {lease}=await call('campaign_claim_item',target)
 assert.equal(await call('campaign_claim',{id}),null)
 await call('campaign_heartbeat',{lease})
 await call('campaign_checkpoint',{lease,note:'Read the fixture'})
 await call('campaign_finding',{lease,note:'Synthetic observation'})
 await call('campaign_finish',{lease,outcome:'needs-evidence',note:'Verify in isolation'})
 await call('campaign_heartbeat',{lease},true)
 assert.equal((await call('campaign_brief',{id})).evidenceOpen.length,1)
 assert.equal((await queue.summary(id)).review.agents,1)
 assert.equal((await queue.summary(id)).review.staff,0)
 console.log('Codex MCP passed: excerpt and campaign, exclusive claims, stale lease, one agent review, zero human reviews')
}finally{
 if(child?.pid&&child.exitCode===null&&child.signalCode===null){
   const closed=once(child,'close')
   child.stdin.end()
   const timer=setTimeout(()=>child.kill(),4000)
   await closed
   clearTimeout(timer)
 }
 capture.close()
 await db.close()
 rmSync(dir,{recursive:true,force:true,maxRetries:6,retryDelay:200})
}
