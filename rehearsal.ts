import './workers/browser-runtime.mjs'
import {randomUUID} from 'node:crypto'
import {chromium} from 'playwright'
import {z} from 'zod'

// A closed fixture. There is no URL, request body or credential input.
const library='https://library.test/catalog'
const editor='https://drafts.test/review'
const api='https://drafts.test/api/bookmark'
const record=z.strictObject({page:z.literal(4)})
const workspace='https://drafts.test/workspace'
const personal='https://drafts.test/personal'
const login='https://drafts.test/login'
const personas=['visitor','reviewer','other-project','reader'] as const
type Persona=typeof personas[number]
const saved='https://drafts.test/saved'
const panel='https://drafts.test/panel'
// Only this bundled page can run the fixture script. No collected text enters its DOM.
const panelHTML=`<main><h1>Private bookmark</h1>
<button type="button">Check bookmark</button><output role="status"></output></main>
<script nonce="fixture">
const button=document.querySelector('button'),statusLine=document.querySelector('output')
let generation=0
function clearPanel(){generation++;statusLine.replaceChildren()}
window.addEventListener('pagehide',clearPanel)
button.onclick=async()=>{
 clearPanel()
 const current=generation
 try{
   const response=await fetch('/api/bookmark',{redirect:'error',cache:'no-store'})
   const value=await response.json()
   if(current!==generation)return
   statusLine.textContent=response.status===401?'Sign in':response.status===403?'Access denied':
     response.ok&&value.page===4?'Page 4':'Unavailable'
 }catch{if(current===generation)statusLine.textContent='Unavailable'}
}
</script>`
import {rehearsalPlan,rehearsalSchema,stepCount,type RehearsalVersion} from './contract.ts'
export {rehearsalPlan}

