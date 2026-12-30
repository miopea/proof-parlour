import type {workspace} from './queue.ts'
import {appendFileSync,lstatSync,mkdirSync,readFileSync,readdirSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {z} from 'zod'

const sha=(s:string)=>createHash('sha256').update(s).digest('hex')
const id=z.uuid()
const hash=z.hash('sha256')
const snapshot=z.strictObject({
 scope:hash,run:id,expires:z.number().int().positive(),created:z.number().int().positive(),
 pages:z.array(z.strictObject({route:hash,viewport:hash,build:hash,status:z.number().int(),content:hash})),
 findings:z.array(z.strictObject({rule:hash,evidence:hash,locations:z.number().int().nonnegative()})),
 checks:z.array(z.strictObject({endpoint:hash,status:z.number().int(),valid:z.boolean()}))
})
type Queue=ReturnType<typeof workspace>
function redact(report:Awaited<ReturnType<Queue['read']>>['report'],scope:string,run:string,created:number,expires:number){
 return snapshot.parse({scope,run,created,expires,
   pages:report.inventory.map(p=>({route:sha(p.route),viewport:sha(p.viewport),build:sha(JSON.stringify(p.build)),status:p.status,content:p.contentHash})),
   findings:report.findings.map(f=>({rule:sha(f.rule),evidence:sha(f.evidence),locations:f.locations.length})),
   checks:report.api.map(r=>({endpoint:sha(r.endpoint),status:r.status,valid:r.valid}))})
}
export type BlobStore=(path:string,method:'PUT'|'GET'|'DELETE',payload?:string)=>Promise<Response>

export function managedBlobs(account:string):BlobStore{
 if(!/^[a-z0-9]{3,24}$/.test(account))throw Error('Invalid storage account')
 return async(path,method,payload)=>{
   if(!/^proofparlour\/[a-f0-9]{64}\/[a-f0-9-]{36}\.json$/.test(path))throw Error('Invalid object key')
   const endpoint=new URL(process.env.IDENTITY_ENDPOINT!)
   const secret=process.env.IDENTITY_HEADER
   if(!secret)throw Error('Missing managed identity')
   endpoint.searchParams.set('resource','https://storage.azure.com/')
   endpoint.searchParams.set('api-version','2019-08-01')
   const options={credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)} as const
   const auth=await fetch(endpoint,{...options,headers:{'X-IDENTITY-HEADER':secret}})
   if(!auth.ok)throw Error('Storage identity unavailable')
   const {access_token}=await auth.json()
   if(typeof access_token!=='string'||!access_token)throw Error('Missing access token')
   const headers:Record<string,string>={Authorization:'Bearer '+access_token,'x-ms-version':'2023-11-03','x-ms-date':new Date().toUTCString()}
   if(method==='PUT')Object.assign(headers,{'x-ms-blob-type':'BlockBlob','Content-Type':'application/json','If-None-Match':'*'})
   if(method==='DELETE'){
     if(!payload)throw Error('Missing object version')
     headers['If-Match']=payload
   }
   return fetch('https://'+account+'.blob.core.windows.net/evidence/'+path,{...options,headers,method,body:method==='PUT'?payload:undefined})
 }
}

const request=z.discriminatedUnion('action',[
 z.strictObject({id,action:z.literal('preview')}),
 z.strictObject({id,action:z.enum(['save','verify','delete']),approval:hash})
])

