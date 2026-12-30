#!/usr/bin/env node
import {version} from './version.ts'

const command=process.argv[2]
if(!command||['help','-h','--help'].includes(command)){
 console.log(`The Proof Parlour
  proofparlour studio
  proofparlour run                            (local sample)
  proofparlour grant preview FILE.json
  proofparlour rehearsal preview | run
  proofparlour api preview FILE | run FILE SHA256 | rehearsal
  proofparlour feedback serve | invite PAGE [MINUTES] | revoke ID
  proofparlour capture demo | import FILE | list | claim | finish LEASE REVIEW | mcp
  proofparlour publication preview FILE | run FILE SHA256
  proofparlour publication design APPROVED.png
  proofparlour publication discover ORIGIN SITEMAP.xml
  proofparlour publication discover ORIGIN PAGE.html BASE_PATH
  proofparlour [--team] journeys RUN | replay RUN SHA256
  proofparlour [--team] finding LEASE NOTE | reconcile FIRST_RUN SECOND_RUN [SHA256]
  proofparlour [--team] changes REVIEWED_RUN SAVED_COMPARISON.json
  proofparlour [--team] changes preview REVIEWED_RUN OWNER/REPO
  proofparlour [--team] changes fetch REVIEWED_RUN OWNER/REPO APPROVAL
  proofparlour [--team] wake preview URL | wake send URL SHA256
  proofparlour inbox listen | pending | ack EVENT
  proofparlour [--team] files save RUN DAYS | read KEY | verify KEY ORIGINAL_SHA256 | key KEY | delete KEY | retention | purge
  proofparlour [--team] files preview KEY OPERATION URL [ORIGINAL_SHA256]
  proofparlour [--team] files transfer KEY OPERATION URL APPROVAL [ORIGINAL_SHA256]
  proofparlour [--team] checkin | history | brief ID | evidence ID ITEM | retests ID
  proofparlour [--team] report-links index RUN
  proofparlour [--team] report-links preview RUN FILE
  proofparlour [--team] report-links apply RUN FILE SHA256
  proofparlour [--team] summary ID
  proofparlour [--team] backup FILE
  proofparlour verify-archive FILE
  proofparlour [--team] restore FILE [SHA256]
  proofparlour [--team] read ID | claim ID | claim_item ID ITEM | mcp
  proofparlour [--team] heartbeat LEASE | checkpoint LEASE NOTE | release LEASE
  proofparlour [--team] finish LEASE OUTCOME NOTE
  proofparlour --version`)
}else if(['-v','--version'].includes(command)){
 console.log('The Proof Parlour '+version)
}else if(command==='inbox'){
 try{(await import('./wake-inbox.ts')).inboxCommand(process.argv.slice(3))}
 catch{console.error('Check the inbox action, private database, route and key configuration.');process.exitCode=1}
}else if(command==='rehearsal'){
 const {rehearsalPlan,rehearse}=await import('./rehearsal.ts')
 if(process.argv.length!==4||!['preview','run'].includes(process.argv[3])){
   console.error('Use rehearsal preview or rehearsal run without additional arguments.')
   process.exitCode=1
 }else if(process.argv[3]==='preview')console.log(JSON.stringify(rehearsalPlan,null,2))
 else{
   try{
     const result=await rehearse()
     console.log(JSON.stringify(result,null,2))
     if(!result.passed)process.exitCode=1
   }catch{console.error('Isolated rehearsal failed. Check the Chromium installation and try again.');process.exitCode=1}
 }
}else if(command==='grant'){
 try{
   const {lstatSync,readFileSync}=await import('node:fs')
   const {previewGrant}=await import('./routing.ts')
   const path=process.argv[4]
   if(process.argv[3]!=='preview'||process.argv.length!==5)throw Error()
   const stat=lstatSync(path)
   if(!stat.isFile()||stat.size>8192)throw Error()
   console.log(JSON.stringify(previewGrant(JSON.parse(readFileSync(path,'utf8'))),null,2))
 }catch{console.error('Use grant preview FILE.json with non-secret labels and a bounded grant.');process.exitCode=1}
}else if(command==='api'){
 const {apiCommand}=await import('./api-check.ts')
 try{
   const result=await apiCommand(process.argv[3],process.argv[4],process.argv[5])
   console.log(JSON.stringify(result,null,2))
   if('results' in result&&result.results.some(r=>!r.valid))process.exitCode=1
 }catch{console.error('Check the contract, command and approval digest.');process.exitCode=1}
}else if(command==='studio'||command==='capture'||command==='feedback'){
 if(command==='capture')process.argv.splice(2,1)
 await import('./proof.ts')
}else await import('./work.ts')
