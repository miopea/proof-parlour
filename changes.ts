import {readFileSync,lstatSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {z} from 'zod'
import type {workspace} from './queue.ts'

const revision=z.string().regex(/^[a-f0-9]{40}$/)
const count=z.number().int().nonnegative()
const comparison=z.object({
 status:z.string().optional(),merge_base_commit:z.object({sha:revision}).optional(),
 base_commit:z.object({sha:revision}),total_commits:count.positive(),
 commits:z.array(z.object({sha:revision})).min(1).max(250),
 files:z.array(z.object({
   filename:z.string().min(1).max(4096).refine(s=>!/[\x00-\x1f\x7f]/.test(s)),
   status:z.enum(['added','modified','removed','renamed','changed','copied','unchanged']),
   additions:count,deletions:count
 })).max(300)
})
type Reader=Pick<ReturnType<typeof workspace>,'requireOperator'|'read'>
async function reviewedBuilds(queue:Reader,id:string){
 queue.requireOperator()
 const {report,jobs}=await queue.read(id)
 if(report.config.environment!=='publication'||report.config.persona!=='visitor'||
    !report.inventory.length||report.inventory.some(row=>row.status!==200)||
    !jobs.length||jobs.some(j=>j.decisionSource==='agents'||j.state!=='Reviewed'||!['confirmed','dismissed'].includes(j.outcome)))
   throw Error('Finish independent visitor review before inspecting changes')
 const commits=report.config.builds.map(b=>revision.parse('publication' in b?b.publication:null))
 if(commits.length!==2||commits[0]===commits[1])throw Error('Expected two pinned publication commits')
 const {pages,viewports}=report.config
 if(!pages.length||pages.length%2||!viewports.length)throw Error('Expected paired visitor routes')
 const expected=new Set(pages.flatMap((route,i)=>viewports.map(view=>
   JSON.stringify([route,view.name,commits[i<pages.length/2?0:1]]))))
 if(expected.size!==pages.length*viewports.length||report.inventory.some(row=>
    row.persona!=='visitor'||!('publication' in row.build)||
    !expected.delete(JSON.stringify([row.route,row.viewport,row.build.publication])))||expected.size)
   throw Error('Expected complete visitor observations from both builds')
 return {commits,review:jobs.map(j=>[j.item,j.outcome,j.completed,j.reviewer,j.events])}
}

export async function reviewChanges(queue:Reader,id:string,file:string){
 const {commits}=await reviewedBuilds(queue,id)
 const info=lstatSync(file)
 if(!info.isFile()||info.size>8388608)throw Error('Expected a saved comparison up to 8 MiB')
 return summarize(id,commits,readFileSync(file))
}

function summarize(id:string,commits:string[],bytes:Buffer,live=false){
 let data
 try{data=comparison.parse(JSON.parse(bytes.toString('utf8')))}
 catch{throw Error('Expected an unpaginated comparison JSON file')}
 if((live||data.status!==undefined)&&data.status!=='ahead'||
    (live||data.merge_base_commit!==undefined)&&data.merge_base_commit?.sha!==data.base_commit.sha)
   throw Error('Expected a forward comparison from the reviewed base')
 if(data.total_commits!==data.commits.length||new Set(data.commits.map(c=>c.sha)).size!==data.total_commits||
    data.commits.some(c=>c.sha===data.base_commit.sha))throw Error('Expected a complete comparison with distinct commits')
 if(data.base_commit.sha!==commits[0]||data.commits.at(-1)?.sha!==commits[1])throw Error('Comparison does not match reviewed builds')
 return {id,sha256:createHash('sha256').update(bytes).digest('hex'),commits,
   count:data.total_commits,possiblyTruncated:data.files.length===300,files:data.files}
}

type Operator=Pick<ReturnType<typeof workspace>,'requireOperator'|'read'|'wakeScope'>
export async function previewChanges(queue:Operator,id:string,repository:string){
 const {commits,review}=await reviewedBuilds(queue,id)
 if(typeof repository!=='string'||!/^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i.test(repository)||
    ['.','..'].includes(repository.split('/')[1]))throw Error('Expected GitHub OWNER/REPO')
 const url='https://api.github.com/repos/'+repository+'/compare/'+commits.join('...')
 const plan={id,repository,commits,url,method:'GET',maxBytes:8388608,timeoutMs:15000}
 const approval=createHash('sha256').update(JSON.stringify([queue.wakeScope(),plan,review])).digest('hex')
 return {...plan,approval}
}

export async function fetchChanges(queue:Operator,id:string,repository:string,approval:string,
 request:typeof fetch=fetch,credential=()=>process.env.PROOF_GITHUB_TOKEN){
 const plan=await previewChanges(queue,id,repository)
 if(plan.approval!==approval)throw Error('Preview and approve this comparison first')
 const token=credential()
 if(!token)throw Error('Set PROOF_GITHUB_TOKEN for this approved repository')
 const chunks:Buffer[]=[]
 let size=0
 try{
   const response=await request(plan.url,{method:plan.method,redirect:'error',signal:AbortSignal.timeout(plan.timeoutMs),
     headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+token}})
   if(response.status!==200||!response.body||Number(response.headers.get('content-length'))>plan.maxBytes){
     await response.body?.cancel()
     throw Error()
   }
   for await(const part of response.body){
     size+=part.byteLength
     if(size>plan.maxBytes)throw Error()
     chunks.push(Buffer.from(part))
   }
 }catch{throw Error('GitHub comparison unavailable or exceeds 8 MiB')}
 if((await previewChanges(queue,id,repository)).approval!==approval)throw Error('Review changed during comparison')
 return {repository,...summarize(id,plan.commits,Buffer.concat(chunks),true)}
}
