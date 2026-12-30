import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {campaign} from './fixtures.ts'
import type {Revision} from './settings.ts'
import type {workspace} from './queue.ts'

type Report=Awaited<ReturnType<ReturnType<typeof workspace>['read']>>['report']
type Choice={source:string,buildIndex:number,viewIndex:number,length:number}
export type Assignment=Revision & {rehearsal?:import('./contract.ts').RehearsalVersion,replay?:Choice & {approval:string},publication?:{yaml:string,approval:string}}

function plan(choice:Choice,revision:Revision){
 const {source,buildIndex,viewIndex,length}=choice
 if(!/^[a-f0-9-]{36}$/.test(source)||![0,1].includes(buildIndex)||![0,1].includes(viewIndex)||
   ![2,3].includes(length)||length>revision.settings.maxPagesPerJourney)throw Error('Journey outside campaign limits')
 const build=campaign.builds[buildIndex]
 const view=campaign.viewports[viewIndex]
 const viewport={...view,width:view.isMobile?revision.settings.phoneWidth:revision.settings.desktopWidth}
 // Use identifiers only. Neither a saved report nor a remote assignment supplies browser URLs.
 const steps=[0,1,buildIndex===0?2:3].slice(0,length).map(i=>({
   route:campaign.pages[i],action:'GET',effect:'read-only',expectedStatus:200
 }))
 const proposal={version:'guide-v1',source,buildIndex,viewIndex,length,build,viewport,
   persona:campaign.persona,standards:campaign.standards,revision:revision.revision,
   timeoutMs:revision.settings.timeoutMs,maxSubmissions:0,steps}
 const approval=createHash('sha256').update(JSON.stringify(proposal)).digest('hex')
 return {...proposal,approval}
}

export function journeys(report:Report,revision:Revision){
 const result:ReturnType<typeof plan>[]=[]
 const c=report.config
 if(c.environment!=='synthetic'||c.name!==campaign.name||c.persona!==campaign.persona||
   c.standards!==campaign.standards||c.journey!==campaign.journey||!isDeepStrictEqual(c.builds,campaign.builds))return result
 for(const [buildIndex,build] of campaign.builds.entries()){
   for(const [viewIndex,view] of campaign.viewports.entries()){
     for(let length=2;length<=Math.min(3,c.maxPagesPerJourney,revision.settings.maxPagesPerJourney);length++){
       const proposal=plan({source:report.id,buildIndex,viewIndex,length},revision)
       const route=proposal.steps[length-2].route,destination=proposal.steps[length-1].route
       const matches=(row:{viewport:string,build:unknown})=>row.viewport===view.name&&isDeepStrictEqual(row.build,build)
       if(!report.inventory.some(row=>matches(row)&&row.route===route&&row.status===200)||
         !report.journeys.some(row=>matches(row)&&row.state==='discovered'&&row.route===route&&row.destination===destination))break
       result.push(proposal)
     }
   }
 }
 return result
}

// Suggestions use pair numbers only. A saved report cannot authorize new requests.
export function publicationPaths(report:Report,revision:Revision){
 const c=report.config
 const size=c.pages.length/2
 const limit=Math.min(size,c.maxPagesPerJourney,revision.settings.maxPagesPerJourney)
 if(c.environment!=='publication'||c.persona!=='visitor'||c.builds.length!==2||
    !Number.isInteger(size)||size>4||limit<2||!c.viewports.length||
    new Set(c.pages).size!==c.pages.length||isDeepStrictEqual(c.builds[0],c.builds[1]))return []
 const graphs=c.builds.map((build,side)=>c.viewports.map(view=>{
   const routes=c.pages.slice(side*size,(side+1)*size)
   const matches=(row:Report['inventory'][number]|Report['journeys'][number])=>
     row.viewport===view.name&&isDeepStrictEqual(row.build,build)
   const visited=routes.map(route=>{
     const rows=report.inventory.filter(row=>matches(row)&&row.route===route)
     return rows.length===1&&rows[0].persona==='visitor'&&rows[0].status===200
   })
   const edges=new Set<string>(),sections=new Set<string>()
   for(const row of report.journeys){
     if(!matches(row)||!row.destination)continue
     const from=routes.indexOf(row.route),to=routes.indexOf(row.destination)
     if(!visited[from]||!visited[to])continue
     const edge=from+1+'>'+String(to+1)
     if(row.state==='discovered')edges.add(edge)
     if(row.state==='blocked'&&row.reason==='Section target needs verification')sections.add(edge)
   }
   return {visited,edges,sections}
 }))
 const result:{path:{version:1,steps:number[]},replacement:string,firstGap:number|null}[]=[]
 function extend(steps:number[]){
   if(steps.length>=limit)return
   const from=steps.at(-1)!
   for(let to=1;to<=size;to++){
     if(steps.includes(to)||!graphs[0].every(g=>g.edges.has(from+'>'+to)))continue
     const candidate=[...steps,to]
     const gap=candidate.findIndex((n,i)=>graphs[1].some(g=>!g.visited[n-1]||i>0&&!g.edges.has(candidate[i-1]+'>'+n)))
     const missing=gap>=0&&graphs[1].some(g=>!g.visited[candidate[gap]-1])
     const section=gap>0&&graphs[1].some(g=>g.sections.has(candidate[gap-1]+'>'+candidate[gap]))
     result.push({path:{version:1,steps:candidate},replacement:gap<0?'Observed':missing?'Page unavailable':section?'Section needs review':'Link not observed',
       firstGap:gap<0?null:gap+1})
     extend(candidate)
   }
 }
 for(let i=1;i<=size;i++)extend([i])
 return result.sort((a,b)=>Number(a.firstGap===null)-Number(b.firstGap===null)||a.path.steps.length-b.path.steps.length)
}

export function approveJourney(report:Report,revision:Revision,approval:string):Assignment{
 const proposal=journeys(report,revision).find(p=>p.approval===approval)
 if(!proposal)throw Error('Journey unavailable. Review the current proposals.')
 const {source,buildIndex,viewIndex,length}=proposal
 return {...revision,replay:{source,buildIndex,viewIndex,length,approval}}
}

export function fixtureConfig(assignment:Assignment){
 const {revision,settings,replay}=assignment
 const base={...campaign,revision,maxPagesPerJourney:settings.maxPagesPerJourney,timeoutMs:settings.timeoutMs,
   viewports:campaign.viewports.map(v=>({...v,width:v.isMobile?settings.phoneWidth:settings.desktopWidth}))}
 if(replay===undefined)return base
 const p=plan(replay,assignment)
 if(p.approval!==replay.approval)throw Error('Journey approval does not match')
 return {...base,name:'guide-v1-'+p.buildIndex+'-'+p.viewport.name+'-'+p.length,
   journey:p.version+'/'+p.source+'/'+p.approval,builds:[p.build],viewports:[p.viewport],
   pages:p.steps.map(s=>s.route),api:[],images:[],maxPagesPerJourney:p.length,actions:['GET document']}
}
