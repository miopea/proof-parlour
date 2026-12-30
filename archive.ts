import {z} from 'zod'
import {settings} from './settings.ts'
import {checksSchema,rehearsalSchema} from './contract.ts'

const count=z.number().int().nonnegative().max(2147483647)
const text=z.string().max(4000).refine(s=>!s.includes('\0'))
const build=z.union([z.strictObject({press:text,guide:text}),z.strictObject({publication:text})])
const location={route:text,viewport:text,build}
export const reportSchema=z.strictObject({
 rehearsal:rehearsalSchema.optional(),
 id:z.uuid(),started:z.iso.datetime(),engine:text,node:text,
 designs:z.array(z.strictObject({route:text,viewport:text,sha256:z.hash('sha256'),maxChangedPercent:z.number().min(0).max(100),
   changed:count,total:count}).refine(d=>d.total>0&&d.changed<=d.total)).max(12).optional(),
 config:z.strictObject({
   resolved:z.array(z.strictObject({route:text,overflowTolerancePx:count.max(32),requireDescription:z.boolean(),
     requireCanonical:z.boolean(),requireHeadingSequence:z.boolean()})).max(8).optional(),
   name:text,environment:z.enum(['synthetic','publication']),persona:text,builds:z.array(build),revision:count.optional(),
   viewports:z.array(z.strictObject({name:text,width:count,height:count,isMobile:z.boolean()})),
   standards:text,journey:text,start:text,pages:z.array(text),api:z.array(text),images:z.array(text).optional(),actions:z.array(text),
   maxSubmissions:z.literal(0),concurrency:z.literal(1),maxPagesPerJourney:count,timeoutMs:count,
   retention:z.enum(['local database','project database'])
 }),
 sourceHashes:z.array(z.strictObject({file:text,sha256:z.hash('sha256')})),
 coverage:z.strictObject({documents:count,apiChecks:count,submissions:z.literal(0),reviewed:z.literal(0)}),
 inventory:z.array(z.strictObject({...location,status:count,language:text,persona:text,template:text,
   contentHash:z.hash('sha256'),collectedAt:z.iso.datetime()})),
 journeys:z.array(z.strictObject({...location,state:z.enum(['discovered','blocked','excluded']),
   reason:text.optional(),destination:text.optional()})),
 api:z.array(z.strictObject({build,endpoint:text,status:count,valid:z.boolean(),elapsedMs:count,checks:checksSchema.optional()})
   .refine(row=>!row.checks||row.valid===!Object.values(row.checks).includes(false))),
 findings:z.array(z.strictObject({rule:text,evidence:text,locations:z.array(z.strictObject(location))}))
})
const job=z.strictObject({
 item:count,attempts:count,checkpoint:text.nullable(),stale:z.union([z.literal(0),z.literal(1)]),
 outcome:z.enum(['confirmed','dismissed','needs-evidence']).nullable(),result:text.nullable(),
 completed:z.number().int().positive().nullable(),reviewer:text.nullable()
}).refine(j=>j.outcome===null
 ? j.result===null&&j.completed===null&&j.reviewer===null
 : j.stale===0&&!!j.result?.trim()&&!!j.reviewer&&j.completed!==null)
const legacy=z.strictObject({
 format:z.enum(['proofwright/project-v1','proof-lab/project-v1']),
 runs:z.array(z.strictObject({report:reportSchema,jobs:z.array(job)}).refine(r=>
   r.jobs.length===r.report.findings.length&&r.jobs.every((j,i)=>j.item===i)&&
   r.report.inventory.length===r.report.coverage.documents&&r.report.api.length===r.report.coverage.apiChecks))
}).refine(a=>new Set(a.runs.map(r=>r.report.id)).size===a.runs.length)

const stamp=z.number().int().positive()
const author=text.refine(v=>!!v.trim())
const reference={run_id:z.uuid(),item:count}
export const currentArchive=z.strictObject({
 runs:legacy.shape.runs,
 format:z.enum(['proofparlour/project-v2','proofwright/project-v2']),
 revisions:z.array(z.strictObject({revision:count,settings,author,updated:stamp})),
 events:z.array(z.strictObject({...reference,author,created:stamp,
   operation:z.enum(['owner','reference','comment','observation','retest','verified','reopened','not-reproduced','confidence','severity',
     'except-7d','except-30d','withdraw','archived-except-7d','archived-except-30d',
     'propose-rule','approve-rule','reject-rule']),value:author
 }).refine(e=>{
   if(e.operation==='confidence')return ['low','medium','high'].includes(e.value)
   if(e.operation==='severity')return ['low','medium','high','critical'].includes(e.value)
   return !['owner','reference'].includes(e.operation)||e.value.length<=160
 })),
 receipts:z.array(z.strictObject({...reference,receipt:z.uuid(),recorded:stamp}))
}).refine(a=>{
 const jobs=new Map(a.runs.map(r=>[r.report.id,r.jobs]))
 return jobs.size===a.runs.length&&a.revisions.every((r,i)=>r.revision===i+1)&&
   a.events.every(e=>jobs.get(e.run_id)?.[e.item])&&
   a.receipts.every(r=>jobs.get(r.run_id)?.[r.item]?.outcome==='confirmed')&&
   new Set(a.receipts.map(r=>r.receipt)).size===a.receipts.length
})
export const archive=z.union([currentArchive,legacy])
