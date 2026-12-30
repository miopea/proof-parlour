import './workers/browser-runtime.mjs'
import {chromium} from 'playwright'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {campaign as config,fixture} from './fixtures.ts'
import {initial,settings} from './settings.ts'
import {fixtureConfig,type Assignment} from './journey.ts'
import {checkBook,type Observation} from './contract.ts'

const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
type Build=typeof config.builds[number]
type View=typeof config.viewports[number]
type Location={route:string,viewport:string,build:Build}
type Snapshot={paragraphs:string[],links:string[],images:string[],formatting:string[]}

export function allowed(method:string,url:string,kind:string){
 return method==='GET' && ((kind==='document' && config.pages.includes(url)) ||
   (kind==='image' && config.images.includes(url)) ||
   (kind==='fetch' && config.api.includes(url)))
}

export async function run(retention:'stdout only'|'local database'|'project database'='stdout only',revision:Assignment=initial,handleSignals=true,progress?:(count:number,viewport:string)=>void,excerpt?:(route:string,side:number,text:string[])=>void){
 if(revision.rehearsal!==undefined&&(!['bookmark-v1','bookmark-v2','bookmark-v3','bookmark-v4'].includes(revision.rehearsal)||revision.replay||revision.publication))throw Error('Invalid rehearsal scope')
 const rehearsal=revision.rehearsal?await (await import('./rehearsal.ts')).rehearse(revision.rehearsal,handleSignals):undefined
 const config=fixtureConfig({...revision,settings:settings.parse(revision.settings)})
 const browser=await chromium.launch({channel:'chromium',handleSIGTERM:handleSignals,handleSIGINT:handleSignals})
 const started=new Date()
 const deadline=started.getTime()+config.timeoutMs
 const remaining=()=>{
   const ms=deadline-Date.now()
   if(ms<=0)throw Error('Campaign time limit reached')
   return ms
 }
 const timer=setTimeout(()=>void browser.close(),config.timeoutMs)
 const inventory:(Location & {status:number,language:string,persona:string,template:string,contentHash:string,collectedAt:string})[]=[]
 const journeys:(Location & {state:string,reason?:string,destination?:string})[]=[]
 const api:(ReturnType<typeof checkBook>&{build:Build,endpoint:string,status:number,elapsedMs:number})[]=[]
 const responses=new Map<string,Observation>()
 const findings=new Map<string,{rule:string,evidence:string,locations:Location[]}>()
 const baselines=new Map<string,Snapshot>()
 let submissions=0
 function flag(rule:string,evidence:string,where:Location){
   const key=JSON.stringify([rule,evidence,where.build,rule==='repeated-footer'?'footer':where.route])
   if(!findings.has(key))findings.set(key,{rule,evidence,locations:[]})
   findings.get(key)!.locations.push(where)
 }
 async function explore(build:Build,view:View){
   const {name:viewport,isMobile,width,height}=view
   const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch:isMobile,
     locale:'en-US',timezoneId:'UTC',serviceWorkers:'block'})
   try{
     // No network fallback. Only this runner's synthetic documents and contract responses exist.
     await context.route('**/*',async route=>{
       const request=route.request()
       if(request.method()!=='GET')submissions++
       if(Date.now()>=deadline||!allowed(request.method(),request.url(),request.resourceType())||
         (revision.replay&&(request.resourceType()!=='document'||!config.pages.includes(request.url()))))
         return route.abort()
       await route.fulfill({...fixture(request.url(),build),headers:{
         'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; connect-src 'self'; form-action 'none'"
       }})
     })
     const page=await context.newPage()
     const queue=new Set([config.start])
     let visited=0
     for(const route of queue){
       const where={route,viewport,build}
       if(visited++>=config.maxPagesPerJourney){
         journeys.push({...where,state:'excluded',reason:'page limit'})
         continue
       }
       const response=await page.goto(route,{timeout:remaining()})
       const status=response!.status()
       const data=await page.evaluate(()=>{
         const texts=(selector:string)=>Array.from(document.querySelectorAll<HTMLElement>(selector),e=>e.innerText)
         return {
           language:document.documentElement.lang,text:document.body.innerText,
           width:document.documentElement.scrollWidth,available:document.documentElement.clientWidth,
           footer:texts('footer')[0],forms:document.forms.length,
           paragraphs:texts('main p'),links:Array.from(document.links,a=>a.href),
           images:Array.from(document.images,i=>i.src),
           formatting:Array.from(document.querySelectorAll<HTMLElement>('main strong,main em'),el=>el.localName+' '+el.innerText)
         }
       })
       data.images=data.images.filter(src=>allowed('GET',src,'image'))
       const content={text:data.text,formatting:data.formatting,images:data.images,
         links:data.links.filter(link=>allowed('GET',link,'document'))}
       inventory.push({...where,status,language:data.language,persona:config.persona,
         template:'library',contentHash:hash(JSON.stringify(content)),collectedAt:new Date().toISOString()})
       if(viewport==='desktop'&&status===200)excerpt?.(route,config.builds.indexOf(build),data.paragraphs)
       progress?.(inventory.length,where.viewport)
       if(status!==200){
         flag('broken-destination',String(status),where)
         continue
       }
       if(data.width>data.available)flag('horizontal-overflow',data.width+'px exceeds '+data.available+'px',where)
       if(/\b(\w+)\s+\1\b/i.test(data.footer))flag('repeated-footer',data.footer,where)
       if(data.forms)journeys.push({...where,state:'blocked',reason:'form requires review'})
       const next=revision.replay?config.pages[visited]:undefined
       if(next&&!data.links.includes(next))flag('journey-link-missing','Missing link to '+next,where)
       for(const link of data.links){
         if(!allowed('GET',link,'document')){
           journeys.push({...where,state:'excluded',reason:'outside allowlist'})
           continue
         }
         if(revision.replay&&link!==next){
           journeys.push({...where,state:'excluded',reason:'outside approved journey'})
           continue
         }
         journeys.push({...where,state:'discovered',destination:link})
         queue.add(link)
       }
       const key=viewport+route
       const baseline=baselines.get(key)
       if(build===config.builds[0])baselines.set(key,data)
       else if(baseline){
         for(const field of ['paragraphs','links','images','formatting'] as const){
           const current=[...data[field]]
           for(const value of baseline[field]){
             const index=current.indexOf(value)
             if(index>=0)current.splice(index,1)
             else if(field!=='links'||config.pages.includes(value))flag('lost-'+field,value,where)
           }
         }
       }
       if(route===config.start&&view===config.viewports[0]){
         for(const endpoint of config.api){
           remaining()
           const result=await page.evaluate(async url=>{
             const start=performance.now()
             const response=await fetch(url,{redirect:'error'})
             const body=await response.text()
             return {status:response.status,mediaType:response.headers.get('content-type')||'',body,
               elapsedMs:Math.round(performance.now()-start)}
           },endpoint)
           const outcome=checkBook(result,responses.get(endpoint))
           if(build===config.builds[0])responses.set(endpoint,result)
           api.push({build,endpoint,status:result.status,elapsedMs:result.elapsedMs,...outcome})
           if(!outcome.valid){
             const failures=Object.entries(outcome.checks).filter(([,v])=>v===false).map(([k])=>k)
             flag('api-contract','Book contract failed · '+failures.join(', '),{...where,route:endpoint})
           }
         }
       }
     }
   }finally{await context.close()}
 }
 try{
   for(const build of config.builds)for(const view of config.viewports)await explore(build,view)
   remaining()
   return {id:randomUUID(),started,engine:browser.version(),node:process.version,config:{...config,retention},
     ...(rehearsal?{rehearsal}:{}),
     sourceHashes:['campaign.ts','fixtures.ts','settings.ts','journey.ts','contract.ts','package-lock.json',...(rehearsal?['rehearsal.ts']:[])].map(file=>({
       file,sha256:hash(readFileSync(new URL(file,import.meta.url),'utf8'))
     })),
     coverage:{documents:inventory.length,apiChecks:api.length,submissions,reviewed:0},
     inventory,journeys,api,findings:[...findings.values()]}
 }finally{clearTimeout(timer);await browser.close()}
}

if(import.meta.main)console.log(JSON.stringify(await run(),null,2))
