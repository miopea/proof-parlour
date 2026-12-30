import {createHash} from 'node:crypto'
import {get} from 'node:https'
import {resolve4} from 'node:dns/promises'
import {readFileSync,statSync} from 'node:fs'
import {parse} from 'yaml'
import {z} from 'zod'
import {publicAddress,publicationOrigin,publicationPath} from './publication.ts'
import type {Observation} from './contract.ts'

const name=z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/).refine(v=>!['constructor','prototype'].includes(v))
const field=z.strictObject({
 type:z.enum(['string','integer','boolean','number','null']),
 expected:z.union([z.string().max(256),z.number(),z.boolean(),z.null()]).optional(),
 stable:z.boolean().default(false)
})
type Field=z.infer<typeof field>
function matches(type:Field['type'],value:unknown){
 if(type==='null')return value===null
 if(type==='integer')return Number.isSafeInteger(value)
 if(type==='number')return Number.isFinite(value)
 return typeof value===type
}
type FieldNode={list:boolean,children:Map<string,FieldNode>,path?:string}
function fieldTree(paths:string[]){
 const root:FieldNode={list:false,children:new Map()}
 for(const path of paths){
   const parts=path.split('.')
   if(parts.length>6)throw Error('Too many field levels')
   let parent=root,lists=0
   for(const part of parts){
     const list=part.endsWith('[]')
     const key=name.parse(list?part.slice(0,-2):part)
     if(list&&++lists>1)throw Error('Nested lists are unsupported')
     if(parent.path)throw Error('Field overlaps a scalar')
     if(!parent.children.has(key))parent.children.set(key,{list,children:new Map()})
     parent=parent.children.get(key)!
     if(list!==parent.list)throw Error('Conflicting list declaration')
   }
   if(parent.children.size)throw Error('Field overlaps an object')
   parent.path=path
 }
 return root
}

