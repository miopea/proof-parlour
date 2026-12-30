import {hostedSnapshot,managedBlobs,type BlobStore} from './evidence.ts'
import {portrait} from './portraits.ts'
import {captureZip,captureVersion,captureHash,capturePractice} from './capture-package.ts'
import {staffInbox} from './passages.ts'
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http'
import {z} from 'zod'
import {readFileSync} from 'node:fs'
import {timingSafeEqual,createHash} from 'node:crypto'
import {connect,type Database} from './database.ts'
import {workspace} from './queue.ts'
import {reportSchema} from './archive.ts'
import {fixtureConfig} from './journey.ts'
import {isDeepStrictEqual} from 'node:util'
import {version} from './version.ts'
import {publicationPlan} from './publication.ts'
import {encode} from './settings.ts'
import {message,versions} from './protocol.ts'
import {reviewCall,reviewTools} from './review-service.ts'

const html=readFileSync(new URL('./studio.html',import.meta.url),'utf8')
 .replace('<html lang="en">','<html lang="en" data-hosted="true">')
 .replace('Local workspace','Hosted workspace')
 .replace('Review inbox</title>','Proofs</title>')
 .replace('id="launch"','id="launch" hidden')
 .replace('id="getCapture" hidden','id="getCapture"')
 .replace('CAPTURE_VERSION',captureVersion)
 .replace('CAPTURE_SHA256',captureHash)
const script=html.split('<script>')[1].split('</script>')[0].replaceAll('\r\n','\n')
const scriptHash=createHash('sha256').update(script).digest('base64')
type Options={blobs?:BlobStore,org:string,origin:string,operators:string[],reviewers:string[],runnerHash:string,open:()=>Promise<Database>,inboxDays?:number,agents?:string[],publicationHash?:string}

