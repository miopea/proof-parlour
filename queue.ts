import {isDeepStrictEqual} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import type {Database} from './database.ts'
import type {reportSchema} from './archive.ts'
import type {z} from 'zod'
import type {Revision} from './settings.ts'
import {approveJourney,journeys,publicationPaths,type Assignment} from './journey.ts'
import {score} from './score.ts'

type Stored=z.infer<typeof reportSchema>
type Report=Omit<Stored,'started'|'config'|'coverage'|'journeys'> & {
 started:Date|string,config:Omit<Stored['config'],'environment'|'retention'|'maxSubmissions'|'concurrency'> & {
   environment:string,retention:string,maxSubmissions:number,concurrency:number
 },coverage:{documents:number,apiChecks:number,reviewed:number,submissions:number},
 journeys:Array<Omit<Stored['journeys'][number],'state'> & {state:string}>
}
type Member={org:string,project:string,reviewer:string,role:'operator'|'reviewer'}
const digest=(token:string)=>createHash('sha256').update(token).digest('hex')
const scope='org=$1 AND project=$2'
const outcomes=['confirmed','dismissed','needs-evidence']
const exceptionDays=new Map([['except-7d',7],['except-30d',30]])
const exceptionEnd=(operation:string,created:number)=>created+(exceptionDays.get(operation)??0)*86400
function note(value:string){
 if(typeof value!=='string'||!value.trim()||value.length>4000||value.includes('\0'))throw Error('Expected a short review note')
 return value
}
// A finding may apply to multiple visits. Count each affected visit once.
function visitCoverage(report:Report,jobs:Record<string,any>[]){
 const key=(p:Report['inventory'][number]|Report['findings'][number]['locations'][number])=>
   JSON.stringify([p.route,p.viewport,Object.entries(p.build).sort()])
 const items=new Map<string,Set<number>>()
 for(const job of jobs)for(const loc of report.findings[job.item].locations){
   const k=key(loc)
   if(!items.has(k))items.set(k,new Set())
   items.get(k)!.add(job.item)
 }
 const visits=report.inventory.map(p=>Array.from(items.get(key(p))??[]))
 const affected=(match:(job:Record<string,any>)=>boolean)=>visits.filter(list=>list.some(i=>match(jobs[i]))).length
 const pages={
   withFindings:affected(()=>true),
   withWaiting:affected(j=>j.state==='Waiting'),
   withOpenEvidence:affected(j=>j.evidenceOpen),
   withStaffDecisions:affected(j=>j.decisionSource==='staff'),
   withAgentDecisions:affected(j=>j.decisionSource==='agents'),
   withCliDecisions:affected(j=>j.decisionSource==='cli'),
   unsuccessful:report.inventory.filter(p=>p.status<200||p.status>=300).length
 }
 return {visits,pages}
}
// A missing fingerprint can mean the check changed or never ran.
function retestGap(before:Report,after:Report,item:number){
 const a=before.config,b=after.config
 const finding=before.findings[item]
 if(a.standards!==b.standards||a.journey!==b.journey||before.engine!==after.engine||
    !isDeepStrictEqual(a.viewports,b.viewports)||a.builds.length!==b.builds.length)
   return 'Comparison settings changed'
 if(!finding.locations.length)return 'No page location to compare'
 for(const loc of finding.locations){
   const index=a.builds.findIndex(build=>isDeepStrictEqual(build,loc.build))
   if(index<0)return 'Unknown build'
   const at=(row:Report['findings'][number]['locations'][number])=>
     row.route===loc.route&&row.viewport===loc.viewport&&isDeepStrictEqual(row.build,b.builds[index])
   const visits=after.inventory.filter(row=>at(row)&&row.persona===b.persona)
   if(visits.length!==1)return 'Missing or ambiguous page observation'
   if(visits[0].status!==200)return 'Page request unsuccessful'
   if(after.journeys.some(row=>at(row)&&row.state==='blocked'&&
      (row.reason==='No successful baseline'||(finding.rule==='horizontal-overflow'&&row.reason?.includes('external styles')))))
     return 'Comparison blocked'
   if(finding.rule==='design-difference'){
     const original=before.designs?.find(d=>d.route===loc.route&&d.viewport===loc.viewport)
     if(!original||!after.designs?.some(d=>d.route===loc.route&&d.viewport===loc.viewport&&
       d.sha256===original.sha256&&d.maxChangedPercent===original.maxChangedPercent))
       return 'Design reference missing or changed'
   }
   if(after.findings.some(f=>f.rule===finding.rule&&f.locations.some(at)))
     return 'Similar finding still present'
 }
 return null
}
function fingerprint(report:Report,item:number){
 const finding=report.findings[item]
 if(!Number.isSafeInteger(item)||!finding)throw Error('Finding unavailable')
 const places=finding.locations.map(l=>[l.route,l.viewport]).sort()
 return digest(JSON.stringify([report.config.name,report.config.standards,report.config.persona,
   finding.rule,finding.evidence,places]))
}
function legacyReceiptKey(report:Report,item:number){
 const finding=report.findings[item]
 const locations=finding.locations.map(x=>[x.route,x.viewport,...Object.values(x.build)]).sort()
 return digest(JSON.stringify([report.config.name,report.config.standards,finding.rule,finding.evidence,locations]))
}