export async function hostedSnapshot(queue:Queue,input:unknown,store:BlobStore,now=Date.now()){
 const {id:run,action,...rest}=request.parse(input)
 const scope=sha(JSON.stringify(queue.wakeScope()))
 const {report}=await queue.read(run)
 const created=new Date(report.started).getTime(),expires=created+7*86400000
 if(created>now||expires<=now)throw Error('Snapshot outside retention')
 const record=redact(report,scope,run,created,expires)
 const data=JSON.stringify(record),bytes=Buffer.byteLength(data)
 if(bytes>8388608)throw Error('Evidence file too large')
 const approval=sha(data)
 if(action==='preview')return {approval,bytes,expires,pages:record.pages.length,findings:record.findings.length,checks:record.checks.length}
 if(!('approval' in rest)||rest.approval!==approval)throw Error('Recheck snapshot')
 const path='proofparlour/'+scope+'/'+run+'.json'
 const audit=(state:string)=>console.info(JSON.stringify({event:'evidence',action,state,scope,run}))
 audit('attempt')
 try{
   let added=false
   if(action==='save'){
     const write=await store(path,'PUT',data)
     await write.body?.cancel()
     if(write.status!==201&&write.status!==412&&write.status!==409)throw Error()
     added=write.status===201
   }
   const read=await store(path,'GET')
   if(read.status!==200||Number(read.headers.get('content-length'))!==bytes||read.headers.has('content-encoding')){
     await read.body?.cancel()
     throw Error()
   }
   if(!Buffer.from(await read.arrayBuffer()).equals(Buffer.from(data)))throw Error()
   if(action==='delete'){
     const etag=read.headers.get('etag')
     if(!etag)throw Error()
     const removed=await store(path,'DELETE',etag)
     await removed.body?.cancel()
     if(removed.status!==202)throw Error()
   }
   audit('complete')
   return {state:action==='delete'?'deleted':added?'saved':'verified',approval,expires}
 }catch{audit('failed');throw Error('Evidence operation failed')}
}

