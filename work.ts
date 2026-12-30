import {connect,migrate,trackLocal} from './database.ts'
import {local,authenticate,issue} from './queue.ts'
import {serve} from './protocol.ts'
import {readFileSync,writeFileSync,statSync} from 'node:fs'

import {reviewCall,reviewTools,argumentsFor} from './review-service.ts'

import {createHash} from 'node:crypto'

function readArchive(path:string,expected?:string){
 try{
   const info=statSync(path)
   if(!info.isFile()||info.size>64*1024*1024)throw Error()
   const bytes=readFileSync(path)
   if(bytes.length>64*1024*1024)throw Error()
   const sha256=createHash('sha256').update(bytes).digest('hex')
   if(expected!==undefined&&expected!==sha256)throw Error()
   return {sha256,value:JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))}
 }catch{throw Error('Check the archive file, size (up to 64 MiB), encoding and expected SHA-256')}
}

// Exercise the real restore path without opening or migrating the selected database.
async function verifyArchive(path:string){
 const {sha256,value}=readArchive(path)
 const scratch=await connect(':memory:')
 try{
   await migrate(scratch)
   const queue=local(scratch)
   await queue.restore(value)
   const {runs,revisions,events,receipts}=await queue.backup()
   let decisions=0,waiting=0,stale=0,checkpoints=0
   for(const {jobs} of runs)for(const job of jobs){
     if(job.stale)stale++
     else if(job.outcome)decisions++
     else{waiting++;if(job.checkpoint)checkpoints++}
   }
   return {sha256,runs:runs.length,revisions:revisions.length,events:events.length,receipts:receipts.length,
     decisions,waiting,stale,checkpoints,archivedExceptions:events.filter(e=>e.operation.startsWith('archived-except-')).length}
 }catch{throw Error('Archive failed the isolated restore check')}
 finally{await scratch.close()}
}