function receiptKey(report:Report,item:number){
 const c=report.config
 return digest(JSON.stringify(['scoped-v2',legacyReceiptKey(report,item),c.persona,c.environment,report.engine,c.builds.map(b=>Object.entries(b).sort()),c.journey,
   c.viewports.map(v=>[v.name,v.width,v.height,v.isMobile])]))
}

// Provisioning is a database-owner operation, never a reviewer tool.
export async function issue(db:Database,member:Member){
 const token=randomUUID()
 const {org,project,reviewer,role}=member
 if(reviewer?.startsWith("agent:stdio:")||[org,project,reviewer].some(x=>!x||x.length>100||x==='@local'))throw Error('Invalid membership')
 await db.query('INSERT INTO memberships(digest,org,project,reviewer,role) VALUES($1,$2,$3,$4,$5)',
   digest(token),org,project,reviewer,role)
 return token
}

export async function authenticate(db:Database,token:string,channel:'member'|'mcp'='member'){
 if(!token)throw Error('Membership required')
 const [member]=await db.query('SELECT org,project,reviewer,role FROM memberships WHERE digest=$1',digest(token))
 if(!member)throw Error('Membership required')
 if(channel==='mcp'){
   // Separate leases per credential and channel, even when a display name is shared.
   return workspace(db,{org:member.org,project:member.project,role:'reviewer',
     reviewer:'agent:stdio:'+digest('stdio-review/'+token)})
 }
 return workspace(db,member as Member)
}

// The local workstation namespace cannot be assigned to a team member.
export function local(db:Database,reviewer:'local'|'studio'|'mcp'='local'){
 return workspace(db,{org:'@local',project:'@local',reviewer,role:'operator'})
}