export function evidenceFiles(queue:Queue,root='private/evidence',clock=Date.now){
 const scope=sha(JSON.stringify(queue.wakeScope()))
 const folder=join(root,scope)
 mkdirSync(folder,{recursive:true,mode:0o700})
 if(!lstatSync(folder).isDirectory())throw Error('Invalid evidence folder')
 const audit=(action:string,key:string)=>appendFileSync(join(folder,'activity.jsonl'),
   JSON.stringify({at:clock(),action,key})+'\n',{mode:0o600})
 const file=(key:string)=>join(folder,id.parse(key)+'.json')
 function raw(key:string,expected?:string){
   const path=file(key),info=lstatSync(path)
   if(!info.isFile()||info.size>8388608)throw Error('Invalid evidence file')
   const bytes=readFileSync(path)
   if(expected!==undefined&&createHash('sha256').update(bytes).digest('hex')!==expected)throw Error('Evidence changed')
   const record=snapshot.parse(JSON.parse(bytes.toString('utf8')))
   if(record.scope!==scope)throw Error('Outside project')
   return record
 }
 async function projectSnapshot(run:string,created:number,expires:number){
   const {report}=await queue.read(id.parse(run))
   return redact(report,scope,run,created,expires)
 }
 async function save(run:string,days:number){
   if(!Number.isInteger(days)||days<1||days>90)throw Error('Expected 1–90 days')
   const created=clock(),expires=created+days*86400000
   const record=await projectSnapshot(run,created,expires)
   const key=randomUUID(),data=JSON.stringify(record)
   if(Buffer.byteLength(data)>8388608)throw Error('Evidence file too large')
   audit('create',key)
   writeFileSync(file(key),data,{flag:'wx',mode:0o600})
   return {key,expires,sha256:sha(data)}
 }
 function remove(key:string,reason='delete'){
   const path=file(key)
   audit(reason,key)
   unlinkSync(path)
 }
 function get(key:string){
   const record=raw(key)
   if(record.expires<=clock()){remove(key,'expire');throw Error('Evidence expired')}
   audit('read',key)
   return record
 }
 async function verify(key:string,expected:string){
   id.parse(key)
   hash.parse(expected)
   audit('verify-attempt',key)
   try{
     const record=raw(key,expected)
     const current=await projectSnapshot(record.run,record.created,record.expires)
     const now=clock()
     if(record.created>now||record.expires<=now||record.expires-record.created>90*86400000||
       sha(JSON.stringify(current))!==expected)throw Error()
     audit('verify-complete',key)
     return {key,run:record.run,expires:record.expires,verified:true}
   }catch{
     audit('verify-failed',key)
     throw Error('Evidence verification failed. Check the receipt, saved campaign and expiry.')
   }
 }
 function retention(){
   const now=clock()
   const snapshots:{key:string,expires:number,expired:boolean}[]=[],invalid:string[]=[]
   for(const name of readdirSync(folder)){
     const key=name.slice(0,-5)
     if(!name.endsWith('.json')||!id.safeParse(key).success)continue
     try{
       const {expires}=raw(key)
       snapshots.push({key,expires,expired:expires<=now})
     }catch{invalid.push(key)}
   }
   snapshots.sort((a,b)=>a.expires-b.expires||a.key.localeCompare(b.key))
   return {snapshots,invalid,expired:snapshots.filter(s=>s.expired).length}
 }
 function purge(){
   const {snapshots,invalid}=retention()
   let expired=0
   const failed:string[]=[]
   for(const row of snapshots){
     if(!row.expired)continue
     try{
       if(raw(row.key).expires<=clock()){remove(row.key,'expire');expired++}
     }catch{failed.push(row.key)}
   }
   return {expired,invalid,failed}
 }
 function objectKey(key:string){return 'proofparlour/'+scope+'/'+id.parse(key)+'.json'}
 function plan(key:string,operation:string,destination:string,expected?:string){
   if(!['upload','delete','restore','verify'].includes(operation))throw Error('Invalid operation')
   const url=new URL(destination)
   if(url.protocol!=='https:'||url.port||url.username||url.password||url.search||url.hash||
      !url.hostname.includes('.')||!url.pathname.endsWith('/'+objectKey(key))||url.href!==destination)
     throw Error('Expected an exact project object URL without credentials')
   const azure=url.hostname.endsWith('.blob.core.windows.net')
   const data=operation==='upload'?JSON.stringify(get(key)):''
   const preview={operation,destination,provider:azure?'azure':'s3',sha256:(operation==='restore'||operation==='verify')?hash.parse(expected):sha(data)}
   return {...preview,approval:sha(JSON.stringify(preview))}
 }
 async function transfer(key:string,operation:string,destination:string,approval:string,signed:string,send=fetch,expected?:string){
   const preview=plan(key,operation,destination,expected)
   if(preview.approval!==approval||!signed.startsWith(destination+'?')||signed.includes('#')||!new URL(signed).search)
     throw Error('Expected approved destination and signed single-object URL')
   if(operation==='restore'||operation==='verify'){
     audit('remote-'+operation+'-attempt',key)
     try{
       const response=await send(signed,{method:'GET',redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)})
       if(response.status!==200||!response.body||Number(response.headers.get('content-length'))>8388608){
         await response.body?.cancel()
         throw Error()
       }
       const chunks:Uint8Array[]=[]
       let size=0
       const reader=response.body.getReader()
       try{
         for(;;){
           const {done,value}=await reader.read()
           if(done)break
           size+=value.length
           if(size>8388608)throw Error()
           chunks.push(value)
         }
       }finally{await reader.cancel()}
       const bytes=Buffer.concat(chunks)
       if(createHash('sha256').update(bytes).digest('hex')!==preview.sha256)throw Error()
       const record=snapshot.parse(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)))
       const now=clock()
       if(record.scope!==scope||record.created>now||record.expires<=now||
         record.expires-record.created>90*86400000||sha(JSON.stringify(record))!==preview.sha256)throw Error()
       const current=await projectSnapshot(record.run,record.created,record.expires)
       if(sha(JSON.stringify(current))!==preview.sha256||record.expires<=clock())throw Error()
       if(operation==='restore')writeFileSync(file(key),bytes,{flag:'wx',mode:0o600})
     }catch{
       audit('remote-'+operation+'-failed',key)
       throw Error('Evidence '+operation+' failed. Check scope, run, expiry, digest and local file conflicts.')
     }
     audit('remote-'+operation+'-complete',key)
     return {key,operation,provider:preview.provider}
   }
   const upload=operation==='upload'
   const data=upload?JSON.stringify(get(key)):''
   if(sha(data)!==preview.sha256)throw Error('Evidence changed')
   const headers:Record<string,string>={}
   if(upload){
     headers['Content-Type']='application/json'
     headers['If-None-Match']='*'
     if(preview.provider==='azure')headers['x-ms-blob-type']='BlockBlob'
   }
   audit('remote-'+operation+'-attempt',key)
   try{
     const response=await send(signed,{method:upload?'PUT':'DELETE',headers,body:upload?data:undefined,
       redirect:'error',credentials:'omit',signal:AbortSignal.timeout(10000)})
     await response.body?.cancel()
     if(!response.ok)throw Error()
   }catch{throw Error('Evidence transfer failed')}
   audit('remote-'+operation+'-complete',key)
   return {key,operation,provider:preview.provider}
 }
 return {save,get,verify,remove,retention,purge,objectKey,plan,transfer}
}
