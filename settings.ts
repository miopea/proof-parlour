import {parse,stringify} from 'yaml'
import {z} from 'zod'

export const settings=z.strictObject({
 maxPagesPerJourney:z.number().int().min(1).max(4),
 timeoutMs:z.number().int().min(5000).max(30000),
 phoneWidth:z.number().int().min(320).max(480),
 desktopWidth:z.number().int().min(1024).max(1600)
})
const schema=z.strictObject({revision:z.number().int().nonnegative(),settings})
export type Revision=z.infer<typeof schema>
export const initial:Revision={revision:0,settings:{maxPagesPerJourney:4,timeoutMs:30000,phoneWidth:390,desktopWidth:1280}}

export function decode(input:string):Revision{
 if(Buffer.byteLength(input)>8192)throw Error('Configuration exceeds 8 KiB')
 const value=parse(input,{schema:'core',maxAliasCount:0,uniqueKeys:true,logLevel:'error'})
 const result=schema.safeParse(value)
 if(!result.success)throw Error('Invalid campaign settings')
 return result.data
}
export function encode(value:Revision){return stringify(schema.parse(value))}

export function merge(base:Revision,current:Revision,proposed:Revision){
 if(proposed.revision!==base.revision||base.revision>current.revision)throw Error('Unknown base revision')
 const conflicts=[],changes=[]
 const resolved={...current.settings}
 for(const field of Object.keys(resolved) as (keyof Revision['settings'])[]){
   const before=base.settings[field],live=current.settings[field],next=proposed.settings[field]
   if(next===before||next===live)continue
   if(live!==before)conflicts.push({field,before,live,next})
   else{
     changes.push({field,live,next})
     resolved[field]=next
   }
 }
 return {expected:current.revision,changes,conflicts,resolved}
}