// Walk the contract, never response-supplied paths. Diagnostics use declared names only.
function extractFields(root:FieldNode,data:unknown,fields:Record<string,Field>){
 const values=new Map<string,unknown[]>(),invalid=new Set<string>()
 function visit(node:FieldNode,value:unknown,path:string){
   if(node.path){
     if(!matches(fields[node.path].type,value))invalid.add(node.path)
     else{
       if(!values.has(node.path))values.set(node.path,[])
       values.get(node.path)!.push(value)
     }
     return
   }
   if(!value||typeof value!=='object'||Array.isArray(value)){invalid.add(path||'$');return}
   if(Object.keys(value).some(key=>!node.children.has(key)))invalid.add(path||'$')
   for(const [key,child] of node.children){
     const next=(path?path+'.':'')+key+(child.list?'[]':'')
     if(!Object.hasOwn(value,key)){invalid.add(next);continue}
     const v=(value as Record<string,unknown>)[key]
     if(!child.list)visit(child,v,next)
     else if(!Array.isArray(v)||!v.length||v.length>100)invalid.add(next)
     else for(const item of v)visit(child,item,next)
   }
 }
 visit(root,data,'')
 return {values,invalid}
}
const schema=z.strictObject({
 contract:name,method:z.literal('GET'),path:publicationPath,
 builds:z.array(publicationOrigin).min(1).max(2),
 status:z.number().int().min(200).max(599),maxElapsedMs:z.number().int().min(1).max(10000),
 fields:z.record(z.string().min(1).max(401),field)
}).refine(plan=>{
 const fields=Object.values(plan.fields)
 return fields.length>0&&fields.length<=64&&fields.every(f=>f.expected===undefined||matches(f.type,f.expected))&&
   new Set(plan.builds.map(b=>b.origin)).size===plan.builds.length&&new Set(plan.builds.map(b=>b.build)).size===plan.builds.length
})
export function previewApi(yaml:string){
 if(Buffer.byteLength(yaml)>16384)throw Error('Contract too large')
 try{
   const plan=schema.parse(parse(yaml,{schema:'core',maxAliasCount:0,uniqueKeys:true,logLevel:'error'}))
   fieldTree(Object.keys(plan.fields))
   return {plan,sha256:createHash('sha256').update(yaml).digest('hex'),requests:plan.builds.map(b=>b.origin+plan.path),redirects:0,submissions:0}
 }catch{throw Error('Invalid API contract')}
}
async function fetchJson(url:string):Promise<Observation>{
 const started=performance.now(),signal=AbortSignal.timeout(12000)
 const addresses=await resolve4(new URL(url).hostname)
 if(!addresses.length||!addresses.every(publicAddress))throw Error('Endpoint outside approved scope')
 signal.throwIfAborted()
 return new Promise((resolve,reject)=>{
   const request=get(url,{signal,agent:false,family:4,lookup:(_host,_options,callback)=>callback(null,addresses[0],4),
     headers:{Accept:'application/json','Accept-Encoding':'identity','User-Agent':'The Proof Parlour contract check'}},response=>{
     const status=response.statusCode??0,mediaType=response.headers['content-type']??''
     if(status>=300&&status<400||!['identity',''].includes(response.headers['content-encoding']??'')){
       response.destroy()
       return reject(Error('Redirect or encoded response blocked'))
     }
     const chunks:Buffer[]=[]
     let size=0
     response.on('data',chunk=>{
       size+=chunk.length
       if(size>65536)response.destroy(Error('Oversized response'))
       else chunks.push(chunk)
     })
     response.on('error',reject)
     response.on('end',()=>resolve({status,mediaType,body:Buffer.concat(chunks).toString('utf8'),elapsedMs:Math.ceil(performance.now()-started)}))
   })
   request.on('error',reject)
 })
}
export async function checkApi(yaml:string,approval:string,load=fetchJson){
 const {plan,sha256,requests}=previewApi(yaml)
 if(sha256!==approval)throw Error('Review the exact API contract before running')
 const results=[]
 const root=fieldTree(Object.keys(plan.fields))
 let baseline:Map<string,unknown[]>|undefined
 const entries=Object.entries(plan.fields)
 const stable=entries.filter(([,f])=>f.stable)
 for(const [i,url] of requests.entries()){
   const build=plan.builds[i].build
   try{
     const response=await load(url)
     let record:Record<string,unknown>|undefined
     if(Buffer.byteLength(response.body)<=65536){
       try{
         const json=JSON.parse(response.body)
         if(json&&typeof json==='object'&&!Array.isArray(json))record=json
       }catch{}
     }
     const {values,invalid}=extractFields(root,record,plan.fields)
     const shape=invalid.size===0
     const unexpected=shape?entries.filter(([k,f])=>f.expected!==undefined&&values.get(k)!.some(v=>v!==f.expected)).map(([k])=>k):[]
     const changed=shape&&baseline?stable.filter(([k])=>{
       const a=baseline!.get(k)!,b=values.get(k)!
       return a.length!==b.length||a.some((v,j)=>v!==b[j])
     }).map(([k])=>k):[]
     const fieldIssues={schema:[...invalid],expected:unexpected,consistent:changed}
     const checks={
       status:response.status===plan.status,mediaType:response.mediaType.split(';')[0].trim().toLowerCase()==='application/json',
       schema:shape,expected:shape&&!unexpected.length,
       timing:Number.isSafeInteger(response.elapsedMs)&&response.elapsedMs>=0&&response.elapsedMs<=plan.maxElapsedMs,
       consistent:!i||!stable.length?null:!baseline?null:shape&&!changed.length
     }
     const blocked=!!i&&stable.length>0&&!baseline
     const valid=!blocked&&!Object.values(checks).includes(false)
     if(!i&&valid)baseline=values
     results.push({build,status:response.status,elapsedMs:response.elapsedMs,checks,fieldIssues,valid,blocked})
   }catch{results.push({build,valid:false,blocked:true})}
 }
 return {contract:plan.contract,sha256,results,submissions:0}
}
const fixtureInput=z.strictObject({
 action:z.literal('fixture'),yaml:z.string().max(16384),
 samples:z.array(z.strictObject({status:z.number().int().min(100).max(599),
   elapsedMs:z.number().int().min(0).max(60000),body:z.string().max(8192)})).min(1).max(2)
})

