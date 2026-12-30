import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto'
import {z} from 'zod'

const label=z.string().trim().min(1).max(128)
const grant=z.strictObject({
 provider:label,accountRef:label,project:label,scope:label,
 trigger:z.enum(['operator','schedule']),starts:z.number().int(),expires:z.number().int(),
 budgetUnits:z.number().int().positive()
})
type Grant=z.infer<typeof grant>
type Request=Omit<Grant,'starts'|'expires'|'budgetUnits'>&{maxUnits:number}
const selectors=['provider','accountRef','project','scope','trigger'] as const

// This development simulator has no provider transport or credential lookup.
export function simulateRoute(input:Grant,clock=Date.now){
 const route=Object.freeze(grant.parse(input))
 if(route.expires<=route.starts)throw Error('Invalid grant duration')
 const id=randomUUID()
 let activated=false,revoked=false,reserved=0,calls=0
 return {
   preview:()=>({id,route,reserved,calls,activated,revoked}),
   activate(selection:string){
     if(id!==selection||revoked)throw Error('Route selection required')
     activated=true
   },
   revoke(){revoked=true},
   attempt(request:Request,fixture:'success'|'failure'|'uncapped'){
     const queued=(reason:string)=>({state:'queued',reason})
     if(!activated||revoked)return queued('No active grant')
     const now=clock()
     if(!Number.isFinite(now)||now<route.starts||now>=route.expires)return queued('Outside grant duration')
     if(selectors.some(k=>route[k]!==request[k]))return queued('Outside grant scope')
     if(!['success','failure'].includes(fixture)||!Number.isSafeInteger(request.maxUnits)||request.maxUnits<1||
       request.maxUnits>route.budgetUnits-reserved)return queued('Hard limit unavailable')
     // Reserve the worst case even on failure. No fallback or automatic retry.
     reserved+=request.maxUnits
     calls++
     return fixture==='failure'?queued('Provider unavailable'):{state:'simulated'}
   }
 }
}

// A dry run cannot produce an execution token or persist an authorization.
export function previewGrant(input:unknown,now=Date.now()){
 const parsed=z.strictObject({
   grant:grant.extend({provider:z.enum(['openai','anthropic','bedrock','native-cli'])}),
   request:z.strictObject({project:label,scope:label,trigger:z.enum(['operator','schedule']),
     maxUnits:z.number().int().positive(),hardLimit:z.boolean()})
 }).parse(input)
 const {grant:selection,request}=parsed
 for(const value of [selection.accountRef,selection.scope,selection.project,request.scope,request.project]){
   if(!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(value)||/^(sk-|AKIA|ASIA|ghp_|github_pat_)/i.test(value))
     throw Error('Use short non-secret labels')
 }
 const simulation=simulateRoute(selection,()=>now)
 const {id}=simulation.preview()
 simulation.activate(id)
 const result=simulation.attempt({...selection,...request},request.hardLimit?'success':'uncapped')
 return {mode:'simulation only',route:selection,request,decision:result.state==='simulated'?'would allow':'queued',
   reason:'reason' in result?result.reason:null,maximumReservation:simulation.preview().reserved,
   active:false,externalCalls:0,fallback:false}
}

const wakeSchema=z.strictObject({event:z.uuid(),type:z.literal('work-available'),issued:z.number().int()})
export function signWake(event:string,issued:number,key:Buffer){
 if(key.length<32)throw Error('Signing key required')
 const body=JSON.stringify(wakeSchema.parse({event,type:'work-available',issued}))
 return {body,signature:createHmac('sha256',key).update(body).digest('hex')}
}

export function verifyWake(message:{body:string,signature:string},now:number,key:Buffer){
 const {body,signature}=message
 if(key.length<32||body.length>512||!/^[a-f0-9]{64}$/.test(signature))throw Error('Invalid wake')
 const expected=createHmac('sha256',key).update(body).digest()
 if(!timingSafeEqual(expected,Buffer.from(signature,'hex')))throw Error('Invalid wake')
 const wake=wakeSchema.parse(JSON.parse(body))
 if(!Number.isSafeInteger(now)||Math.abs(now-wake.issued)>300)throw Error('Expired wake')
 return wake
}
