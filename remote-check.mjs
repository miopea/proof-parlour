// Fixed read-only integration check. Never log authentication, response data or run identifiers.
import {execFileSync} from 'node:child_process'

const origin=process.env.PROOF_ORIGIN
if(!origin||!/^https:\/\/[a-z0-9.-]+$/.test(origin)||new URL(origin).origin!==origin)throw Error('Set the approved HTTPS PROOF_ORIGIN')
const version='2025-06-18'
let step='Azure identity'
let status
try{
 const resource=process.env.PROOF_APP_AUDIENCE
 if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(resource||''))throw Error()
 const token=execFileSync('az',['account','get-access-token','--resource',resource,'--query','accessToken','-o','tsv'],
   {encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']}).trim()
 if(!token||/\s/.test(token))throw Error()
 const headers={Authorization:'Bearer '+token,Accept:'application/json, text/event-stream',
   'Content-Type':'application/json','MCP-Protocol-Version':version}
 async function request(path,body,expected=200){
   status=undefined
   const response=await fetch(origin+path,{headers,method:body===undefined?'GET':'POST',body:JSON.stringify(body),
     credentials:'omit',redirect:'manual',signal:AbortSignal.timeout(15000)})
   status=response.status
   if(status!==expected)throw Error()
   if(expected!==200){await response.body?.cancel();return}
   if(!response.headers.get('content-type')?.startsWith('application/json'))throw Error()
   return response.json()
 }
 let id=0
 async function rpc(method,params={}){
   step=method
   const reply=await request('/mcp',{jsonrpc:'2.0',id:++id,method,params})
   if(reply.id!==id||reply.jsonrpc!=='2.0'||!reply.result||reply.result.isError)throw Error()
   return reply.result
 }
 const hello=await rpc('initialize',{protocolVersion:version,capabilities:{},clientInfo:{name:'parlour-check',version:'1'}})
 if(hello.protocolVersion!==version||hello.serverInfo.name!=='proofparlour')throw Error()
 step='initialized notification'
 await request('/mcp',{jsonrpc:'2.0',method:'notifications/initialized'},202)
 const names=(await rpc('tools/list')).tools.map(tool=>tool.name)
 const allowed=['checkin','history','brief','retests','evidence','journeys','claim','claim_item','heartbeat','checkpoint','finding','release','finish']
 if(names.length!==allowed.length||!allowed.every(name=>names.includes('campaign_'+name)))throw Error()
 function validate(info){
   if(info?.mode!=='proofing'||info.automaticInference!==false||info.submissions!==0||!Array.isArray(info.runs))throw Error()
 }
 const check=await rpc('tools/call',{name:'campaign_checkin',arguments:{}})
 validate(JSON.parse(check.content[0].text))
 step='REST check-in'
 validate(await request('/api/review/checkin',{}))
 step='disallowed full report'
 await request('/api/review/read',{},404)
 step='staff access denial'
 await request('/reviews',undefined,403)
 console.log('Authenticated MCP and REST checks passed. Reviewer tools only, full reports and staff access denied. No claims or submissions.')
}catch{
 console.error('Remote review check failed during '+step+(status?' (HTTP '+status+')':''))
 process.exitCode=1
}