export function studioContract(input:unknown){
 if(input&&typeof input==='object'&&'action' in input&&input.action==='rehearse-writes')return rehearseWrites(input)
 return exerciseApi(input)
}

// Studio never supplies a network transport. Every request consumes one in-memory example.
export async function exerciseApi(input:unknown){
 const {yaml,samples}=fixtureInput.parse(input)
 const {plan,sha256,requests}=previewApi(yaml)
 if(samples.length!==requests.length)throw Error('Expected one sample per build')
 let index=0
 const report=await checkApi(yaml,sha256,async url=>{
   if(url!==requests[index])throw Error('Unexpected build')
   return {...samples[index++],mediaType:'application/json'}
 })
 return {...report,requests,method:plan.method,externalRequests:0}
}

// Fixed in-process contract. No URLs, headers, accounts or external transport.
export async function rehearseWrites(input:unknown){
 z.strictObject({action:z.literal('rehearse-writes')}).parse(input)
 const {DatabaseSync}=await import('node:sqlite')
 const db=new DatabaseSync(':memory:')
 try{
   db.exec('CREATE TABLE bookmarks (owner TEXT, request TEXT, page INTEGER, PRIMARY KEY(owner,request))')
   const count=()=>Number(db.prepare('SELECT count(*) AS total FROM bookmarks').get()!.total)
   const body=z.strictObject({page:z.number().int().positive().max(1000)})
   function handle(method:'GET'|'POST'|'DELETE',owner:string,payload?:unknown){
     const key='sample-1'
     const row=db.prepare('SELECT page FROM bookmarks WHERE owner=? AND request=?').get(owner,key)
     if(method==='GET')return row?{status:200,page:row.page}:{status:404}
     if(method==='DELETE'){
       const result=db.prepare('DELETE FROM bookmarks WHERE owner=? AND request=?').run(owner,key)
       return {status:result.changes?204:404}
     }
     const parsed=body.safeParse(payload)
     if(!parsed.success)return {status:422}
     const {page}=parsed.data
     if(row)return row.page===page?{status:200,page}:{status:409}
     db.prepare('INSERT INTO bookmarks VALUES(?,?,?)').run(owner,key,page)
     return {status:201,page}
   }
   const results:{name:string,method:string,status:number,expected:number,rows:number,valid:boolean}[]=[]
   function check(name:string,method:'GET'|'POST'|'DELETE',owner:string,expected:number,total:number,payload?:unknown,page?:number){
     const response=handle(method,owner,payload)
     const rows=count()
     results.push({name,method,status:response.status,expected,rows,valid:response.status===expected&&
       rows===total&&response.page===page&&Object.keys(response).length===(page===undefined?1:2)})
   }
   check('Reject invalid page','POST','reader',422,0,{page:-1})
   check('Create bookmark','POST','reader',201,1,{page:4},4)
   check('Retry without duplication','POST','reader',200,1,{page:4},4)
   check('Reject a conflicting retry','POST','reader',409,1,{page:5})
   check('Hide from another reader','GET','other',404,1)
   check('Deny removal by another reader','DELETE','other',404,1)
   check('Keep the original page','GET','reader',200,1,undefined,4)
   check('Remove bookmark','DELETE','reader',204,0)
   check('Confirm removal','GET','reader',404,0)
   return {contract:'bookmark-v1',results,externalRequests:0,remaining:count()}
 }finally{db.close()}
}

export async function apiCommand(action:string,file:string,approval:string){
 if(action==='rehearsal'&&file===undefined&&approval===undefined)return rehearseWrites({action:'rehearse-writes'})
 const stat=statSync(file)
 if(!stat.isFile()||stat.size>16384)throw Error('Expected a small API contract')
 const yaml=readFileSync(file,'utf8')
 if(action==='preview')return previewApi(yaml)
 if(action!=='run')throw Error('Expected api preview or api run')
 return checkApi(yaml,approval)
}
