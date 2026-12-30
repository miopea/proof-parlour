import {createServer} from 'node:http'
import {createHash} from 'node:crypto'
import type {openStore} from './core.ts'

const html=`<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Passage feedback · The Proof Parlour</title>
<style>
body{background:#fbf8f4;color:#281638;font:16px/1.5 system-ui;max-width:34rem;margin:6vh auto;padding:1.25rem}
h1,b{font:bold 2rem Georgia}b{font-size:1.2rem;color:#792969}
p{overflow-wrap:anywhere}textarea,button{display:block;font:inherit;background:transparent;color:inherit;border:1px solid #a786a9;border-radius:12px;box-sizing:border-box;padding:.7rem;width:100%;margin:.4rem 0 1rem}
button{color:white;background:#792969;cursor:pointer}button:disabled{opacity:.55}
:focus-visible{outline:3px solid #a759c3;outline-offset:3px}
@media(prefers-color-scheme:dark){body{background:#271931;color:#fff6ed}b{color:#ecd5ff}}
</style><main><b>The Proof Parlour</b><h1>Flag a passage</h1>
<p id="status" role="status">Checking access…</p><form hidden autocomplete="off" spellcheck="false">
<p id="page"></p>
<label>Public passage<textarea id="quote" maxlength="3000" rows="5" required></textarea></label>
<label>What did you notice? (optional)<textarea id="note" maxlength="1500" rows="3"></textarea></label>
<label><input type="checkbox" id="confirm" required> Share this page, passage and observation with the project review team. I’ve removed private details.</label>
<button>Send for review</button></form></main>
<script>
const el=id=>document.getElementById(id)
const form=document.querySelector('form')
let token=location.hash.slice(1)
window.addEventListener('pagehide',()=>{
 token=''
 form.reset()
 form.hidden=true
 form.onsubmit=null
 el('page').textContent=''
 statusLine.textContent='Reopen the invitation to continue.'
})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
history.replaceState(null,'','/')
const statusLine=el('status')
async function post(path,data){
 const response=await fetch(path,{method:'POST',credentials:'omit',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({token,...data})})
 if(!response.ok)throw Error()
 return response.json()
}
async function start(){
 const access=await post('/access',{})
 const id=access.id||crypto.randomUUID()
 el('page').textContent=access.page
 statusLine.textContent=access.id?'Your invitation covers one passage on this page.':'Anonymous feedback is open for this page.'
 form.hidden=false
 for(const field of [el('quote'),el('note')])field.oninput=()=>{el('confirm').checked=false}
 form.onsubmit=async event=>{
   event.preventDefault()
   if(!el('confirm').checked||!el('quote').value.trim())return
   const entry={id,page:access.page,quote:el('quote').value.trim(),note:el('note').value}
   for(const control of form.elements)control.disabled=true
   try{
     const result=await post('/submit',{entry,confirmed:true})
     token=''
     form.onsubmit=null
     form.reset()
     form.hidden=true
     statusLine.textContent='Thank you. Receipt · '+result.receipt
   }catch{
     statusLine.textContent='Unable to submit. Check your invitation or try again later.'
     for(const control of form.elements)control.disabled=false
   }
 }
}
start().catch(()=>{statusLine.textContent='Feedback unavailable. Ask the project team for a current invitation.'})
</script></html>`
const hash=createHash('sha256').update(html.split('<script>')[1].split('</script>')[0]).digest('base64')
export const localOrigin='http://127.0.0.1:4378'
export function feedbackServer(store:ReturnType<typeof openStore>,origin=localOrigin,anonymousPage?:string){
 if(origin!==localOrigin&&!/^https:\/\/[a-z0-9.-]+$/.test(origin))throw Error('Expected dedicated HTTPS origin')
 if(anonymousPage!==undefined)store.access('',anonymousPage)
 return createServer(async(req,res)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('Referrer-Policy','no-referrer')
   res.setHeader('Content-Security-Policy',`default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`)
   res.setHeader('X-Content-Type-Options','nosniff')
   try{
     if(req.headers.host!==new URL(origin).host)throw Error()
     if(req.url==='/'&&req.method==='GET'){
       res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'})
       return res.end(html)
     }
     if(req.method!=='POST'||req.headers.origin!==origin||req.headers['sec-fetch-site']!=='same-origin'||
       req.headers['content-type']!=='application/json'||!(Number(req.headers['content-length'])<=25000)||
       req.headers['transfer-encoding'])throw Error()
     let raw=''
     req.setEncoding('utf8')
     for await(const chunk of req)raw+=chunk
     const {token,entry,confirmed}=JSON.parse(raw)
     const result=req.url==='/access'?store.access(token,anonymousPage):
       req.url==='/submit'&&confirmed===true?store.feedback(token,entry,anonymousPage):null
     if(!result)throw Error()
     res.writeHead(200,{'Content-Type':'application/json'})
     res.end(JSON.stringify(result))
   }catch{res.writeHead(403);res.end('{}')}
 })
}