export function workspace(db:Database,member:Member){
 const {org,project,role,reviewer}=member
 const q=(sql:string,...values:(string|number)[])=>db.query(sql,org,project,...values)
 const state=`CASE WHEN stale=1 THEN 'Stale' WHEN outcome IS NOT NULL THEN 'Reviewed'
   WHEN lease IS NULL AND expires>${db.now} THEN 'Excepted'
   WHEN expires>${db.now} THEN 'In review' ELSE 'Waiting' END`
 // An exception delays eligibility without issuing a lease or recording a review.
 async function exceptions(keys:string[]){
   const result=new Map<string,number>()
   if(!keys.length)return result
   const rows=await q(`SELECT fingerprint,operation,created,${db.now} AS observed FROM issue_events
     WHERE ${scope} AND operation IN ('except-7d','except-30d','withdraw')
     AND fingerprint IN (${keys.map((_,i)=>'$'+(i+3)).join(',')}) ORDER BY seq`,...keys)
   for(const row of rows){
     const until=exceptionEnd(row.operation,Number(row.created))
     if(row.operation!=='withdraw'&&until>Number(row.observed))result.set(row.fingerprint,until)
     else result.delete(row.fingerprint)
   }
   return result
 }
 function requireOperator(){
   if(role!=='operator')throw Error('Operator required')
 }
 async function transaction<T>(work:()=>Promise<T>,readOnly=false){
   await db.query(readOnly?(db.lock?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN'):
     (db.lock?'BEGIN':'BEGIN IMMEDIATE'))
   try{
     if(db.lock&&!readOnly)await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',JSON.stringify([org,project]))
     const result=await work()
     await db.query('COMMIT')
     return result
   }catch(error){await db.query('ROLLBACK');throw error}
 }
 async function save(report:Report,collectionLease?:string){
   requireOperator()
   const id=report.id
   const name=report.config.name
   const started=new Date(report.started).toISOString()
   const payload=JSON.stringify(report)
   return transaction(async()=>{
     if(collectionLease!==undefined){
       const [task]=await q(`DELETE FROM requests WHERE ${scope} AND id=$3 AND lease=$4 AND expires>${db.now}
          RETURNING revision`,id,collectionLease)
       if(!task||JSON.parse(task.revision).revision!==report.config.revision)throw Error('Invalid collection lease')
     }
     const inserted=await q(`INSERT INTO runs(org,project,run_id,campaign,started,report)
       VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(org,project,run_id) DO NOTHING RETURNING run_id`,id,name,started,payload)
     if(!inserted.length){
       const [old]=await q(`SELECT report FROM runs WHERE ${scope} AND run_id=$3`,id)
       if(old.report!==payload)throw Error('Run ID conflict')
     }else{
       const [latest]=await q(`SELECT run_id FROM runs WHERE ${scope} AND campaign=$3 ORDER BY started DESC,seq DESC LIMIT 1`,name)
       // Keep completed history. Older unfinished reviews must never update a newer run.
       const keys=report.findings.map((_,i)=>fingerprint(report,i))
       const accepted=await exceptions(keys)
       for(const [item,finding] of report.findings.entries()){
         await q(`INSERT INTO jobs(org,project,run_id,item,priority,expires) VALUES($1,$2,$3,$4,$5,NULLIF(CAST($6 AS BIGINT),0))`,
           id,item,finding.rule==='broken-destination'?10:0,accepted.get(keys[item])??0)
       }
       if(report.findings.length)await q(`INSERT INTO wakes(org,project,run_id,event,due)
         VALUES($1,$2,$3,$4,${db.now})`,id,randomUUID())
       await q(`UPDATE jobs SET stale=1,lease=NULL,expires=NULL,holder=NULL WHERE ${scope}
         AND outcome IS NULL AND run_id<>$4 AND run_id IN
         (SELECT run_id FROM runs WHERE ${scope} AND campaign=$3)`,name,latest.run_id)
     }
     return {id,added:inserted.length}
   })
 }
 async function schedule(revision?:Assignment){
   requireOperator()
   revision??=await configuration()
   const [row]=await q(`INSERT INTO requests(org,project,id,revision) VALUES($1,$2,$3,$4)
     ON CONFLICT(org,project) DO UPDATE SET id=excluded.id,revision=excluded.revision,
     lease=NULL,expires=NULL,attempts=0 WHERE requests.attempts>=3 AND requests.expires<=${db.now}
     RETURNING id`,randomUUID(),JSON.stringify(revision))
   if(!row)throw Error('Campaign already scheduled')
   return {queued:row.id}
 }
 async function plan(){
   const [row]=await q(`SELECT id,revision,due,interval_seconds,remaining FROM schedules WHERE ${scope}`)
   if(!row)return null
   return {id:String(row.id),revision:JSON.parse(row.revision).revision,due:Number(row.due),
     everyMinutes:row.interval_seconds/60,remaining:row.remaining}
 }
 async function book(due:number,everyMinutes:number,count:number,expected:number){
   requireOperator()
   if(![due,everyMinutes,count,expected].every(Number.isSafeInteger)||count<1||count>30||
     everyMinutes<15||everyMinutes>7*1440)throw Error('Invalid schedule')
   return transaction(async()=>{
     const revision=await configuration()
     if(expected!==revision.revision)throw Error('Revision changed')
     const [row]=await q(`INSERT INTO schedules(org,project,id,revision,due,interval_seconds,remaining,author,created)
       SELECT $1,$2,$3,$4,$5,$6,$7,$8,${db.now} WHERE CAST($5 AS BIGINT)>${db.now}
       AND CAST($5 AS BIGINT)<=${db.now}+31622400 ON CONFLICT(org,project) DO NOTHING RETURNING id`,
       randomUUID(),JSON.stringify(revision),due,everyMinutes*60,count,reviewer)
     if(!row)throw Error('Schedule unavailable')
     return plan()
   })
 }
 async function cancel(id:string){
   requireOperator()
   const rows=await q(`DELETE FROM schedules WHERE ${scope} AND id=$3 RETURNING id`,id)
   if(!rows.length)throw Error('Schedule changed')
   return {cancelled:true}
 }
 async function dispatch(){
   requireOperator()
   const [ready]=await q(`SELECT id FROM schedules WHERE ${scope} AND due<=${db.now}`)
   if(!ready)return
   await transaction(async()=>{
     const [task]=await q(`SELECT * FROM schedules WHERE ${scope} AND id=$3 AND due<=${db.now}${db.lock}`,ready.id)
     if(!task||await pending())return
     await schedule(JSON.parse(task.revision))
     if(task.remaining===1)await cancel(task.id)
     else await q(`UPDATE schedules SET remaining=remaining-1,due=${db.now}+interval_seconds WHERE ${scope} AND id=$3`,task.id)
   })
 }
 const collectionLease=120
 async function pending(){
   const [task]=await q(`SELECT id,revision,attempts,expires-${db.now} AS remaining,CASE WHEN expires>${db.now} THEN 'running'
     WHEN attempts>=3 THEN 'failed' ELSE 'queued' END AS state FROM requests WHERE ${scope}`)
   if(!task)return null
   const config:Assignment=JSON.parse(task.revision)
   const kind=config.publication?'publication':config.replay?'replay':config.rehearsal?'rehearsal':'sample'
   return {id:task.id,state:task.state,attempts:Number(task.attempts),kind,
     ...(task.state==='running'?{elapsed:Math.max(0,collectionLease-Number(task.remaining))}:{})}
 }
 async function assignment(id:string,lease:string):Promise<Assignment>{
   requireOperator()
   const [row]=await q(`SELECT revision FROM requests WHERE ${scope} AND id=$3 AND lease=$4 AND expires>${db.now}`,id,lease)
   if(!row)throw Error('Invalid collection lease')
   return JSON.parse(row.revision)
 }
 async function pull(){
   requireOperator()
   await dispatch()
   const [task]=await q(`UPDATE requests SET lease=$3,expires=${db.now}+${collectionLease},attempts=attempts+1
     WHERE ${scope} AND coalesce(expires,0)<=${db.now} AND attempts<3 RETURNING id,lease,revision`,randomUUID())
   return task?{id:task.id,lease:task.lease,revision:JSON.parse(task.revision)}:null
 }
 async function configuration(revision?:number):Promise<Revision>{
   const {initial,settings}=await import('./settings.ts')
   if(revision===0)return structuredClone(initial)
   const [row]=await q(`SELECT revision,settings FROM campaign_settings WHERE ${scope}
     ${revision===undefined?'':'AND revision=$3'} ORDER BY revision DESC LIMIT 1`,...(revision===undefined?[]:[revision]))
   if(!row&&revision!==undefined)throw Error('Unknown revision')
   return row?{revision:row.revision,settings:settings.parse(JSON.parse(row.settings))}:structuredClone(initial)
 }
 async function preview(input:string){
   requireOperator()
   const {decode,merge}=await import('./settings.ts')
   const proposed=decode(input)
   return merge(await configuration(proposed.revision),await configuration(),proposed)
 }
 async function apply(input:string,expected:number){
   requireOperator()
   return transaction(async()=>{
     const plan=await preview(input)
     if(plan.expected!==expected)throw Error('Revision changed. Preview again')
     if(plan.conflicts.length)throw Error('Resolve conflicts against the latest export')
     if(!plan.changes.length)return {revision:expected}
     await q(`INSERT INTO campaign_settings(org,project,revision,settings,author,updated)
       VALUES($1,$2,$3,$4,$5,${db.now})`,expected+1,JSON.stringify(plan.resolved),reviewer)
     return {revision:expected+1}
   })
 }
 async function backup(){
   requireOperator()
   const {currentArchive}=await import('./archive.ts')
   return transaction(async()=>{
     // Local proofs have no archive format. Never report success while leaving them out.
     if(!db.lock&&(await db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='visitor_findings'")).length){
       const [proof]=await db.query(`SELECT (SELECT count(*) FROM proof_assignments) AS proofs,
         (SELECT count(*) FROM investigations) AS investigations,(SELECT count(*) FROM visitor_findings) AS findings`)
       if(proof.proofs||proof.investigations)throw Error(
         `Nothing was saved. Backup covers comparison runs only and would leave out this project's proof data `+
         `(proofs: ${proof.proofs}, investigations: ${proof.investigations}, findings: ${proof.findings}) and review decisions. `+
         'Use snapshot NEW_FILE to save the whole project database, then restore that file into an empty project.')
     }
     const runs=[]
     for(const row of await q(`SELECT run_id,report FROM runs WHERE ${scope} ORDER BY seq`)){
       const jobs=await q(`SELECT item,attempts,checkpoint,stale,outcome,result,completed,reviewer
         FROM jobs WHERE ${scope} AND run_id=$3 ORDER BY item`,row.run_id)
       for(const job of jobs)if(job.completed!==null)job.completed=Number(job.completed)
       runs.push({report:JSON.parse(row.report),jobs})
     }
     const revisions=await q(`SELECT revision,settings,author,updated FROM campaign_settings WHERE ${scope} ORDER BY revision`)
     const events=await q(`SELECT run_id,item,operation,value,author,created FROM issue_events WHERE ${scope} ORDER BY seq`)
     const receipts=await q(`SELECT run_id,item,receipt,recorded FROM local_reports WHERE ${scope} ORDER BY receipt`)
     return currentArchive.parse({format:'proofparlour/project-v2',runs,
       revisions:revisions.map(r=>({...r,settings:JSON.parse(r.settings),updated:Number(r.updated)})),
       events:events.map(e=>({...e,created:Number(e.created)})),
       receipts:receipts.map(r=>({...r,recorded:Number(r.recorded)}))})
   },true)
 }
 async function restore(input:unknown){
   requireOperator()
   const {archive}=await import('./archive.ts')
   const parsed=archive.safeParse(input)
   if(!parsed.success)throw Error('Invalid campaign archive')
   return transaction(async()=>{
     if((await history()).length||(await configuration()).revision||await plan()||await pending())
       throw Error('Restore requires an empty project')
     for(const {report,jobs} of parsed.data.runs){
       await q(`INSERT INTO runs(org,project,run_id,campaign,started,report) VALUES($1,$2,$3,$4,$5,$6)`,
         report.id,report.config.name,report.started,JSON.stringify(report))
       for(const j of jobs){
         await db.query(`INSERT INTO jobs(org,project,run_id,item,priority,attempts,checkpoint,stale,outcome,result,completed,reviewer)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,org,project,report.id,j.item,
           report.findings[j.item].rule==='broken-destination'?10:0,j.attempts,j.checkpoint,j.stale,j.outcome,j.result,j.completed,j.reviewer)
       }
     }
     if('revisions' in parsed.data){
       const reports=new Map(parsed.data.runs.map(r=>[r.report.id,r.report]))
       for(const r of parsed.data.revisions)await q(`INSERT INTO campaign_settings(org,project,revision,settings,author,updated)
         VALUES($1,$2,$3,$4,$5,$6)`,r.revision,JSON.stringify(r.settings),r.author,r.updated)
       const pendingRetests=new Set<string>()
       for(const e of parsed.data.events){
         const key=fingerprint(reports.get(e.run_id)!,e.item)
         if(e.operation==='retest'){
           if(pendingRetests.has(key))throw Error('Invalid duplicate retest')
           pendingRetests.add(key)
         }
         if(['reopened','verified','not-reproduced'].includes(e.operation)&&!pendingRetests.delete(key))throw Error('Invalid retest history')
         // Imported evidence cannot silently suspend the destination's review queue.
         const operation=exceptionDays.has(e.operation)?'archived-'+e.operation:e.operation
         await q(`INSERT INTO issue_events(org,project,run_id,item,fingerprint,author,operation,value,created)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,e.run_id,e.item,key,e.author,operation,e.value,e.created)
       }
       for(const r of parsed.data.receipts)await q(`INSERT INTO local_reports(org,project,fingerprint,receipt,run_id,item,recorded)
         VALUES($1,$2,$3,$4,$5,$6,$7)`,receiptKey(reports.get(r.run_id)!,r.item),r.receipt,r.run_id,r.item,r.recorded)
     }
     return {restored:parsed.data.runs.length}
   })
 }
 async function history(){
   return q(`SELECT r.run_id,r.started,r.campaign,
     (SELECT count(*) FROM jobs j WHERE j.org=r.org AND j.project=r.project AND j.run_id=r.run_id) AS total,
     (SELECT count(*) FROM jobs j WHERE j.org=r.org AND j.project=r.project AND j.run_id=r.run_id
        AND j.stale=0 AND j.outcome IS NULL AND coalesce(j.expires,0)<=${db.now}) AS waiting,
     (SELECT count(*) FROM jobs j WHERE j.org=r.org AND j.project=r.project AND j.run_id=r.run_id
        AND j.stale=1) AS replaced
     FROM runs r WHERE ${scope} ORDER BY started DESC,seq DESC LIMIT 50`)
 }
 async function read(id:string){
   const [row]=await q(`SELECT report FROM runs WHERE ${scope} AND run_id=$3`,id)
   if(!row)throw Error('Run unavailable')
   const jobs=await q(`SELECT item,stage,priority,attempts,checkpoint,outcome,result,completed,reviewer,${state} AS state
     FROM jobs WHERE ${scope} AND run_id=$3 ORDER BY item`,id)
   const report=JSON.parse(row.report) as Report
   const keys=jobs.map(j=>fingerprint(report,j.item))
   const events=keys.length?await q(`SELECT seq,run_id,fingerprint,operation,value,created,author,${db.now} AS observed
     FROM issue_events WHERE ${scope} AND fingerprint IN (${keys.map((_,i)=>'$'+(i+3)).join(',')}) ORDER BY seq`,...keys):[]
   const decisions={staff:0,agents:0,cli:0}
   for(const job of jobs){
     if(job.state==='Reviewed'){
       const source=job.reviewer==='mcp'||job.reviewer?.startsWith('agent:')?'agents':job.reviewer==='local'?'cli':'staff'
       job.decisionSource=source
       decisions[source]++
     }
     const matching=events.filter(e=>e.fingerprint===keys[job.item])
     const latest=matching.findLast(e=>exceptionDays.has(e.operation)||e.operation==='withdraw')
     if(latest&&exceptionDays.has(latest.operation)){
       const until=exceptionEnd(latest.operation,Number(latest.created))
       if(until>Number(latest.observed))job.exceptionUntil=until
     }
     const verification=matching.findLast(e=>['retest','verified','not-reproduced','reopened'].includes(e.operation))
     job.evidenceOpen=job.state==='Reviewed'&&job.outcome==='needs-evidence'&&
       (!verification||!['verified','not-reproduced'].includes(verification.operation)||
        (verification.run_id!==id&&Number(verification.created)<=Number(job.completed)))
     job.events=matching.map(e=>({
       id:String(e.seq),run:e.run_id,action:e.operation,value:e.value,at:Number(e.created),author:e.author
     }))
   }
   return {report,jobs,decisions,...visitCoverage(report,jobs)}
 }
 async function summary(id:string){
   requireOperator()
   if(typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id))throw Error('Invalid run')
   return transaction(async()=>{
     const {report,jobs,decisions,pages}=await read(id)
     const count=(state:string)=>jobs.filter(j=>j.state===state).length
     const completed=jobs.filter(j=>j.state==='Reviewed')
     const statuses=jobs.map(j=>j.events.findLast((e:{action:string})=>['retest','verified','reopened','not-reproduced'].includes(e.action))?.action)
     const drill=report.rehearsal
     const benchmark=report.config.environment==='synthetic'&&report.config.name==='publication-smoke'&&report.config.standards==='publication-v2'?score(report):null
     return {
       format:'proofparlour/summary-v1',run:id,collected:new Date(report.started).toISOString(),
       collection:{pages,documents:report.inventory.length,builds:report.config.builds.length,viewports:report.config.viewports.length,
         blocked:report.journeys.filter(s=>s.state==='blocked').length,excluded:report.journeys.filter(s=>s.state==='excluded').length},
       automated:{findings:report.findings.length,apiChecks:report.api.length,apiFailures:report.api.filter(r=>!r.valid).length,
         designs:report.designs?.length??0,designDifferences:report.designs?.filter(d=>d.changed*100>d.maxChangedPercent*d.total).length??0},
       review:{waiting:count('Waiting'),assigned:count('In review'),excepted:count('Excepted'),stale:count('Stale'),
         completed:completed.length,...decisions,
         confirmed:completed.filter(j=>j.outcome==='confirmed').length,dismissed:completed.filter(j=>j.outcome==='dismissed').length,
         needsEvidence:completed.filter(j=>j.outcome==='needs-evidence').length,evidenceOpen:completed.filter(j=>j.evidenceOpen).length},
       verification:{requested:statuses.filter(s=>s==='retest').length,verified:statuses.filter(s=>s==='verified').length,
         reopened:statuses.filter(s=>s==='reopened').length,notReproduced:statuses.filter(s=>s==='not-reproduced').length},
       rehearsal:drill?{steps:drill.steps.length,passed:drill.steps.filter(s=>s.passed).length}:null,
       benchmark:benchmark?{matched:benchmark.matched,expected:benchmark.expected,missed:benchmark.misses.length,
         falsePositives:benchmark.falsePositives.length,duplicates:benchmark.duplicates}:null
     }
   },true)
 }
 async function inspect(id:string){
   const result=await read(id)
   const {config}=result.report
   const benchmark=config.environment==='synthetic'&&config.name==='publication-smoke'&&config.standards==='publication-v2'
     ?score(result.report):null
   const revision=await configuration()
   return {...result,benchmark,proposals:journeys(result.report,revision),publicationPaths:publicationPaths(result.report,revision)}
 }
 async function replay(id:string,approval:string){
   requireOperator()
   return approveJourney((await read(id)).report,await configuration(),approval)
 }
 async function triage(id:string,item:number,action:string,value:string,expected:string){
   const choices:Record<string,string[]>={
     severity:['low','medium','high','critical'],confidence:['low','medium','high'],
     owner:[],reference:[],comment:[],retest:[],verified:[],reopened:[],'not-reproduced':[],'except-7d':[],'except-30d':[],withdraw:[],
     'propose-rule':[],'approve-rule':[],'reject-rule':[]
   }
   if(!Object.hasOwn(choices,action))throw Error('Unknown event')
   if(!['comment','propose-rule'].includes(action))requireOperator()
   value=note(value).trim()
   if(choices[action].length&&!choices[action].includes(value))throw Error('Invalid value')
   if(['owner','reference'].includes(action)&&value.length>160)throw Error('Value too long')
   return transaction(async()=>{
     const {report,jobs}=await read(id)
     const key=fingerprint(report,item)
     const job=jobs[item]
     if(!job||job.state==='Stale'||(job.events.at(-1)?.id??'0')!==expected)throw Error('Finding changed')
     const proposal=job.events.findLast((e:any)=>['propose-rule','approve-rule','reject-rule'].includes(e.action))
     if(action==='propose-rule'&&(job.outcome!=='dismissed'||proposal?.action==='propose-rule'))
       throw Error('A dismissed finding without a pending rule is required')
     if(['approve-rule','reject-rule'].includes(action)&&proposal?.action!=='propose-rule')throw Error('Pending proposal required')
     if(exceptionDays.has(action)&&(job.outcome!=='dismissed'||job.exceptionUntil))
       throw Error('A dismissed finding without an active exception is required')
     if(action==='withdraw'){
       if(!job.exceptionUntil)throw Error('No active exception')
       const pending=await q(`SELECT j.run_id,j.item,r.report FROM jobs j JOIN runs r
         ON j.org=r.org AND j.project=r.project AND j.run_id=r.run_id
         WHERE j.org=$1 AND j.project=$2 AND r.campaign=$3 AND j.outcome IS NULL
         AND j.stale=0 AND j.lease IS NULL AND j.expires>${db.now}`,report.config.name)
       for(const row of pending){
         if(fingerprint(JSON.parse(row.report),row.item)!==key)continue
         await q(`UPDATE jobs SET expires=NULL WHERE ${scope} AND run_id=$3 AND item=$4
           AND lease IS NULL AND stale=0 AND outcome IS NULL`,row.run_id,row.item)
       }
     }
     const status=job.events.findLast((e:any)=>['retest','verified','reopened','not-reproduced'].includes(e.action))
     if(action==='retest'&&(!['confirmed','needs-evidence'].includes(job.outcome)||status?.action==='retest'))
       throw Error('Review the finding before requesting a retest')
     if(['verified','reopened','not-reproduced'].includes(action)&&status?.action!=='retest')throw Error('Retest required')
     const [event]=await q(`INSERT INTO issue_events(org,project,run_id,item,fingerprint,author,operation,value,created)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,${db.now}) RETURNING seq`,id,item,key,reviewer,action,value)
     return {event:String(event.seq)}
   })
 }
 async function claim(id:string,item?:number){
   if(item!==undefined&&(!Number.isSafeInteger(item)||item<0||item>2147483647))throw Error('Expected a finding number')
   const [job]=await q(`UPDATE jobs SET lease=$4,expires=${db.now}+900,attempts=attempts+1,holder=$5
     WHERE ${scope} AND run_id=$3 AND item=(
       SELECT item FROM jobs WHERE ${scope} AND run_id=$3 AND (item=$6 OR $6=-1) AND stale=0 AND outcome IS NULL
       AND coalesce(expires,0)<=${db.now} ORDER BY priority DESC,item LIMIT 1${db.lock})
     RETURNING run_id,item,stage,attempts,lease,expires,checkpoint`,id,randomUUID(),reviewer,item??-1)
   if(!job)return null
   const [row]=await q(`SELECT report FROM runs WHERE ${scope} AND run_id=$3`,id)
   return {run_id:job.run_id,item:job.item,stage:job.stage,lease:job.lease,expires:job.expires,
     attempts:job.attempts,checkpoint:job.checkpoint,finding:JSON.parse(row.report).findings[job.item]}
 }
 async function change(lease:string,set:string,...args:string[]){
   const [row]=await q(`UPDATE jobs SET ${set} WHERE ${scope} AND lease=$3 AND holder=$4
     AND expires>${db.now} AND stale=0 AND outcome IS NULL RETURNING run_id,item,expires`,lease,reviewer,...args)
   if(!row)throw Error('Invalid or expired lease')
   return row
 }
 async function finding(lease:string,value:string){
   const text=note(value).trim()
   return transaction(async()=>{
     const {run_id,item}=await change(lease,'expires=expires')
     const [existing]=await q(`SELECT seq FROM issue_events WHERE ${scope} AND run_id=$3 AND item=$4
       AND author=$5 AND operation='observation' AND value=$6 ORDER BY seq LIMIT 1`,run_id,item,reviewer,text)
     if(existing)return {event:String(existing.seq),added:false}
     const [row]=await q(`SELECT report FROM runs WHERE ${scope} AND run_id=$3`,run_id)
     const key=fingerprint(JSON.parse(row.report),item)
     const [event]=await q(`INSERT INTO issue_events(org,project,run_id,item,fingerprint,author,operation,value,created)
       VALUES($1,$2,$3,$4,$5,$6,'observation',$7,${db.now}) RETURNING seq`,run_id,item,key,reviewer,text)
     return {event:String(event.seq),added:true}
   })
 }
 // Only an explicit operator action can pull a due notification.
 async function nextWake(key:Buffer){
   requireOperator()
   if(key.length<32)throw Error('Signing key required')
   const {signWake}=await import('./routing.ts')
   const [event]=await q(`UPDATE wakes SET attempts=attempts+1,due=${db.now}+(5 << attempts)
     WHERE ${scope} AND event=(SELECT event FROM wakes w WHERE ${scope}
       AND delivered=0 AND due<=${db.now} AND attempts<6 AND EXISTS (
         SELECT 1 FROM jobs j WHERE j.org=w.org AND j.project=w.project AND j.run_id=w.run_id
         AND j.stale=0 AND j.outcome IS NULL AND coalesce(j.expires,0)<=${db.now})
       ORDER BY due,event LIMIT 1${db.lock}) RETURNING event,${db.now} AS issued`)
   return event?signWake(event.event,Number(event.issued),key):null
 }
 async function acknowledge(event:string){
   requireOperator()
   const rows=await q(`UPDATE wakes SET delivered=1 WHERE ${scope} AND event=$3 AND attempts>0 AND delivered=0 RETURNING event`,event)
   return {added:rows.length}
 }
 async function record(id:string,item:number){
   return transaction(()=>recordInTransaction(id,item))
 }
 async function recordInTransaction(id:string,item:number){
   requireOperator()
   const {report,jobs}=await read(id)
   if(!Number.isSafeInteger(item)||jobs[item]?.outcome!=='confirmed')throw Error('Confirmed review required')
   const fingerprint=receiptKey(report,item)
   // Existing installations keep v1 rows. Reuse only if the original run matches the full scope.
   const [old]=await q(`SELECT l.receipt,l.item,r.report FROM local_reports l JOIN runs r
     ON r.org=l.org AND r.project=l.project AND r.run_id=l.run_id
     WHERE l.org=$1 AND l.project=$2 AND l.fingerprint=$3`,legacyReceiptKey(report,item))
   if(old&&receiptKey(JSON.parse(old.report),old.item)===fingerprint)return {receipt:old.receipt,added:0}
   const rows=await q(`INSERT INTO local_reports(org,project,fingerprint,receipt,run_id,item,recorded)
     VALUES($1,$2,$3,$4,$5,$6,${db.now}) ON CONFLICT(org,project,fingerprint) DO NOTHING RETURNING receipt`,
     fingerprint,randomUUID(),id,item)
   const [saved]=await q(`SELECT receipt FROM local_reports WHERE ${scope} AND fingerprint=$3`,fingerprint)
   return {receipt:saved.receipt,added:rows.length}
 }
 async function reconcile(before:string,after:string,approval?:string){
   requireOperator()
   if(before===after)throw Error('Expected independent runs')
   return transaction(async()=>{
     const left=await read(before),right=await read(after)
     const a=left.report.config,b=right.report.config
     if(a.name!==b.name||a.persona!==b.persona||a.environment!==b.environment)
       throw Error('Compare runs from the same campaign, persona and environment')
     const objective=new Set(['broken-destination','horizontal-overflow','unexpected-status','missing-alt','missing-title','missing-language'])
     function key(report:Report,item:number){
       return digest(JSON.stringify([receiptKey(report,item),fingerprint(report,item),report.config.environment,
         report.config.viewports,report.engine]))
     }
     function observed(report:Report,item:number){
       const finding=report.findings[item]
       return finding.locations.map(loc=>{
         const at=(row:typeof loc)=>row.route===loc.route&&row.viewport===loc.viewport&&isDeepStrictEqual(row.build,loc.build)
         const visits=report.inventory.filter(row=>at(row)&&row.persona===report.config.persona)
         if(visits.length!==1)return NaN
         const {status,collectedAt}=visits[0]
         if(finding.rule==='broken-destination'||finding.rule==='unexpected-status'){
           const prefix=finding.rule==='unexpected-status'?'HTTP ':''
           if(status===200||finding.evidence!==prefix+status)return NaN
         }else if(status!==200)return NaN
         if(finding.rule==='horizontal-overflow'&&report.journeys.some(row=>at(row)&&row.state==='blocked'&&row.reason?.includes('external styles')))return NaN
         return Date.parse(collectedAt)
       })
     }
     function supported(first:number,second:number){
       const earlier=new Set(observed(left.report,first))
       return !earlier.has(NaN)&&observed(right.report,second).every(time=>Number.isFinite(time)&&!earlier.has(time))
     }
     const prior=new Map<string,number[]>()
     const exact=new Map<string,number[]>()
     for(const {item} of left.jobs){
       const signature=fingerprint(left.report,item)
       if(!prior.has(signature))prior.set(signature,[])
       prior.get(signature)!.push(item)
       const identity=key(left.report,item)
       if(!exact.has(identity))exact.set(identity,[])
       exact.get(identity)!.push(item)
     }
     // Reserve exact matches before pairing changed builds with similar observations.
     const matched=new Set<number>()
     const repeats=right.jobs.map(({item})=>{
       const match=exact.get(key(right.report,item))?.shift()
       if(match!==undefined)matched.add(match)
       return match
     })
     const items=right.jobs.map(job=>{
       const {item}=job,f=right.report.findings[item],identity=key(right.report,item)
       const previous=repeats[item]??prior.get(fingerprint(right.report,item))?.find(i=>!matched.has(i))
       if(previous!==undefined)matched.add(previous)
       const comparison=previous===undefined?'New':key(left.report,previous)===identity?'Repeated':'Scope changed'
       const latest=(actions:string[])=>job.events.findLast((e:any)=>actions.includes(e.action))
       const hold=!objective.has(f.rule)||!f.locations.length?'Manual judgment required':
         job.outcome!=='confirmed'?'Awaiting confirmation':
         job.exceptionUntil?'Accepted exception':
         latest(['reference'])?'External reference exists':
         ['verified','retest','not-reproduced'].includes(latest(['verified','retest','reopened','not-reproduced'])?.action)?'Verification in progress or completed':
         latest(['confidence'])?.value!=='high'?'High confidence required':
         repeats[item]===undefined||left.jobs[repeats[item]].outcome!=='confirmed'?'No matching independent confirmation':
         !supported(repeats[item],item)?'Independent page observations required':null
       return {item,rule:f.rule,identity,hold,comparison,previous:previous??null}
     })
     const absent=left.jobs.filter(job=>!matched.has(job.item)).map(({item})=>({
       item,rule:left.report.findings[item].rule,retestReason:retestGap(left.report,right.report,item)
     }))
     const plan={before,after,destination:'local ledger',items,absent}
     const sha256=digest(JSON.stringify([org,project,plan]))
     if(approval===undefined)return {...plan,sha256}
     if(approval!==sha256)throw Error('Review the current plan before recording')
     const receipts=[]
     for(const {hold,item} of items)if(!hold)receipts.push({item,...await recordInTransaction(after,item)})
     return {receipts,held:items.length-receipts.length}
   },approval===undefined)
 }
 async function reportLinks(id:string,action:string,input?:unknown,approval?:string){
   requireOperator()
   if(!['index','preview','apply'].includes(action))throw Error('Expected index, preview or apply')
   const {z}=await import('zod')
   const schema=z.strictObject({
     format:z.literal('proofparlour/links-v1'),scope:z.hash('sha256'),
     records:z.array(z.strictObject({item:z.number().int().nonnegative(),key:z.hash('sha256'),
       reference:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/).nullable()})).max(1000)
   })
   return transaction(async()=>{
     const {report,jobs}=await read(id)
     const binding=digest(JSON.stringify(['links-v1',org,project]))
     const records=jobs.filter(j=>j.outcome==='confirmed').map(j=>({
       item:Number(j.item),key:digest(JSON.stringify([binding,receiptKey(report,j.item)])),reference:null
     }))
     if(action==='index')return schema.parse({format:'proofparlour/links-v1',scope:binding,records})
     const parsed=schema.safeParse(input)
     if(!parsed.success||parsed.data.scope!==binding)throw Error('Invalid report index or project')
     const byKey=new Map(records.map(row=>[row.key,row.item]))
     const seen=new Set<string>()
     const updates=[]
     for(const row of parsed.data.records){
       if(!row.reference)continue
       if(seen.has(row.key))throw Error('Duplicate report key')
       seen.add(row.key)
       const item=byKey.get(row.key)
       if(item===undefined)throw Error('No exact confirmed match for this report')
       const thread=fingerprint(report,item)
       if(seen.has('thread:'+thread))throw Error('Duplicate issue thread')
       seen.add('thread:'+thread)
       const job=jobs[item]
       const prior=job.events.findLast((e:any)=>e.action==='reference')
       const state=prior?(prior.value===row.reference?'linked':'conflict'):'new'
       updates.push({item,reference:row.reference,state,latest:job.events.at(-1)?.id??'0'})
     }
     const sha256=digest(JSON.stringify([binding,id,parsed.data,updates]))
     const conflicts=updates.filter(u=>u.state==='conflict').length
     const added=updates.filter(u=>u.state==='new').length
     if(action==='preview')return {updates,sha256,conflicts,added}
     if(!approval||approval!==sha256||conflicts||!added)throw Error('Preview the current links and resolve conflicts')
     for(const row of updates)if(row.state==='new'){
       await q(`INSERT INTO issue_events(org,project,run_id,item,fingerprint,author,operation,value,created)
         VALUES($1,$2,$3,$4,$5,$6,'reference',$7,${db.now})`,id,row.item,fingerprint(report,row.item),reviewer,row.reference)
     }
     return {added}
   },action!=='apply')
 }
 const clear='lease=NULL,holder=NULL,expires=NULL'
 function wakeScope(){requireOperator();return {org,project}}
 return {requireOperator,reportLinks,save,history,read,inspect,summary,replay,assignment,claim,finding,backup,restore,wakeScope,nextWake,acknowledge,record,reconcile,configuration,preview,apply,schedule,plan,book,cancel,pending,pull,triage,
   heartbeat:(lease:string)=>change(lease,`expires=${db.now}+900`),
   release:(lease:string)=>change(lease,clear),
   checkpoint:(lease:string,text:string)=>change(lease,'checkpoint=$5',note(text)),
   async finish(lease:string,outcome:string,text:string){
     if(!outcomes.includes(outcome))throw Error('Invalid outcome')
     return change(lease,`${clear},outcome=$5,result=$6,completed=${db.now},reviewer=$4`,outcome,note(text))
   }
 }
}
