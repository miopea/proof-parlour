import {createHash} from 'node:crypto'
import {segments,type Segment} from './segments.ts'

export const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
function placeholders(text:string){
 const named:string[]=[],positional:string[]=[]
 for(const match of text.matchAll(/\{\{\s*[\p{L}\p{N}_.-]+\s*\}\}|\{[\p{L}\p{N}_.-]+\}|%%|%(?:\d+\$)?[sdf]/gu)){
   const token=match[0].replace(/\s/g,'')
   if(token==='%%')continue
   if(/^%[sdf]$/.test(token))positional.push(token)
   else named.push(token)
 }
 return {named:named.sort(),positional}
}
export async function compareReference(format:string,approved:Buffer,expected:string,current:Buffer,mode='transcription'){
 if(digest(approved)!==expected)throw Error('Reference changed since approval')
 if(mode!=='transcription'&&!(mode==='translation'&&format==='json'))throw Error('Invalid comparison mode')
 const before=await segments(format,approved),after=await segments(format,current)
 if(!before.length||before.length>50000||after.length>50000)throw Error('Reference segment count outside supported range')
 const findings:{rule:string,reference?:string,current?:string,character?:number}[]=[]
 const canonical=(s:string)=>s.normalize('NFC').replace(/\s+/gu,' ').trim()
 function compare(left:Segment,right:Segment){
   const a=canonical(left.text),b=canonical(right.text)
   if(a===b)return
   const location={reference:left.source,current:right.source}
   if(mode==='translation'){
     if(a&&!b)findings.push({rule:'empty-translation',...location})
     if(JSON.stringify(placeholders(a))!==JSON.stringify(placeholders(b)))findings.push({rule:'placeholder-mismatch',...location})
     return
   }
   let index=0
   while(a[index]===b[index])index++
   findings.push({rule:'text-difference',...location,character:index+1})
 }
 if(format==='json'){
   const byKey=new Map(after.map(part=>[part.source,part]))
   for(const left of before){
     const right=byKey.get(left.source)
     if(right)compare(left,right)
     else findings.push({rule:'missing-key',reference:left.source})
     byKey.delete(left.source)
   }
   for(const current of byKey.keys())findings.push({rule:'added-key',current})
 }else{
   let i=0,j=0
   const a=before.map(s=>canonical(s.text)),b=after.map(s=>canonical(s.text))
   // Align nearby exact paragraphs so an omitted paragraph does not flag the entire chapter.
   while(i<a.length||j<b.length){
     if(i===a.length){findings.push({rule:'added-segment',current:after[j++].source});continue}
     if(j===b.length){findings.push({rule:'missing-segment',reference:before[i++].source});continue}
     if(a[i]===b[j]){i++;j++;continue}
     let left=0,right=0
     for(let n=1;n<=16;n++){
       if(a[i+n]===b[j])left=n
       if(b[j+n]===a[i])right=n
       if(left||right)break
     }
     if(left&&!right)while(left--)findings.push({rule:'missing-segment',reference:before[i++].source})
     else if(right&&!left)while(right--)findings.push({rule:'added-segment',current:after[j++].source})
     else compare(before[i++],after[j++])
   }
 }
 return {format,mode,reference:expected,current:digest(current),before:before.length,after:after.length,
   state:findings.length?'needs review':'no differences detected',findings}
}
