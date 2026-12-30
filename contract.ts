import {z} from 'zod'

const legacySteps=[
 ['visitor','Authenticate before reading','GET',401],
 ['reviewer','Open an assigned draft from the library','GET',200],
 ['reviewer','Read the empty bookmark','GET',404],
 ['reviewer','Reject an invalid page','POST',422],
 ['reviewer','Save a bookmark in memory','POST',201],
 ['reviewer','Retry without duplicating the bookmark','POST',200],
 ['reviewer','Read back the saved page','GET',200],
 ['other-project','Deny access from another project','GET',403],
 ['reviewer','Deny access after expiry','GET',401]
] as const
const roleSteps=[...legacySteps,
 ['reader','Redirect a reader to the personal library','GET',200],
 ['reviewer','Open the reviewer workspace','GET',200],
 ['reviewer','Return to sign-in after the workspace session expires','GET',200],
 ['reader','Keep the other reader signed in','GET',200]
] as const
const savedSteps=[...roleSteps,
 ['reader','Check an empty saved list without removal controls','GET',200],
 ['reviewer','Verify the saved list matches the account count','GET',200],
 ['reviewer','Block the saved list after session expiry','GET',401],
 ['reader','Keep the reader list empty after account isolation checks','GET',200]
] as const
const steps=[...savedSteps,
 ['reviewer','Read the private bookmark with keyboard navigation','GET',200],
 ['reviewer','Clear the open panel when access expires','GET',401],
 ['reader','Keep another account out of the private panel','GET',403]
] as const
export const rehearsalVersions=['bookmark-v1','bookmark-v2','bookmark-v3','bookmark-v4'] as const
export type RehearsalVersion=typeof rehearsalVersions[number]
export const stepCount=(version:RehearsalVersion)=>version==='bookmark-v1'?legacySteps.length:version==='bookmark-v2'?roleSteps.length:version==='bookmark-v3'?savedSteps.length:steps.length
export const rehearsalPlan={version:'bookmark-v4',environment:'isolated fixture',builds:['library-1','drafts-1'],
  steps:steps.map(([persona,assertion,method,expected])=>({persona,assertion,method,expected,
    effect:method==='POST'?'fixture only':'read-only'})),maxWrites:1,maxPosts:3,externalRequests:0}

export const rehearsalSchema=z.strictObject({
 version:z.enum(rehearsalVersions),environment:z.literal('isolated fixture'),
 builds:z.tuple([z.literal('library-1'),z.literal('drafts-1')]),
 steps:z.array(z.strictObject({
   persona:z.enum(['visitor','reviewer','other-project','reader']),assertion:z.string().max(80),
   method:z.enum(['GET','POST']),effect:z.enum(['fixture only','read-only']),
   expected:z.number().int(),status:z.number().int().min(100).max(599),
   elapsedMs:z.number().int().nonnegative().max(30000),passed:z.boolean()
 })).max(steps.length),
 heldForms:z.literal(1),posts:z.literal(3),writes:z.literal(1),blocked:z.literal(0),passed:z.boolean()
}).refine(result=>result.steps.length===stepCount(result.version)&&
 result.passed===result.steps.every(row=>row.passed)&&result.steps.every((row,i)=>{
 const step=rehearsalPlan.steps[i]
 return step&&step.persona===row.persona&&step.assertion===row.assertion&&step.method===row.method&&
   step.effect===row.effect&&step.expected===row.expected&&(!row.passed||row.status===row.expected&&row.elapsedMs<=5000)
}))

// Responses are untrusted. Keep only check outcomes, never the body or header values.
const book=z.strictObject({id:z.number().int().positive(),title:z.string().trim().min(1).max(200)})
export const contract='field-notes-v1'
export const maxElapsedMs=2000
export const checksSchema=z.strictObject({
 contract:z.literal(contract),status:z.boolean(),mediaType:z.boolean(),json:z.boolean(),
 schema:z.boolean(),expectedRecord:z.boolean(),timing:z.boolean(),consistent:z.boolean().nullable()
})
export type Observation={status:number,mediaType:string,body:string,elapsedMs:number}
export function checkBook(response:Observation,baseline?:Observation){
 function decode(text:string){
   if(Buffer.byteLength(text)>16_384)return undefined
   try{return JSON.parse(text)}catch{return undefined}
 }
 const value=decode(response.body)
 const result=book.safeParse(value)
 const previous=baseline?book.safeParse(decode(baseline.body)):undefined
 const checks=checksSchema.parse({
   contract,status:response.status===200,mediaType:response.mediaType.split(';')[0].trim().toLowerCase()==='application/json',
   json:value!==undefined,schema:result.success,expectedRecord:result.success&&result.data.id===1&&result.data.title==='Field notes',
   timing:Number.isSafeInteger(response.elapsedMs)&&response.elapsedMs>=0&&response.elapsedMs<=maxElapsedMs,
   consistent:previous?.success&&baseline?result.success&&result.data.id===previous.data.id&&
     result.data.title===previous.data.title&&response.status===baseline.status:null
 })
 return {checks,valid:!Object.values(checks).includes(false)}
}
