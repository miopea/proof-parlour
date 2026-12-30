import {launchOptions} from './workers/browser-runtime.mjs'
import {design,verifiedDesign,designFile,compareDesign} from './design.ts'
import {resolve4} from 'node:dns/promises'
import {get} from 'node:https'
import {setTimeout as pause} from 'node:timers/promises'
import {readFileSync,statSync} from 'node:fs'
import {dirname,isAbsolute,join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import ipaddr from 'ipaddr.js'
import {parse} from 'yaml'
import {parse as parseHTML,serialize} from 'parse5'
import {z} from 'zod'
import {reportSchema} from './archive.ts'
import type {Revision} from './settings.ts'

const label=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
const path=z.string().max(512).refine(value=>{
 if(!/^\/(?!\/)[a-zA-Z0-9_~./-]*(?:\?[^#]+)?$/.test(value))return false
 const url=new URL(value,'https://example.invalid')
 const seen=new Set<string>()
 for(const [key,v] of url.searchParams){
   if(seen.has(key)||!(key==='page'&&/^[1-9]\d{0,4}$/.test(v)||key==='lang'&&/^[a-z]{2}(-[A-Z]{2})?$/.test(v)))return false
   seen.add(key)
 }
 url.searchParams.sort()
 return url.pathname+url.search===value
})
const target=z.strictObject({build:label,origin:z.string().max(255).refine(value=>{
 try{
   const u=new URL(value)
   return u.protocol==='https:'&&u.origin===value&&!u.port&&u.hostname.includes('.')&&
     !ipaddr.isValid(u.hostname)&&!u.hostname.startsWith('[')&&!u.hostname.endsWith('.')&&!/\.(local|internal|localhost|home|arpa|onion)$/.test(u.hostname)
 }catch{return false}
})})
export {path as publicationPath,target as publicationOrigin}
const overrides=z.strictObject({
 overflowTolerancePx:z.number().int().min(0).max(32).optional(),
 requireDescription:z.boolean().optional(),requireCanonical:z.boolean().optional(),
 requireHeadingSequence:z.boolean().optional()
})
const standards=z.strictObject({
 organization:overrides.optional(),project:overrides.optional(),
 application:z.strictObject({old:overrides.optional(),new:overrides.optional()}).optional(),
 routeGroups:z.record(label,overrides).optional(),campaign:overrides.optional()
})
const visitorPath=z.strictObject({
 version:z.literal(1),steps:z.array(z.number().int().min(1).max(4)).min(2).max(4)
}).refine(p=>new Set(p.steps).size===p.steps.length)
const schema=z.strictObject({
 name:label,engine:z.enum(['chromium','firefox','webkit']).default('chromium'),old:target,new:target,
 visitorPaths:z.array(visitorPath).max(8).default([]),
 designs:z.array(design).max(12).default([]),
 standards:standards.optional(),
 routes:z.array(z.strictObject({old:path,new:path,template:label})).min(1).max(4)
}).refine(c=>c.old.origin!==c.new.origin&&c.old.build!==c.new.build&&
 c.visitorPaths.every(p=>p.steps.every(index=>index<=c.routes.length))&&
 new Set(c.visitorPaths.map(p=>p.steps.join(','))).size===c.visitorPaths.length&&
 Object.keys(c.standards?.routeGroups??{}).every(group=>c.routes.some(p=>p.template===group))&&
 c.designs.every(d=>c.routes.some(pair=>pair.new===d.route))&&
 new Set(c.designs.map(d=>d.viewport+'|'+d.route)).size===c.designs.length&&
 ['old','new'].every(k=>new Set(c.routes.map(r=>r[k as 'old'|'new'])).size===c.routes.length))
type Plan=z.infer<typeof schema>
const hash=(s:string)=>createHash('sha256').update(s).digest('hex')
export function previewPublication(yaml:string){
 if(Buffer.byteLength(yaml)>16384)throw Error('Publication manifest too large')
 let plan:Plan
 try{plan=schema.parse(parse(yaml,{schema:'core',maxAliasCount:0,uniqueKeys:true,logLevel:'error'}))}
 catch{throw Error('Invalid publication manifest. Check the public origins, build labels and paired routes.')}
 const policy=plan.standards
 const resolved=plan.routes.flatMap(pair=>(['old','new'] as const).map(side=>{
   const groups=policy?.routeGroups
   const group=groups&&Object.hasOwn(groups,pair.template)?groups[pair.template]:{}
   return {route:plan[side].origin+pair[side],overflowTolerancePx:0,requireDescription:false,
     requireCanonical:false,requireHeadingSequence:true,...policy?.organization,...policy?.project,
     ...policy?.application?.[side],...group,...policy?.campaign}
 }))
 return {plan,resolved,sha256:hash(yaml),requests:plan.routes.length*2,method:'GET',redirects:0,submissions:0}
}
export function readPublication(file:string){
 const stat=statSync(file)
 if(!stat.isFile()||stat.size>16384)throw Error('Expected a small publication manifest')
 return readFileSync(file,'utf8')
}
export function publicAddress(address:string){
 return ipaddr.IPv4.isValid(address)&&ipaddr.IPv4.parse(address).range()==='unicast'&&address!=='168.63.129.16'
}
type Snapshot={status:number,html:string}
function staticHTML(input:string){
 const tree=parseHTML(input)
 let externalStyles=false,scripts=false
 function clean(node:any,depth:number){
   if(depth>128)throw Error('Document nesting limit')
   if(!node.childNodes)return
   for(const child of node.childNodes){
     if(child.nodeName==='link'&&child.attrs.some((a:any)=>a.name==='rel'&&a.value.toLowerCase().split(/\s+/).includes('stylesheet')))externalStyles=true
     if(child.nodeName==='style'&&child.childNodes.some((t:any)=>/@import\b/i.test(t.value)))externalStyles=true
     if(child.nodeName==='script')scripts=true
   }
   node.childNodes=node.childNodes.filter((n:any)=>
     !['script','iframe','object','embed','template','base','noscript','input','textarea','select'].includes(n.nodeName)&&
     (n.nodeName!=='link'||n.attrs?.some((a:any)=>a.name==='rel'&&a.value.toLowerCase()==='canonical'))&&
     !n.attrs?.some((a:any)=>['http-equiv','data-private','data-proof-private','contenteditable'].includes(a.name)))
   for(const child of node.childNodes)clean(child,depth+1)
 }
 clean(tree,0)
 return {html:serialize(tree),externalStyles,scripts}
}
async function fetchDocument(url:string,signal:AbortSignal):Promise<Snapshot>{
 const {hostname}=new URL(url)
 const addresses=await resolve4(hostname)
 signal.throwIfAborted()
 if(!addresses.length||!addresses.every(publicAddress))throw Error('Destination outside publication scope')
 // Pin the validated address while retaining TLS hostname verification and the original Host.
 return new Promise((resolve,reject)=>{
   const req=get(url,{signal,agent:false,family:4,lookup:(_host,_options,callback)=>callback(null,addresses[0],4),
     headers:{Accept:'text/html','Accept-Encoding':'identity','User-Agent':'The Proof Parlour publication comparison'}},res=>{
     const status=res.statusCode||0
     if(status!==200){res.destroy();return resolve({status,html:''})}
     if(!/^text\/html(?:;|$)/i.test(res.headers['content-type']||'')||
        !['identity',''].includes(res.headers['content-encoding']||'')){
       res.destroy();return reject(Error('Only uncompressed HTML is supported'))
     }
     let size=0
     const chunks:Buffer[]=[]
     res.on('data',chunk=>{
       size+=chunk.length
       if(size>2*1024*1024)res.destroy(Error('Publication response too large'))
       else chunks.push(chunk)
     })
     res.on('error',reject)
     res.on('end',()=>resolve({status,html:Buffer.concat(chunks).toString('utf8')}))
   })
   req.on('error',reject)
 })
}

type Report=z.infer<typeof reportSchema>
type Location=Report['findings'][number]['locations'][number]
type Side='old'|'new'
function urls(plan:Plan,side:Side){return plan.routes.map(r=>plan[side].origin+r[side])}
// Reserve exact matches first. One replacement must never explain two baseline items.
export function compareOccurrences(field:string,before:string[],after:string[]){
 const remaining=new Map<string,number>()
 for(const value of after)remaining.set(value,(remaining.get(value)??0)+1)
 const consume=(pool:Map<string,number>,value:string)=>{
   const n=pool.get(value)??0
   if(!n)return false
   pool.set(value,n-1)
   return true
 }
 const unmatched=before.flatMap((value,i)=>consume(remaining,value)?[]:[i])
 const structured=['headings','emphasis','tables','quotes'].includes(field)
 const plain=(value:string)=>value.slice(value.indexOf(':')+1)
 const text=new Map<string,number>()
 if(structured)for(const [value,n] of remaining)text.set(plain(value),(text.get(plain(value))??0)+n)
 const changed:number[]=[],fewer:number[]=[],markup:number[]=[]
 for(const i of unmatched){
   const value=before[i]
   if(structured&&consume(text,plain(value)))markup.push(i+1)
   else if(remaining.has(value))fewer.push(i+1)
   else changed.push(i+1)
 }
 return {changed,fewer,markup}
}
function positions(indices:number[]){
 return indices.slice(0,30).join(', ')+(indices.length>30?' … ('+indices.length+' total)':'')
}
export function publicationPlan(yaml:string,revision:Revision){
 const preview=previewPublication(yaml)
 const {plan,resolved}=preview
 const {timeoutMs,maxPagesPerJourney,desktopWidth,phoneWidth}=revision.settings
 if(plan.routes.length>maxPagesPerJourney)throw Error('Route count exceeds project limit')
 const builds=[{publication:plan.old.build},{publication:plan.new.build}]
 const viewports=[{name:'desktop',width:desktopWidth,height:800,isMobile:false},
   {name:'tablet',width:768,height:1024,isMobile:plan.engine!=='firefox'},
   {name:'phone',width:phoneWidth,height:844,isMobile:plan.engine!=='firefox'}]
 const pages=[...urls(plan,'old'),...urls(plan,'new')]
 const name=(plan.engine==='chromium'?'publication-':'publication:'+plan.engine+':')+plan.name
 const config:Report['config']={name,environment:'publication',revision:revision.revision,persona:'visitor',
   builds,viewports,resolved,standards:'static-html-v8'+(plan.standards?'/'+hash(JSON.stringify(resolved)):''),journey:plan.visitorPaths.length?'visitor-paths-v1/'+JSON.stringify(plan.visitorPaths):'approved-pairs-v1',start:pages[0],pages,api:[],images:[],
   actions:['GET approved HTML'],maxSubmissions:0,concurrency:1,maxPagesPerJourney,timeoutMs,retention:'local database'}
 return {...preview,config}
}
export async function comparePublication(yaml:string,approved:string,revision:Revision,load=fetchDocument,readDesign=designFile,handleSignals=true,progress?:(count:number,viewport:string)=>void,excerpt?:(route:string,side:number,text:string[])=>void){
 const {plan,sha256,config,resolved}=publicationPlan(yaml,revision)
 if(approved!==sha256)throw Error('Preview and approve the exact manifest before running')
 const {timeoutMs,builds,viewports}=config
 const {chromium,firefox,webkit}=await import('playwright')
 const signal=AbortSignal.timeout(timeoutMs)
 const started=new Date()
 const designs=plan.designs.map(d=>{
   const {width,height}=viewports.find(v=>v.name===d.viewport)!
   return {...d,bytes:verifiedDesign(readDesign(d.sha256),d.sha256,width,height)}
 })
 const comparisons:NonNullable<Report['designs']>=[]
 const inventory:Report['inventory']=[],journeys:Report['journeys']=[]
 const groups=new Map<string,Report['findings'][number]>()
 function flag(rule:string,evidence:string,location:Location){
   const key=JSON.stringify([rule,evidence,location.build,location.route])
   if(!groups.has(key))groups.set(key,{rule,evidence,locations:[]})
   const locations=groups.get(key)!.locations
   if(!locations.some(l=>l.viewport===location.viewport))locations.push(location)
 }
 // Index only the sanitized render. The index and link fragments never enter the report.
 const pages=new Map<string,{where:Location,status:number,scripts:boolean,ids:Set<string>,
   links:{target:string,position:number,fragment:string|null}[]}>()
 const baselines=new Map<string,Record<string,string[]>>()
 async function launch(){
   const signals={handleSIGTERM:handleSignals,handleSIGINT:handleSignals}
   if(plan.engine==='chromium')return chromium.launch({channel:'chromium',...signals,timeout:timeoutMs})
   if(plan.engine==='firefox')return firefox.launch({...signals,timeout:timeoutMs})
   const libs=process.env.PROOF_WEBKIT_LIBS
   if(!libs)return webkit.launch({...launchOptions(webkit),...signals,timeout:timeoutMs})
   if(process.platform!=='linux'||!isAbsolute(libs)||libs.includes(':'))throw Error('Expected a private Linux library directory')
   // The packaged WPE shell resets LD_LIBRARY_PATH. Use the pinned WPE binary directly on isolated Linux hosts.
   const base=join(dirname(webkit.executablePath()),'minibrowser-wpe')
   return webkit.launch({...signals,timeout:timeoutMs,executablePath:join(base,'bin/MiniBrowser'),env:{
     HOME:process.env.HOME!,PATH:process.env.PATH!,TMPDIR:process.env.TMPDIR||'/tmp',
     WEBKIT_EXEC_PATH:join(base,'bin'),WEBKIT_INJECTED_BUNDLE_PATH:join(base,'lib'),
     WEBKIT_INSPECTOR_RESOURCES_PATH:join(base,'share'),GST_PLUGIN_PATH:join(libs,'gstreamer-1.0'),
     LD_LIBRARY_PATH:[join(base,'lib'),join(base,'sys/lib'),libs,...['gstreamer-1.0','pulseaudio','blas','lapack'].map(s=>join(libs,s))].join(':')
   }})
 }
 const browser=await launch()
 const stop=()=>void browser.close().catch(()=>{})
 signal.addEventListener('abort',stop,{once:true})
 try{
   const lastRequest=new Map<string,number>()
   for(const [i,pair] of plan.routes.entries()){
     for(const side of ['old','new'] as const){
       signal.throwIfAborted()
       const route=plan[side].origin+pair[side]
       const standard=resolved.find(s=>s.route===route)!
       const origin=plan[side].origin
       const previous=lastRequest.get(origin)
       if(load===fetchDocument&&previous!==undefined){
         const delay=2000-(performance.now()-previous)
         if(delay>0)await pause(delay,undefined,{signal})
       }
       const raw=await load(route,signal)
       lastRequest.set(origin,performance.now())
       signal.throwIfAborted()
       if(raw.status===429||raw.status>=500)throw Error('Publication stopped after HTTP '+raw.status+'. No automatic retry.')
       const {html,externalStyles,scripts}=staticHTML(raw.html)
       for(const view of viewports){
         const {width,height,name:viewport,isMobile}=view
         const where={route,viewport,build:builds[side==='old'?0:1]}
         const context=await browser.newContext({viewport:{width,height},isMobile,hasTouch:viewport!=='desktop',
           javaScriptEnabled:false,serviceWorkers:'block',acceptDownloads:false})
         try{
           const page=await context.newPage()
           let first=true
           await context.route('**/*',async request=>{
             const r=request.request()
             if(!first||r.url()!==route||r.method()!=='GET'||r.resourceType()!=='document')return request.abort()
             first=false
             await request.fulfill({status:200,contentType:'text/html; charset=utf-8',body:html,
               headers:{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'none'; base-uri 'none'; sandbox allow-same-origin"}})
           })
           await page.goto(route)
           const doc=await page.evaluate(()=>{
             for(const el of document.querySelectorAll('[data-private],[data-proof-private],input,textarea,select,[contenteditable],script,template,noscript'))el.remove()
             const main=document.querySelector('main,article')||document.body
             const visible=(el:HTMLElement)=>el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible'
             const controls=Array.from(document.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),[role="button" i],[role="link" i]'))
               .filter(el=>visible(el)&&!el.matches(':disabled')&&!el.closest('[inert]'))
             // Roving focus in composite widgets requires a live interaction check.
             const outsideTabOrder=controls.flatMap((el,index)=>el.tabIndex<0&&
               !el.closest('[aria-disabled="true" i],[role="toolbar" i],[role="grid" i],[role="treegrid" i],[role="menu" i],[role="menubar" i],[role="tablist" i],[role="tree" i]')
               ?[index+1]:[])
             const unnamed=controls.flatMap((el,index)=>{
               if(el.getAttribute('aria-label')?.trim()||el.getAttribute('title')?.trim()||el.innerText.trim())return []
               const refs=el.getAttribute('aria-labelledby')?.split(/\s+/)??[]
               if(refs.some(id=>document.getElementById(id)?.textContent?.trim()))return []
               return !Array.from(el.querySelectorAll('img[alt],svg title')).some(child=>
                 child.getAttribute('alt')?.trim()||child.textContent?.trim())?[index+1]:[]
             })
             const headings=Array.from(main.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).filter(visible).map(el=>Number(el.tagName[1]))
             const skipped=headings.filter((level,i)=>i>0&&level>headings[i-1]+1).length
             const tabOrder=Array.from(document.querySelectorAll<HTMLElement>('[tabindex]')).filter(el=>visible(el)&&el.tabIndex>0&&!el.matches(':disabled')&&!el.closest('[inert]')).length
             const hiddenFocus=controls.filter(el=>el.tabIndex>=0&&el.closest('[aria-hidden="true"]')).length
             const ids=new Set<string>(),duplicates=new Set<string>()
             for(const {id} of document.querySelectorAll('[id]')){
               if(id&&ids.has(id))duplicates.add(id)
               if(id)ids.add(id)
             }
             const anchors=new Set(Array.from(document.querySelectorAll<HTMLAnchorElement>('a[name]'),a=>a.name))
             const missingTargets=new Set<string>()
             for(const a of document.links){
               if(!a.hash||a.href.split('#')[0]!==location.href.split('#')[0])continue
               let id=a.hash.slice(1).split(':~:')[0]
               try{id=decodeURIComponent(id)}catch{continue}
               if(id&&id.toLowerCase()!=='top'&&!ids.has(id)&&!anchors.has(id))missingTargets.add(id)
             }
             const posters=Array.from(main.querySelectorAll<HTMLVideoElement>('video[poster]'),video=>{
               try{
                 const url=new URL(video.poster)
                 return /^https?:$/.test(url.protocol)?url.pathname:''
               }catch{return ''}
             }).filter(Boolean)
             const missingSource=Array.from(main.querySelectorAll('audio,video')).filter(el=>
               !el.getAttribute('src')?.trim()&&!Array.from(el.querySelectorAll('source')).some(s=>s.getAttribute('src')?.trim())).length
             const preformatted=Array.from(main.querySelectorAll('pre'),el=>el.textContent??'').filter(Boolean)
             const texts=(selector:string,structure=false)=>Array.from(main.querySelectorAll<HTMLElement>(selector),e=>{
               const text=e.innerText.trim().replace(/\s+/g,' ')
               return text&&structure?e.localName+':'+text:text
             }).filter(Boolean)
             const media=Array.from(main.querySelectorAll('audio[src],video[src],audio source[src],video source[src],track[src]'),e=>{
               try{
                 const url=new URL(e.getAttribute('src')!,location.href)
                 if(!/^https?:$/.test(url.protocol))return ''
                 const type=e.localName==='source'?e.parentElement?.localName:e.localName
                 return JSON.stringify([type,url.pathname,e.getAttribute('kind'),e.getAttribute('srclang')])
               }catch{return ''}
             }).filter(Boolean)
             const description=!!document.querySelector('meta[name="description" i]')?.getAttribute('content')?.trim()
             const canonical=!!document.querySelector('link[rel="canonical" i]')?.getAttribute('href')?.trim()
             return {description,canonical,unnamed,outsideTabOrder,skipped,tabOrder,hiddenFocus,lang:document.documentElement.lang,title:!!document.title.trim(),h1:document.querySelectorAll('h1').length,
               overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,forms:document.forms.length,
               paragraphs:texts('p'),headings:texts('h1,h2,h3,h4,h5,h6',true),emphasis:texts('em,strong,b,i,mark,sub,sup',true),
               lists:texts('li'),tables:texts('th,td',true),captions:texts('caption,figcaption'),media,
               quotes:texts('blockquote,q',true),preformatted,posters,missingSource,
               anchorNames:[...ids,...anchors],duplicateIds:duplicates.size,brokenFragments:missingTargets.size,
               alternatives:Array.from(main.querySelectorAll('img[alt]'),img=>img.getAttribute('alt')!.trim()).filter(Boolean),
               links:Array.from(document.links,l=>l.href),images:Array.from(document.images,img=>img.src),
               missingAlt:main.querySelectorAll('img:not([alt])').length}
           })
           // No page text, link targets outside the approved list, query secrets or HTML enter the report.
           const links=doc.links.map(link=>urls(plan,side).indexOf(link.split('#')[0]))
           const pageKey=(index:number)=>side+'/'+viewport+'/'+index
           const entry={where,status:raw.status,scripts,ids:new Set(doc.anchorNames),
             links:[] as {target:string,position:number,fragment:string|null}[]}
           const pageKeyForSource=pageKey(i)
           pages.set(pageKeyForSource,entry)
           let position=0
           const targets=links.flatMap((index,i)=>{
             if(index<0)return []
             let fragment=new URL(doc.links[i]).hash.slice(1)
             position++
             if(pageKey(index)!==pageKeyForSource){
               let anchor=fragment.split(':~:')[0]
               let section:string|null=null
               // Text directives need a live browser. An empty fragment alone means page top.
               if(!fragment.includes(':~:')){
                 try{section=decodeURIComponent(anchor)}catch{/* A malformed fragment is not a plain link. */}
               }
               entry.links.push({target:pageKey(index),position,fragment:section})
             }
             try{fragment=decodeURIComponent(fragment)}catch{/* Compare malformed fragments literally. */}
             return [JSON.stringify([index,fragment])]
           })
           const images=doc.images.map(src=>{try{return new URL(src).pathname}catch{return ''}})
           const snapshot={paragraphs:doc.paragraphs,headings:doc.headings,emphasis:doc.emphasis,
             lists:doc.lists,tables:doc.tables,captions:doc.captions,media:doc.media,alternatives:doc.alternatives,
             quotes:doc.quotes,preformatted:doc.preformatted,posters:doc.posters,
             links:targets,images}
           inventory.push({...where,status:raw.status,persona:'visitor',template:pair.template,
             language:/^[a-z]{2,3}(-[a-zA-Z]{2,4})?$/.test(doc.lang)?doc.lang:'und',
             contentHash:hash(JSON.stringify(snapshot)),collectedAt:new Date().toISOString()})
           if(excerpt&&viewport==='desktop'&&raw.status===200){
             const text=await page.evaluate(()=>Array.from((document.querySelector('main,article')||document.body)
               .querySelectorAll<HTMLElement>('p')).filter(p=>p.getClientRects().length&&getComputedStyle(p).visibility==='visible'&&
                 !p.closest('form,[aria-hidden=true],[hidden],[inert]')).map(p=>p.innerText.trim()))
             excerpt(route,side==='old'?0:1,text)
           }
           progress?.(inventory.length,viewport)
           if(raw.status!==200){flag('unexpected-status','HTTP '+raw.status,where);continue}
           const reference=side==='new'&&designs.find(d=>d.route===pair.new&&d.viewport===viewport)
           if(reference){
             const {changed,total}=await compareDesign(page,reference.bytes)
             const {sha256,maxChangedPercent}=reference
             comparisons.push({route,viewport,sha256,maxChangedPercent,changed,total})
             if(changed*100>maxChangedPercent*total)
               flag('design-difference',changed+' of '+total+' pixels changed · '+sha256+' · limit '+maxChangedPercent+'%',where)
           }
           if(doc.forms)journeys.push({...where,state:'blocked',reason:'Form requires review'})
           for(const n of new Set(links)){
             if(n<0)journeys.push({...where,state:'excluded',reason:'Unapproved links omitted'})
             else if(n===i)journeys.push({...where,state:'discovered',destination:route})
           }
           if(externalStyles)journeys.push({...where,state:'blocked',reason:'Layout needs verification with external styles loaded'})
           else if(doc.overflow>standard.overflowTolerancePx)flag('horizontal-overflow',doc.overflow+'px beyond viewport',where)
           if(standard.requireDescription&&!doc.description)flag('missing-description','No meta description',where)
           if(standard.requireCanonical&&!doc.canonical)flag('missing-canonical','No canonical link',where)
           if(!doc.title)flag('missing-title','No page title',where)
           if(!doc.lang)flag('missing-language','No document language',where)
           if(doc.h1!==1)flag('heading-count',doc.h1+' top-level headings',where)
           if(doc.missingAlt)flag('missing-alt',doc.missingAlt+' images without alt attributes',where)
           if(doc.unnamed.length)flag('control-name',doc.unnamed.length+' visible links or buttons without a detected name. Control positions '+positions(doc.unnamed),where)
           if(standard.requireHeadingSequence&&doc.skipped)flag('heading-order',doc.skipped+' jumps in heading depth',where)
           if(doc.outsideTabOrder.length)flag('keyboard-review',doc.outsideTabOrder.length+' links or buttons outside the static tab order. Verify keyboard access live. Control positions '+positions(doc.outsideTabOrder),where)
           if(doc.tabOrder)flag('focus-order',doc.tabOrder+' elements with positive tab order',where)
           if(doc.hiddenFocus)flag('hidden-focus',doc.hiddenFocus+' focusable controls hidden from assistive technology',where)
           if(doc.duplicateIds)flag('duplicate-id',doc.duplicateIds+' repeated element IDs',where)
           if(doc.brokenFragments)flag(scripts?'fragment-review':'missing-fragment',doc.brokenFragments+
             (scripts?' unresolved targets with scripts disabled. Verify interactive controls.':' unresolved same-page targets in static HTML'),where)
           if(doc.missingSource)flag('media-source',doc.missingSource+' audio or video elements without a static source',where)
           const key=i+'/'+viewport
           if(side==='old')baselines.set(key,snapshot)
           else{
             const base=baselines.get(key)
             if(!base){journeys.push({...where,state:'blocked',reason:'No successful baseline'});continue}
             for(const field of Object.keys(snapshot) as (keyof typeof snapshot)[]){
               const {changed,fewer,markup}=compareOccurrences(field,base[field],snapshot[field])
               if(changed.length)flag('changed-'+field,'Missing or changed baseline positions '+positions(changed),where)
               if(fewer.length)flag('fewer-'+field,'Still present with fewer occurrences. Baseline positions '+positions(fewer),where)
               if(markup.length)flag('markup-'+field,'Same text with a different tag. Baseline positions '+positions(markup),where)
             }
           }
         }finally{await context.close()}
       }
     }
   }
   const resolves=(fragment:string|null,ids:Set<string>)=>fragment!==null&&
     (!fragment||fragment.toLowerCase()==='top'||ids.has(fragment))
   // Defer cross-page discovery until both sanitized documents are indexed.
   for(const page of pages.values()){
     if(page.status!==200)continue
     const targets=new Map<string,boolean>()
     for(const link of page.links){
       const dest=pages.get(link.target)
       if(!dest)throw Error('Missing approved destination observation')
       targets.set(link.target,!!targets.get(link.target)||resolves(link.fragment,dest.ids))
     }
     for(const [target,reachable] of targets){
       const dest=pages.get(target)!
       const destination=dest.where.route
       if(dest.status!==200)journeys.push({...page.where,state:'blocked',destination,reason:'Destination HTTP '+dest.status})
       else if(!reachable)journeys.push({...page.where,state:'blocked',destination,reason:'Section target needs verification'})
       else journeys.push({...page.where,state:'discovered',destination})
     }
   }
   // Assert only the links between already collected pages. Never click a page-supplied action.
   for(const [index,path] of plan.visitorPaths.entries()){
     for(const side of ['old','new'])for(const {name} of viewports){
       const key=(step:number)=>side+'/'+name+'/'+(step-1)
       for(const [i,step] of path.steps.entries()){
         const current=pages.get(key(step))
         if(!current)throw Error('Missing path observation')
         const description='Visitor path '+(index+1)+', step '+(i+1)
         if(current.status!==200){
           journeys.push({...current.where,state:'blocked',reason:description+' stopped at HTTP '+current.status})
           break
         }
         if(i===path.steps.length-1)break
         const next=path.steps[i+1]
         const links=current.links.filter(link=>link.target===key(next))
         const destination=pages.get(key(next))!
         if(!links.length){
           flag(current.scripts?'path-link-review':'missing-path-link',description+' lacks a static link to pair '+next,current.where)
           journeys.push({...current.where,state:'blocked',reason:description+' requires link review'})
           break
         }
         if(destination.status===200&&!links.some(link=>resolves(link.fragment,destination.ids))){
           journeys.push({...current.where,state:'blocked',reason:description+' requires section review'})
           break
         }
       }
     }
   }
   for(const page of pages.values()){
     if(page.status!==200)continue
     const broken:number[]=[],missing:number[]=[],review:number[]=[]
     for(const {target,position,fragment} of page.links){
       const destination=pages.get(target)
       if(!destination)throw Error('Missing approved destination observation')
       if(destination.status!==200)broken.push(position)
       else if(fragment===null)review.push(position)
       else if(!resolves(fragment,destination.ids))
         (destination.scripts?review:missing).push(position)
     }
     if(broken.length)flag('linked-error-page','Non-200 destination at approved link positions '+positions(broken),page.where)
     if(missing.length)flag('missing-page-fragment','Unresolved cross-page targets at approved link positions '+positions(missing),page.where)
     if(review.length)flag('page-fragment-review','Verify section target at approved link positions '+positions(review),page.where)
   }
   signal.throwIfAborted()
   return reportSchema.parse({id:randomUUID(),started:started.toISOString(),engine:plan.engine+' '+browser.version(),node:process.version,
     sourceHashes:[{file:'manifest',sha256},...['publication.ts','design.ts','package-lock.json'].map(file=>({file,sha256:hash(readFileSync(new URL(file,import.meta.url),'utf8'))}))],
     config,
     ...(comparisons.length?{designs:comparisons}:{}),
     inventory,journeys,api:[],findings:[...groups.values()],coverage:{documents:inventory.length,apiChecks:0,submissions:0,reviewed:0}})
 }finally{signal.removeEventListener('abort',stop);await browser.close()}
}
