import {readFileSync,writeFileSync} from 'node:fs'
import type {Assignment} from './journey.ts'
import {setTimeout as delay} from 'node:timers/promises'
import {settings} from './settings.ts'

export async function approvedPublication(task:Assignment,file:string|undefined,approval:string|undefined){
 if(!file||!approval||!task.publication||task.replay||task.publication.approval!==approval)
   throw Error('Publication is outside this runner’s scope')
 const {readPublication,publicationPlan}=await import('./publication.ts')
 const yaml=readPublication(file)
 const preview=publicationPlan(yaml,task)
 if(preview.sha256!==approval||preview.plan.designs.length||task.publication.yaml!==yaml)throw Error('Unapproved publication')
 // Consume one permission before any GET. A lost lease cannot repeat external requests.
 writeFileSync(file+'.'+approval+'.used',new Date().toISOString(),{flag:'wx',mode:0o600})
 return {yaml,approval}
}
export async function collect(origin:string,key:string,handleSignals=true){
 const url=new URL('/worker',origin)
 if(url.protocol!=='https:'||url.origin!==origin||!/^[a-f0-9]{64}$/.test(key))throw Error('Invalid runner configuration')
 async function post(input:object){
   const res=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(25000),
     headers:{'Content-Type':'application/json','X-Proof-Runner':'Bearer '+key},body:JSON.stringify(input)})
   if(!res.ok)throw Error('Worker HTTP '+res.status)
   return res.json()
 }
 const job=await post({action:'pull'})
 if(!job)return false
 const {revision}=job.revision
 if(!Number.isSafeInteger(revision)||revision<0||typeof job.id!=='string'||typeof job.lease!=='string')throw Error('Invalid assignment')
 const task={revision,settings:settings.parse(job.revision.settings),replay:job.revision.replay,publication:job.revision.publication,rehearsal:job.revision.rehearsal}
 if(task.rehearsal!==undefined&&(!['bookmark-v1','bookmark-v2','bookmark-v3','bookmark-v4'].includes(task.rehearsal)||task.replay||task.publication))throw Error('Invalid rehearsal assignment')
 const report=await (async()=>{
   if(!task.publication)return (await import('./campaign.ts')).run('project database',task,handleSignals)
   const {yaml,approval}=await approvedPublication(task,process.env.PROOF_PUBLICATION_FILE,process.env.PROOF_PUBLICATION_SHA256)
   const {comparePublication}=await import('./publication.ts')
   const result=await comparePublication(yaml,approval,task,undefined,undefined,handleSignals)
   result.config.retention='project database'
   return result
 })()
 report.id=job.id
 await post({action:'complete',lease:job.lease,report})
 return true
}

// Interrupt only the polling delay. A pull already in progress can return a leased assignment.
export async function pollWorker(pull:()=>Promise<boolean>,stop:AbortSignal,once=false){
 let wait=10000
 while(!stop.aborted){
   try{
     const done=await pull()
     if(done||once)console.log(done?'Campaign collected':'No work')
     wait=10000
   }catch(error){
     console.error(error instanceof Error&&/^Worker HTTP \d+$/.test(error.message)?error.message:'Collection failed')
     if(once)process.exitCode=1
     wait=Math.min(120000,wait*2)
   }
   if(once||stop.aborted)break
   try{await delay(wait,undefined,{signal:stop})}
   catch(error){if(!stop.aborted)throw error}
 }
}

if(import.meta.main){
 const origin=process.env.PROOF_ORIGIN!
 const key=readFileSync(process.env.PROOF_KEY_FILE!,'utf8').trim()
 const once=process.argv.includes('--once')
 const stop=new AbortController()
 if(!once){
   process.on('SIGTERM',()=>stop.abort())
   process.on('SIGINT',()=>stop.abort())
 }
 await pollWorker(()=>collect(origin,key,once),stop.signal,once)
}
