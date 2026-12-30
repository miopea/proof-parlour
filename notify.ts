import {createHash} from 'node:crypto'
import {request} from 'node:https'
import {resolve4} from 'node:dns/promises'
import {publicAddress,publicationOrigin} from './publication.ts'
import type {workspace} from './queue.ts'
import type {signWake} from './routing.ts'

type Queue=Pick<ReturnType<typeof workspace>,'wakeScope'|'nextWake'|'acknowledge'>
type Message=ReturnType<typeof signWake>
export function previewWake(queue:Queue,destination:string){
 const scope=queue.wakeScope()
 const url=new URL(destination)
 publicationOrigin.parse({origin:url.origin,build:'wake'})
 if(destination!==url.origin+url.pathname||!/^\/[a-z0-9_./-]{0,240}$/i.test(url.pathname))
   throw Error('Expected a public HTTPS receiver without credentials or query')
 const plan={scope,destination,method:'POST',type:'work-available',limit:1,redirects:0}
 return {...plan,sha256:createHash('sha256').update(JSON.stringify(plan)).digest('hex')}
}
async function post(destination:string,address:string,message:Message,id:string){
 return new Promise<number>((resolve,reject)=>{
   const req=request(destination,{method:'POST',family:4,agent:false,signal:AbortSignal.timeout(4000),
     lookup:(_host,_options,callback)=>callback(null,address,4),
     headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(message.body),
       'Idempotency-Key':id,'X-Proof-Signature':'sha256='+message.signature}},res=>{
       const status=res.statusCode??0
       res.destroy()
       resolve(status)
     })
   req.on('error',reject)
   req.end(message.body)
 })
}
export async function deliverWake(queue:Queue,destination:string,approved:string,key:string,
 transport=post,lookup:(hostname:string)=>Promise<string[]>=resolve4){
 const plan=previewWake(queue,destination)
 if(plan.sha256!==approved)throw Error('Review the destination and approve the matching scope first')
 if(!/^[a-f0-9]{64}$/.test(key))throw Error('Provide a dedicated 32-byte hex wake signing key')
 const addresses=await lookup(new URL(destination).hostname)
 if(!addresses.length||!addresses.every(publicAddress))throw Error('Expected a public destination')
 const message=await queue.nextWake(Buffer.from(key,'hex'))
 if(!message)return {state:'no due work'}
 const {event}=JSON.parse(message.body)
 try{
   const status=await transport(destination,addresses[0],message,event)
   if(status>=200&&status<300){
     await queue.acknowledge(event)
     return {state:'delivered',event}
   }
 }catch{/* Keep the event due for the bounded retry schedule. */}
 return {state:'unacknowledged',event}
}