async function main(){
 const args=process.argv.slice(2)
 const team=args[0]==='--team'
 if(team)args.shift()
 const [command,a,b,c,d]=args
 if(command==='verify-archive'){
   if(team||args.length!==2)throw Error('Use verify-archive FILE without --team')
   return console.log(JSON.stringify(await verifyArchive(a)))
 }
 if(command==='restore'&&![2,3].includes(args.length))throw Error('Expected restore FILE [SHA256]')
 const checked=command==='restore'?readArchive(a,b):undefined
 const target=team?process.env.PROOF_TEAM_DB:process.env.PROOF_DB||'proof.sqlite'
 if(!target)throw Error('Set PROOF_TEAM_DB')
 const db=await connect(target)
 try{
   await migrate(db)
   if(team&&command==='issue'){
     if(!['operator','reviewer'].includes(d))throw Error('Expected org project reviewer role')
     return console.log(await issue(db,{org:a,project:b,reviewer:c,role:d as 'operator'|'reviewer'}))
   }
   const session=()=>team?authenticate(db,process.env.PROOF_MEMBER||'',command==='mcp'?'mcp':'member'):Promise.resolve(local(db,command==='mcp'?'mcp':'local'))
   const call=async(action:string,params:Record<string,string>)=>reviewCall(await session(),action,params)
   if(command==='mcp')return await serve(reviewTools(),(name,params)=>call(name.slice(9),params))
   if(command==='changes'){
     const {reviewChanges,previewChanges,fetchChanges}=await import('./changes.ts')
     if(a==='preview'&&args.length===4)return console.log(JSON.stringify(await previewChanges(await session(),b,c)))
     if(a==='fetch'&&args.length===5)return console.log(JSON.stringify(await fetchChanges(await session(),b,c,d)))
     if(args.length!==3||a==='preview'||a==='fetch')throw Error('Invalid changes command')
     return console.log(JSON.stringify(await reviewChanges(await session(),a,b)))
   }
   if(command==='files'){
     const {evidenceFiles}=await import('./evidence.ts')
     const files=evidenceFiles(await session(),process.env.PROOF_EVIDENCE_DIR||undefined)
     if(a==='verify'&&args.length===4)return console.log(JSON.stringify(await files.verify(b,c)))
     if(a==='save')return console.log(JSON.stringify(await files.save(b,Number(c))))
     if(a==='read')return console.log(JSON.stringify(files.get(b)))
     if(a==='key')return console.log(files.objectKey(b))
     if(a==='delete'){files.remove(b);return console.log('Deleted local snapshot')}
     if(a==='retention'&&args.length===2)return console.log(JSON.stringify(files.retention()))
     if(a==='purge'&&args.length===2){
       const result=files.purge()
       if(result.failed.length||result.invalid.length)process.exitCode=1
       return console.log(JSON.stringify(result))
     }
     if(a==='preview')return console.log(JSON.stringify(files.plan(b,c,d,args[5])))
     if(a==='transfer')return console.log(JSON.stringify(await files.transfer(b,c,d,args[5],process.env.PROOF_OBJECT_URL??'',fetch,args[6])))
     throw Error('Expected save, read, verify, key, delete, retention, purge, preview or transfer')
   }
   if(command==='wake'){
     const {previewWake,deliverWake}=await import('./notify.ts')
     const queue=await session()
     if(a==='preview')return console.log(JSON.stringify(previewWake(queue,b)))
     if(a!=='send'||!c)throw Error('Expected wake send URL SHA256')
     const result=await deliverWake(queue,b,c,process.env.PROOF_WAKE_KEY??'')
     console.log(JSON.stringify(result))
     if(result.state==='unacknowledged')process.exitCode=1
     return
   }
   if(command==='publication'){
     const queue=await session()
     queue.requireOperator()
     if(a==='discover'){
       const {discoverFile}=await import('./discovery.ts')
       return console.log(JSON.stringify(discoverFile(b,c,d),null,2))
     }
     const {readPublication,previewPublication,comparePublication}=await import('./publication.ts')
     if(a==='design'){
       if(team)throw Error('Design references are local only')
       const {registerDesign}=await import('./design.ts')
       return console.log(JSON.stringify(registerDesign(b)))
     }
     const yaml=readPublication(b)
     if(team&&previewPublication(yaml).plan.designs.length)throw Error('Design references are local only')
     if(a==='preview')return console.log(JSON.stringify(previewPublication(yaml),null,2))
     if(a!=='run'||!c)throw Error('Expected publication run FILE SHA256')
     const execute=async(id?:ReturnType<typeof crypto.randomUUID>)=>{
       const report=await comparePublication(yaml,c,await queue.configuration())
       if(id)report.id=id
       if(team)report.config.retention='project database'
       return (await session()).save(report)
     }
     return console.log(JSON.stringify(await (team||db.lock?execute():trackLocal(db,'publication',execute))))
   }
   if(command==='issue-event')return console.log(JSON.stringify(await (await session()).triage(a,Number(b),c,d,args[5])))
   if(command==='summary')return console.log(JSON.stringify(await (await session()).summary(a),null,2))
   if(command==='report-links'){
     if(args.length!==({index:3,preview:4,apply:5} as Record<string,number>)[a])throw Error('Expected index RUN, preview RUN FILE or apply RUN FILE SHA256')
     if(c&&statSync(c).size>235000)throw Error('Report index too large')
     let value
     try{if(c)value=JSON.parse(readFileSync(c,'utf8'))}catch{throw Error('Invalid report index file')}
     return console.log(JSON.stringify(await (await session()).reportLinks(b,a,value,d)))
   }
   if(command==='record')return console.log(JSON.stringify(await (await session()).record(a,Number(b))))
   if(command==='reconcile')return console.log(JSON.stringify(await (await session()).reconcile(a,b,c)))
   if(command==='backup'){
     const snapshot=await (await session()).backup()
     writeFileSync(a,JSON.stringify(snapshot),{flag:'wx',mode:0o600})
     return console.log(JSON.stringify({saved:snapshot.runs.length}))
   }
   if(command==='restore'){
     const queue=await session()
     queue.requireOperator()
     return console.log(JSON.stringify(await queue.restore(checked!.value)))
   }
   if(command==='run'||command==='replay'){
     const queue=await session()
     queue.requireOperator()
     const assignment=command==='replay'?await queue.replay(a,b):await queue.configuration()
     const {run}=await import('./campaign.ts')
     const execute=async(id?:ReturnType<typeof crypto.randomUUID>)=>{
       const report=await run(team?'project database':'local database',assignment)
       if(id)report.id=id
       return (await session()).save(report)
     }
     return console.log(JSON.stringify(await (team||db.lock?execute():trackLocal(db,command==='run'?'sample':'replay',execute))))
   }
   if(command==='config'){
     const queue=await session()
     const {encode}=await import('./settings.ts')
     if(a==='export')return process.stdout.write(encode(await queue.configuration(b===undefined?undefined:Number(b))))
     queue.requireOperator()
     if(!['preview','apply'].includes(a)||statSync(b).size>8192)throw Error('Expected config export, preview FILE or apply FILE REVISION')
     const input=readFileSync(b,'utf8')
     return console.log(JSON.stringify(a==='preview'?await queue.preview(input):await queue.apply(input,Number(c))))
   }
   const keys=argumentsFor(command)
   if(keys.length!==args.length-1)throw Error('Expected '+keys.join(' '))
   const params=Object.fromEntries(keys.map((key,i)=>[key,args[i+1]]))
   console.log(JSON.stringify(await call(command,params)))
 }finally{await db.close()}
}
main().catch(error=>{
 console.error(process.argv.includes('--team')?'Team operation failed. Check access, arguments and database.':error.message)
 process.exitCode=1
})