export async function rehearse(version:RehearsalVersion='bookmark-v4',handleSignals=true){
 const browser=await chromium.launch({channel:'chromium',timeout:15000,handleSIGTERM:handleSignals,handleSIGINT:handleSignals})
 const deadline=Date.now()+30000
 const remaining=()=>{const ms=deadline-Date.now();if(ms<=0)throw Error('Fixture timed out');return ms}
 const sessions=new Map<string,Persona>()
 const marks=new Map<string,{page:4}>()
 const results:Array<typeof rehearsalPlan.steps[number]&{status:number,elapsedMs:number,passed:boolean}>=[]
 let posts=0,blocked=0
 const timer=setTimeout(()=>void browser.close().catch(()=>{}),30000)
 try{
   async function open(persona:Persona){
     const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false,offline:true})
     const session=randomUUID()
     if(persona!=='visitor'){
       sessions.set(session,persona)
       await context.addCookies([{name:'fixture',value:session,url:editor,secure:true,httpOnly:true,sameSite:'Lax'}])
     }
     await context.route('**/*',async route=>{
       const req=route.request(),method=req.method(),url=req.url()
       const headers={'Content-Security-Policy':"default-src 'none'; connect-src 'self'; form-action 'none'; base-uri 'none'",'Cache-Control':'no-store'}
       const html=(status:number,body:string)=>route.fulfill({status,headers,contentType:'text/html',body})
       const json=(status:number,body:object={})=>route.fulfill({status,headers,json:body})
       if(url===library&&method==='GET'&&req.resourceType()==='document'){
         if(await req.headerValue('cookie')){blocked++;return route.abort()}
         return html(200,'<main><a href="'+editor+'">Review draft</a></main>')
       }
       const identity=sessions.get((await req.headerValue('cookie'))?.match(/^fixture=([a-f0-9-]+)$/)?.[1]??'')
       if(version!=='bookmark-v1'&&method==='GET'&&req.resourceType()==='document'){
         if(version==='bookmark-v4'&&url===panel){
           return route.fulfill({status:200,headers:{...headers,
             'Content-Security-Policy':headers['Content-Security-Policy']+"; script-src 'nonce-fixture'"},
             contentType:'text/html',body:panelHTML})
         }
         if((version==='bookmark-v3'||version==='bookmark-v4')&&url===saved){
           if(!identity)return html(401,'<main><h1>Sign in</h1></main>')
           if(identity!=='reviewer'&&identity!=='reader')return html(403,'<main>Access denied</main>')
           const entries=identity==='reviewer'?[...marks.values()]:[]
           const list=entries.map(entry=>'<li>Page '+entry.page+' <button>Remove</button></li>').join('')
           return html(200,'<main><h1>Saved items</h1><p>Account count '+entries.length+'</p>'+
             (list?'<ul>'+list+'</ul>':'<p>Nothing saved yet</p>')+'</main>')
         }
         if(url===workspace){
           if(identity==='reviewer')return html(200,'<main><h1>Reviewer workspace</h1></main>')
           if(identity==='other-project')return html(403,'<main>Access denied</main>')
           // Offline routing cannot follow server redirects. Exercise a browser navigation instead.
           return html(200,'<meta http-equiv="refresh" content="0;url='+(identity==='reader'?personal:login)+'">')
         }
         if(url===personal&&identity==='reader')return html(200,'<main><h1>Personal library</h1></main>')
         if(url===login&&!identity)return html(200,'<main><h1>Sign in</h1></main>')
       }
       if(url===editor&&method==='GET'&&req.resourceType()==='document'){
         if(!identity)return html(401,'<main>Sign in</main>')
         if(identity!=='reviewer')return html(403,'<main>Access denied</main>')
         return html(200,'<main><h1>Assigned draft</h1><form><button>Publish</button></form></main>')
       }
       if(url===api&&req.resourceType()==='fetch'&&(req.frame().url()===editor||
          version==='bookmark-v4'&&method==='GET'&&req.frame().url()===panel)){
         if(!identity)return json(401)
         if(identity!=='reviewer')return json(403)
         if(method==='GET')return marks.size?json(200,marks.get('draft')!):json(404)
         if(method==='POST'&&++posts<=rehearsalPlan.maxPosts){
           const parsed=record.safeParse(req.postDataJSON())
           if(!parsed.success)return json(422)
           if(marks.has('draft'))return json(200,marks.get('draft')!)
           marks.set('draft',parsed.data)
           return json(201,parsed.data)
         }
       }
       blocked++
       return route.abort()
     })
     const page=await context.newPage()
     page.setDefaultTimeout(remaining())
     return {page,session}
   }
   function observe(status:number,valid:boolean,elapsedMs:number){
     const step=rehearsalPlan.steps[results.length]
     results.push({...step,status,elapsedMs,passed:status===step.expected&&valid&&elapsedMs<=5000})
   }
   async function visit(persona:Persona,expected:string){
     const {page,session}=await open(persona)
     const start=Date.now()
     const res=await page.goto(library,{timeout:remaining()})
     if(res?.status()!==200)throw Error('Fixture unavailable')
     const [next]=await Promise.all([page.waitForResponse(editor,{timeout:remaining()}),
       page.getByRole('link',{name:'Review draft'}).click({timeout:remaining()})])
     await page.waitForURL(editor,{timeout:remaining()})
     const text=await page.locator('main').innerText()
     observe(next.status(),text.includes(expected)&&!text.includes(session),Date.now()-start)
     return {page,session}
   }
   await visit('visitor','Sign in')
   const {page,session}=await visit('reviewer','Assigned draft')
   if(await page.locator('form').count()!==1)throw Error('Expected held form')
   async function request(value?:number){
     remaining()
     const start=Date.now()
     const {status,contentType,data}=await page.evaluate(async({api,value})=>{
       const res=await fetch(api,{method:value===undefined?'GET':'POST',redirect:'error',
         headers:{'Content-Type':'application/json'},body:value===undefined?undefined:JSON.stringify({page:value})})
       return {status:res.status,contentType:res.headers.get('content-type'),data:await res.json()}
     },{api,value})
     const expected=rehearsalPlan.steps[results.length].expected
     const schema=expected>=400?z.strictObject({}):record
     observe(status,!!contentType?.startsWith('application/json')&&schema.safeParse(data).success,Date.now()-start)
   }
   await request()
   await request(-1)
   await request(4)
   await request(4)
   await request()
   await visit('other-project','Access denied')
   sessions.delete(session)
   await request()
   if(version!=='bookmark-v1'){
     const reader=await open('reader'),reviewer=await open('reviewer')
     async function landing(actor:typeof reader,target:string,heading:string){
       const start=Date.now()
       const chain:string[]=[]
       const track=(r:import('playwright').Response)=>{if(r.request().isNavigationRequest())chain.push(r.url())}
       actor.page.on('response',track)
       const [res]=await Promise.all([
         actor.page.waitForResponse(target,{timeout:remaining()}),
         actor.page.goto(workspace,{timeout:remaining(),waitUntil:'commit'})
       ])
       await actor.page.waitForURL(target,{timeout:remaining()})
       actor.page.off('response',track)
       const pathOK=JSON.stringify(chain)===JSON.stringify(target===workspace?[workspace]:[workspace,target])
       const main=actor.page.getByRole('main')
       observe(res?.status()??0,!!pathOK&&actor.page.url()===target&&await main.isVisible()&&
         await main.innerText()===heading&&await main.getByRole('heading',{name:heading,exact:true}).isVisible(),Date.now()-start)
     }
     await landing(reader,personal,'Personal library')
     await landing(reviewer,workspace,'Reviewer workspace')
     async function checkSaved(actor:typeof reader,expected:'empty'|'one'|'expired'){
       const start=Date.now()
       const response=await actor.page.goto(saved,{timeout:remaining()})
       const main=actor.page.getByRole('main')
       const expectedText=expected==='expired'?'Sign in':expected==='one'?'Saved items Account count 1 Page 4 Remove':'Saved items Account count 0 Nothing saved yet'
       const count=expected==='one'?1:0
       const valid=actor.page.url()===saved&&await main.isVisible()&&
         (await main.innerText()).replace(/\s+/g,' ').trim()===expectedText&&
         await main.getByRole('listitem').count()===count&&
         await main.getByRole('button',{name:'Remove',exact:true}).count()===count
       observe(response?.status()??0,valid,Date.now()-start)
     }
     sessions.delete(reviewer.session)
     await landing(reviewer,login,'Sign in')
     await landing(reader,personal,'Personal library')
     if(version==='bookmark-v3'||version==='bookmark-v4'){
       const next=await open('reviewer')
       await checkSaved(reader,'empty')
       await checkSaved(next,'one')
       sessions.delete(next.session)
       await checkSaved(next,'expired')
       await checkSaved(reader,'empty')
     }
     if(version==='bookmark-v4'){
       async function refresh(actor:typeof reader,expected:string,first=true){
         const start=Date.now()
         const p=actor.page
         if(first){
           await p.goto(panel,{timeout:remaining()})
           await p.keyboard.press('Tab')
         }
         const button=p.getByRole('button',{name:'Check bookmark'})
         const focused=await button.evaluate(el=>el===document.activeElement&&el.matches(':focus-visible'))
         if(!focused)throw Error('Expected visible keyboard focus')
         const [response]=await Promise.all([p.waitForResponse(api,{timeout:remaining()}),p.keyboard.press('Enter')])
         const status=p.getByRole('status')
         await status.getByText(expected,{exact:true}).waitFor({timeout:remaining()})
         const text=await p.getByRole('main').textContent()
         const valid=await status.innerText()===expected&&await button.evaluate(el=>el===document.activeElement)&&
           (expected==='Page 4'||!text?.includes('Page 4'))&&!text?.includes(actor.session)
         observe(response.status(),valid,Date.now()-start)
       }
       const viewer=await open('reviewer')
       await refresh(viewer,'Page 4')
       sessions.delete(viewer.session)
       await refresh(viewer,'Sign in',false)
       await refresh(reader,'Access denied')
     }
   }
   const passed=results.length===stepCount(version)&&results.every(r=>r.passed)&&posts===3&&marks.size===1&&blocked===0
   return rehearsalSchema.parse({version,builds:rehearsalPlan.builds,environment:rehearsalPlan.environment,
     steps:results,heldForms:1,posts,writes:marks.size,blocked,passed})
 }finally{clearTimeout(timer);sessions.clear();marks.clear();await browser.close()}
}