async function body(req:IncomingMessage){
 if(!/^application\/json(?:;\s*charset=utf-8)?$/i.test(req.headers['content-type']||''))throw Error()
 let size=0
 const chunks=[]
 for await(const chunk of req){
   size+=chunk.length
   if(size>256000)throw Error()
   chunks.push(chunk)
 }
 return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

const name=z.string().min(1).max(100).refine(s=>s.trim()===s&&s!=='@local'&&!s.includes('\0'))
const extraScope=z.strictObject({
 org:name,project:name,operators:z.array(name).min(1),reviewers:z.array(name),agents:z.array(name).optional(),
 runnerHash:z.hash('sha256'),inboxDays:z.number().int().min(0).max(90).optional(),publicationHash:z.hash('sha256').optional()
})
export function hosted(options:Options,additional:unknown=[]){
 const scopes=[{...options,project:'proofparlour'},...z.array(extraScope).max(100).parse(additional).map(s=>({
   ...s,open:options.open,origin:options.origin
 }))]
 const handlers=scopes.map(projectHandler)
 const readiness=handlers[Math.max(0,scopes.findIndex(s=>s.inboxDays))]
 const credentials=new Set<string>(),projects=new Set<string>(),identities=new Set<string>()
 for(const s of scopes){
   const scope=JSON.stringify([s.org,s.project])
   if(projects.has(scope)||credentials.has(s.runnerHash))throw Error('Duplicate scope or worker')
   projects.add(scope)
   credentials.add(s.runnerHash)
   for(const principal of new Set([...s.operators,...s.reviewers,...s.agents??[]])){
     if(identities.has(principal))throw Error('Ambiguous membership')
     identities.add(principal)
   }
 }
 return createServer((req,res)=>{
   if(req.url==='/api/ready')return readiness(req,res)
   const worker=req.url==='/worker'
   const principal=req.headers['x-ms-client-principal-id']
   const token=worker?/^Bearer ([a-f0-9]{64})$/.exec(String(req.headers['x-proof-runner']||''))?.[1]:undefined
   const digest=token?createHash('sha256').update(token).digest():null
   const matches=scopes.flatMap((s,i)=>{
     if(worker)return digest&&timingSafeEqual(digest,Buffer.from(s.runnerHash,'hex'))?[i]:[]
     if(typeof principal!=='string'||req.headers['x-ms-client-principal-idp']!=='aad')return []
     return s.operators.includes(principal)||s.reviewers.includes(principal)||s.agents?.includes(principal)?[i]:[]
   })
   if(matches.length!==1){res.writeHead(403,{'Cache-Control':'no-store','Content-Type':'application/json'});return res.end('{}')}
   return handlers[matches[0]](req,res)
 })
}
function projectHandler(options:Options&{project:string}){
 const project=options.project
 const {org,origin,operators,reviewers,runnerHash}=options
 const agents=options.agents??[]
 if(agents.some(id=>!id||operators.includes(id)||reviewers.includes(id)))throw Error('Use separate reviewer identities')
 const days=options.inboxDays??0
 if(!Number.isSafeInteger(days)||days<0||days>90)throw Error('Invalid passage retention')
 const page=html.replace('data-hosted="true"','data-hosted="true" data-days="'+days+'" data-storage="'+(options.blobs?'on':'off')+'"')
 if(!org||!operators.length||!/^https:\/\/[a-z0-9.-]+$/.test(origin)||!/^[a-f0-9]{64}$/.test(runnerHash))throw Error('Missing application configuration')
 return async(req:IncomingMessage,res:ServerResponse)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('X-Content-Type-Options','nosniff')
   res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
   function send(status:number,data:unknown={}){
     res.writeHead(status,{'Content-Type':'application/json'})
     res.end(JSON.stringify(data))
   }
   const path=req.url||''
   if(req.method==='GET'&&path==='/api/ready'){
     let db:Database|undefined
     try{
       db=await options.open()
       await db.query('SELECT run_id FROM runs WHERE 1=0')
       await db.query('UPDATE requests SET attempts=attempts WHERE 1=0')
       if(days)await db.query('SELECT id FROM staff_passages WHERE 1=0')
       return send(200,{ready:true,version})
     }catch{return send(503,{ready:false})}
     finally{await db?.close().catch(()=>{})}
   }
   const worker=path==='/worker'
   const post=req.method==='POST'
   const principal=req.headers['x-ms-client-principal-id']
   const remote=path==='/mcp'||path.startsWith('/api/review/')
   let reviewer='',operator=false
   if(worker){
     const token=/^Bearer ([a-f0-9]{64})$/.exec(String(req.headers['x-proof-runner']||''))?.[1]
     if(!post||!token||!timingSafeEqual(createHash('sha256').update(token).digest(),Buffer.from(runnerHash,'hex')))return send(403)
     operator=true
     reviewer='runner'
   }else{
     // Only deploy behind App Service Authentication with a single-tenant issuer.
     if(req.headers['x-ms-client-principal-idp']!=='aad'||typeof principal!=='string'||!principal)return send(403)
     if(remote){
       if(!agents.includes(principal)||req.headers.cookie||!/^Bearer \S+$/i.test(req.headers.authorization||''))return send(403)
       if(req.headers.origin!==undefined&&req.headers.origin!==origin)return send(403)
       if(!post){res.setHeader('Allow','POST');return send(405)}
       const version=req.headers['mcp-protocol-version']
       if(path==='/mcp'){
         if(version!==undefined&&!versions.includes(String(version)))return send(400)
         const accepts=(req.headers.accept||'').split(',').map(v=>v.split(';')[0].trim())
         if(!accepts.includes('application/json')||!accepts.includes('text/event-stream'))return send(406)
       }
       let db:Database|undefined
       try{
         const input=await body(req)
         db=await options.open()
         const queue=workspace(db,{org,project,reviewer:'agent:'+principal,role:'reviewer'})
         if(path==='/mcp'){
           const reply=await message(reviewTools(true),(name,args)=>reviewCall(queue,name.slice(9),args,true),input)
           if(!reply){res.writeHead(202);return res.end()}
           return send(reply.id===null?400:200,reply)
         }
         const action=path.slice('/api/review/'.length)
         if(!reviewTools(true).some(t=>t.name==='campaign_'+action))return send(404)
         return send(200,await reviewCall(queue,action,input,true))
       }catch{return send(400)}
       finally{await db?.close().catch(()=>{})}
     }
     reviewer=principal
     operator=operators.includes(principal)
     if(!operator&&!reviewers.includes(principal))return send(403)
     if(post&&(req.headers.origin!==origin||req.headers['sec-fetch-site']!=='same-origin'))return send(403)
     if(!post&&req.method!=='GET')return send(405)
     if(!post&&portrait(path,res))return
     if(!post&&path==='/capture-check'){
       res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Referrer-Policy':'no-referrer',
         'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"})
       return res.end(capturePractice)
     }
     if(!post&&path==='/capture.zip'){
       res.writeHead(200,{'Content-Type':'application/zip','Content-Length':captureZip.length,
         'Content-Disposition':'attachment; filename="proofparlour-capture-'+captureVersion+'.zip"'})
       return res.end(captureZip)
     }
     if(!post&&path==='/'){
       res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
       return res.end(page)
     }
   }
   let db:Database|undefined
   try{
     if(post&&path==='/contract'){
       if(!operator||req.headers['x-proof-action']!=='contract')return send(403)
       try{return send(200,await (await import('./api-check.ts')).studioContract(await body(req)))}
       catch{return send(400)}
     }
     if(path==='/evidence'){
       if(!options.blobs||!operator||!post||req.headers['x-proof-action']!=='evidence')return send(403)
       const request=await body(req)
       db=await options.open()
       return send(200,await hostedSnapshot(workspace(db,{org,project,reviewer,role:'operator'}),request,options.blobs))
     }
     const passages=days>0&&path==='/passages'&&post&&req.headers['x-proof-action']==='passages'
     const publication=operator&&post&&path==='/publication'&&req.headers['x-proof-action']==='publication'
     const linking=operator&&post&&path==='/report-links'&&req.headers['x-proof-action']==='report-links'
     const comparison=operator&&post&&path==='/reconcile'&&req.headers['x-proof-action']==='reconcile'
     const input=post&&(worker||passages||publication||comparison||linking||path==='/review'||path==='/setup'||path==='/issues'||path==='/replay')?await body(req):null
     if(comparison&&input.action!=='preview')return send(403)
     db=await options.open()
     const queue=workspace(db,{org,project,reviewer,role:operator?'operator':'reviewer'})
     if(linking)return send(200,await queue.reportLinks(input.id,input.action,input.value,input.approval))
     if(comparison)return send(200,await queue.reconcile(input.value,input.id))
     if(!post&&path==='/api/access'){
       await queue.configuration()
       return send(200,{role:operator?'operator':'reviewer',project,version,inboxDays:days,
         ...(operator?{reviewerConfigured:reviewers.some(id=>!operators.includes(id)),
           agentConfigured:agents.length>0,publicationConfigured:!!options.publicationHash}:{})})
     }
     if(days&&(!post&&path==='/reviews'||passages)){
       const inbox=staffInbox(db,{org,project,reviewer},days)
       if(!post)return send(200,(await inbox.list()).map(row=>({...row,candidates:[]})))
       if(input.action==='import'&&input.confirmDays===days)return send(200,await inbox.submit(input.value))
       if(input.action==='claim')return send(200,await inbox.claim(input.id))
       if(input.action==='release')return send(200,await inbox.complete(input.lease))
       if(input.action==='finish'&&typeof input.note==='string')return send(200,await inbox.complete(input.lease,input.note))
       return send(400)
     }
     if(publication){
       const revision=await queue.configuration()
       const preview=publicationPlan(input.value,revision)
       const allowed=preview.sha256===options.publicationHash&&!preview.plan.designs.length
       if(input.action==='preview')return send(200,{...preview,allowed})
       if(!allowed||input.action!=='run'||input.approval!==preview.sha256||input.expected!==revision.revision)return send(403)
       return send(202,await queue.schedule({...revision,publication:{yaml:input.value,approval:preview.sha256}}))
     }
     if(worker){
       if(input.action==='pull')return send(200,await queue.pull())
       if(input.action!=='complete'||typeof input.lease!=='string')return send(400)
       const data=reportSchema.parse(input.report)
       const task=await queue.assignment(data.id,input.lease)
       if(task.rehearsal!==data.rehearsal?.version||task.rehearsal&&(task.publication||task.replay))return send(400)
       const preview=task.publication?publicationPlan(task.publication.yaml,task):null
       if(preview){
         if(preview.sha256!==options.publicationHash||preview.sha256!==task.publication?.approval||
            preview.plan.designs.length||data.designs||!data.engine.startsWith(preview.plan.engine+' ')||
            !data.sourceHashes.some(s=>s.file==='manifest'&&s.sha256===preview.sha256))return send(400)
         for(const [index,route] of preview.config.pages.entries()){
           const build=preview.config.builds[index<preview.plan.routes.length?0:1]
           for(const v of preview.config.viewports){
             if(data.inventory.filter(p=>p.route===route&&p.viewport===v.name&&isDeepStrictEqual(p.build,build)).length!==1)return send(400)
           }
         }
         if(data.inventory.length!==preview.requests*preview.config.viewports.length)return send(400)
         // Both sites are approved, but a link on one must never count as a step on the other.
         const belongs=(route:string,build:typeof data.config.builds[number])=>{
           const pair=preview.config.pages.indexOf(route)
           return pair>=0&&isDeepStrictEqual(preview.config.builds[pair<preview.plan.routes.length?0:1],build)
         }
         if(data.journeys.some(j=>!belongs(j.route,j.build)||j.destination!==undefined&&!belongs(j.destination,j.build)||
            j.state==='discovered'&&!j.destination)||
            data.findings.some(f=>f.locations.some(loc=>!belongs(loc.route,loc.build))))return send(400)
       }else if(data.designs)return send(400)
       const campaign=preview?.config??fixtureConfig(task)
       const {config,coverage}=data
       const observations=[...data.inventory,...data.journeys,...data.findings.flatMap(f=>f.locations)]
       if(observations.some(row=>!campaign.builds.some(b=>isDeepStrictEqual(row.build,b))||
         !campaign.viewports.some(v=>v.name===row.viewport))||
         data.api.some(row=>!campaign.builds.some(b=>isDeepStrictEqual(row.build,b))))return send(400)
       const approved=new Set([...campaign.pages,...campaign.api])
       if(config.retention!=='project database'||config.name!==campaign.name||config.standards!==campaign.standards||
         !isDeepStrictEqual(config.builds,campaign.builds)||!isDeepStrictEqual(config.pages,campaign.pages)||
         data.inventory.length!==coverage.documents||data.api.length!==coverage.apiChecks||
         data.inventory.some(row=>!campaign.pages.includes(row.route))||
         data.api.some(row=>!campaign.api.includes(row.endpoint))||
         data.journeys.some(j=>!approved.has(j.route)||j.destination&&!approved.has(j.destination))||
         data.findings.some(f=>f.locations.some(l=>!approved.has(l.route))))return send(400)
       const expected={...campaign,retention:'project database' as const}
       if(!isDeepStrictEqual(config,expected))return send(400)
       if(data.inventory.some(row=>row.persona!==config.persona)||data.findings.some(f=>!f.locations.length))return send(400)
       if(!preview&&!task.replay){
         const length=Math.min(3,config.maxPagesPerJourney)
         if(data.inventory.length!==length*config.builds.length*config.viewports.length||
            data.api.length!==config.api.length*config.builds.length)return send(400)
         for(const [i,build] of config.builds.entries()){
           const routes=[config.pages[0],config.pages[1],config.pages[2+i]].slice(0,length)
           for(const route of routes)for(const v of config.viewports){
             if(data.inventory.filter(p=>p.route===route&&p.viewport===v.name&&isDeepStrictEqual(p.build,build)).length!==1)return send(400)
           }
           for(const endpoint of config.api){
             if(data.api.filter(a=>a.endpoint===endpoint&&a.checks&&isDeepStrictEqual(a.build,build)).length!==1)return send(400)
           }
         }
       }
       const observed=(loc:typeof observations[number])=>data.inventory.some(p=>p.route===loc.route&&
         p.viewport===loc.viewport&&isDeepStrictEqual(p.build,loc.build))||
         (loc.viewport===config.viewports[0].name&&data.api.some(a=>a.endpoint===loc.route&&isDeepStrictEqual(a.build,loc.build)))
       if(data.journeys.some(row=>row.state!=='excluded'&&!observed(row))||
         data.findings.some(f=>f.locations.some(l=>!observed(l))))return send(400)
       if(task.replay){
         if(data.inventory.length>campaign.pages.length||!data.inventory.length||
           data.inventory.some((row,i)=>row.route!==campaign.pages[i])||
           (data.inventory.length<campaign.pages.length&&!data.findings.some(f=>['journey-link-missing','broken-destination'].includes(f.rule))))return send(400)
       }
       const report={...data,config:expected,started:new Date(data.started),id:data.id as ReturnType<typeof crypto.randomUUID>}
       return send(200,await queue.save(report,input.lease))
     }
     if(!post&&path==='/runs'){
       const pending=await queue.pending()
       return send(200,{pending,plan:await queue.plan(),history:await queue.history(),running:!!pending&&pending.state!=='failed',canLaunch:operator})
     }
     if(operator&&path==='/setup'){
       if(!post){
         const current=await queue.configuration()
         return send(200,{yaml:encode(current),revision:current.revision})
       }
       if(req.headers['x-proof-action']!=='setup')return send(403)
       switch(input.action){
         case 'preview':return send(200,await queue.preview(input.yaml))
         case 'apply':return send(200,await queue.apply(input.yaml,input.expected))
         case 'book':return send(200,await queue.book(input.due,input.everyMinutes,input.count,input.expected))
         case 'cancel':return send(200,await queue.cancel(input.id))
       }
     }
     if(post&&path==='/issues'&&req.headers['x-proof-action']==='issues'){
       if(!operator&&!['comment','propose-rule'].includes(input.action))return send(403)
       return send(200,await queue.triage(input.id,input.item,input.action,input.value,input.expected))
     }
     if(!post&&operator&&/^\/summary\/[0-9a-f-]{36}$/.test(path))return send(200,await queue.summary(path.slice(9)))
     if(!post&&/^\/runs\/[a-f0-9-]{36}$/.test(path))return send(200,await queue.inspect(path.slice(6)))
     if(post&&operator&&path==='/replay'&&req.headers['x-proof-action']==='replay')
       return send(202,await queue.schedule(await queue.replay(input.id,input.approval)))
     if(post&&path==='/runs'&&operator&&req.headers['x-proof-action']==='synthetic')return send(202,await queue.schedule())
     if(post&&path==='/runs'&&operator&&req.headers['x-proof-action']==='synthetic-rehearsal')
       return send(202,await queue.schedule({...await queue.configuration(),rehearsal:'bookmark-v4'}))
     if(post&&path==='/review'&&req.headers['x-proof-action']==='review'){
       const {action,id,lease,note,outcome}=input
       if(action==='claim'&&typeof id==='string')return send(200,await queue.claim(id,input.item))
       if(typeof lease!=='string')return send(400)
       if(action==='release')return send(200,await queue.release(lease))
       if(action==='heartbeat')return send(200,await queue.heartbeat(lease))
       if(action==='checkpoint')return send(200,await queue.checkpoint(lease,note))
       if(action==='finish')return send(200,await queue.finish(lease,outcome,note))
     }
     send(403)
   }catch{send(db?409:503)}
   finally{await db?.close().catch(()=>{})}
 }
}

if(import.meta.main){
 const env=process.env
 const database=env.PROOF_DATABASE_URL
 if(!env.WEBSITE_SITE_NAME||!database||!database.startsWith('postgresql://')||
   new URL(database).searchParams.get('sslmode')!=='verify-full')throw Error('App Service and verified PostgreSQL required')
 hosted({blobs:env.PROOF_BLOB_ACCOUNT?managedBlobs(env.PROOF_BLOB_ACCOUNT):undefined,org:env.PROOF_ORG!,origin:env.PROOF_ORIGIN!,operators:(env.PROOF_OPERATORS||'').split(',').filter(Boolean),
   reviewers:(env.PROOF_REVIEWERS||'').split(',').filter(Boolean),runnerHash:env.PROOF_RUNNER_HASH!,
   inboxDays:Number(env.PROOF_STAFF_INBOX_DAYS||0),publicationHash:env.PROOF_PUBLICATION_SHA256,
   agents:(env.PROOF_AGENTS||'').split(',').map(s=>s.trim()).filter(Boolean),
   open:()=>connect(database)},JSON.parse(env.PROOF_ADDITIONAL_PROJECTS||'[]')).listen(Number(env.PORT||8080),'0.0.0.0')
}
