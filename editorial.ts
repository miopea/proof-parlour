import {DatabaseSync} from 'node:sqlite'
import {createHash,randomUUID} from 'node:crypto'
import {readFileSync,statSync} from 'node:fs'
import {segments,type Segment} from './segments.ts'
import {digest,compareReference} from './reference.ts'

export function rules(file:string){
 const db=new DatabaseSync(file)
 db.exec(`CREATE TABLE IF NOT EXISTS editorial_rules(
   id TEXT PRIMARY KEY,term TEXT UNIQUE NOT NULL,proposed INTEGER NOT NULL,
   approved INTEGER,approver TEXT);
   CREATE TABLE IF NOT EXISTS editorial_phrases(
   id TEXT PRIMARY KEY,term TEXT NOT NULL,replacement TEXT NOT NULL,kind TEXT NOT NULL,proposed INTEGER NOT NULL,
   approved INTEGER,approver TEXT,UNIQUE(term,kind));
   CREATE TABLE IF NOT EXISTS editorial_withdrawals(
   seq INTEGER PRIMARY KEY,id TEXT NOT NULL,approved INTEGER NOT NULL,approver TEXT NOT NULL,
   withdrawn INTEGER NOT NULL,operator TEXT NOT NULL)`)
 function propose(term:string){
   if(typeof term!=='string'||!/^\p{L}[\p{L}\p{M}]{0,47}$/u.test(term))throw Error('Expected one word')
   term=term.normalize('NFC')
   return db.prepare('INSERT INTO editorial_rules(id,term,proposed) VALUES(?,?,unixepoch()) RETURNING id,term')
     .get(randomUUID(),term.toLowerCase())
 }
 function phrase(kind:string,term:string,replacement:string){
   if(!['spelling','grammar','formatting','suggestion'].includes(kind)||term===replacement||
     [term,replacement].some(x=>typeof x!=='string'||!x.trim()||x.length>128||/[\x00-\x1f]/.test(x)))
     throw Error('Expected a category, literal phrase and replacement')
   return db.prepare(`INSERT INTO editorial_phrases(id,term,replacement,kind,proposed)
     VALUES(?,?,?,?,unixepoch()) RETURNING id,term,replacement,kind`).get(randomUUID(),term,replacement,kind)
 }
 function approve(id:string,approver:string){
   if(!approver?.trim()||approver.length>80)throw Error('Name the approving operator')
   const row=db.prepare(`UPDATE editorial_rules SET approved=unixepoch(),approver=?
     WHERE id=? AND approved IS NULL RETURNING id,term,approved`).get(approver,id)??
     db.prepare(`UPDATE editorial_phrases SET approved=unixepoch(),approver=?
       WHERE id=? AND approved IS NULL RETURNING id,term,approved`).get(approver,id)
   if(!row)throw Error('Unknown or previously approved proposal')
   return row
 }
 function withdraw(id:string,operator:string){
   if(!operator?.trim()||operator.length>80)throw Error('Name the operator')
   db.exec('BEGIN IMMEDIATE')
   try{
     const row=db.prepare(`INSERT INTO editorial_withdrawals(id,approved,approver,withdrawn,operator)
       SELECT id,approved,approver,unixepoch(),? FROM (
         SELECT id,approved,approver FROM editorial_rules UNION ALL SELECT id,approved,approver FROM editorial_phrases
       ) WHERE id=? AND approved IS NOT NULL RETURNING *`).get(operator.trim(),id)
     if(!row)throw Error('Expected an active rule')
     db.prepare('UPDATE editorial_rules SET approved=NULL,approver=NULL WHERE id=?').run(id)
     db.prepare('UPDATE editorial_phrases SET approved=NULL,approver=NULL WHERE id=?').run(id)
     db.exec('COMMIT')
     return row
   }catch(error){db.exec('ROLLBACK');throw error}
 }
 const history=()=>db.prepare('SELECT * FROM editorial_withdrawals ORDER BY seq').all()
 const list=()=>db.prepare(`SELECT *, 'repetition' AS kind,NULL AS replacement FROM editorial_rules
   UNION ALL SELECT id,term,proposed,approved,approver,kind,replacement FROM editorial_phrases ORDER BY proposed,id`).all()
 function check(parts:Segment[],content='literature'){
   if(!['literature','interface'].includes(content))throw Error('Unknown content class')
   const active=list().filter(row=>row.approved!==null&&(row.kind!=='suggestion'||content==='interface'))
   const repeated=new Map(active.filter(r=>r.kind==='repetition').map(r=>[r.term,r]))
   const literals=active.filter(r=>r.kind!=='repetition')
   const candidates:Record<string,unknown>[]=[],suggestions:Record<string,unknown>[]=[]
   let truncated=false
   const limit=1000
   for(const {source,text} of parts){
     let previous:{word:string,start:number,end:number}|undefined
     if(repeated.size)for(const m of text.matchAll(/[\p{L}\p{M}\p{N}_]+/gu)){
       const word=m[0].normalize('NFC').toLowerCase()
       const rule=repeated.get(word)
       if(rule&&previous?.word===word&&/^\s+$/u.test(text.slice(previous.end,m.index))){
         if(candidates.length>=limit){truncated=true;break}
         candidates.push({source,character:previous.start+1,excerpt:text.slice(previous.start,m.index+m[0].length),
           rule:rule.id,state:'needs review'})
         previous=undefined
       }else previous={word,start:m.index,end:m.index+m[0].length}
     }
     for(const rule of literals){
       const term=String(rule.term)
       const target=rule.kind==='suggestion'?suggestions:candidates
       for(let at=text.indexOf(term);at>=0;at=text.indexOf(term,at+term.length)){
         if(target.length>=limit){truncated=true;break}
         const word=/[\p{L}\p{M}\p{N}_]/u
         const startsWord=(s:string)=>word.test(Array.from(s)[0]??'')
         const endsWord=(s:string)=>word.test(Array.from(s).at(-1)??'')
         const end=at+term.length
         if(startsWord(term)&&endsWord(text.slice(Math.max(0,at-2),at))||
            endsWord(term)&&startsWord(text.slice(end,end+2)))continue
         target.push({source,character:at+1,excerpt:term,rule:rule.id,kind:rule.kind,replacement:rule.replacement,
           state:rule.kind==='suggestion'?'optional suggestion':'needs review'})
       }
     }
   }
   return {standard:'editorial-v3',content,active:active.map(r=>({id:r.id,term:r.term,kind:r.kind,approved:r.approved})),
     segments:parts.length,candidates,suggestions,truncated}
 }
 return {propose,phrase,approve,withdraw,history,list,check,close:()=>db.close()}
}

if(import.meta.main){
 const [command,a,b,approved,current,mode]=process.argv.slice(2)
 function inputFile(path:string){
   const info=statSync(path)
   if(!info.isFile()||info.size>8388608)throw Error('Expected a local file up to 8 MiB')
   return readFileSync(path)
 }
 const store=rules(process.env.PROOF_DB||'proof.sqlite')
 try{
   if(command==='list')console.log(JSON.stringify(store.list()))
   else if(command==='propose')console.log(JSON.stringify(store.propose(a)))
   else if(command==='phrase')console.log(JSON.stringify(store.phrase(a,b,approved)))
   else if(command==='approve')console.log(JSON.stringify(store.approve(a,b)))
   else if(command==='withdraw')console.log(JSON.stringify(store.withdraw(a,b)))
   else if(command==='history')console.log(JSON.stringify(store.history()))
   else if(command==='reference'){
     const bytes=inputFile(b)
     console.log(JSON.stringify({format:a,sha256:digest(bytes),segments:(await segments(a,bytes)).length}))
   }else if(command==='compare'){
     console.log(JSON.stringify(await compareReference(a,inputFile(b),approved,inputFile(current),mode)))
   }else if(command==='check'){
     const input=inputFile(b)
     const sha=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
     const result=store.check(await segments(a,input),approved)
     console.log(JSON.stringify({format:a,sha256:sha(input),checkedAt:new Date(),node:process.version,
       engine:['editorial.ts','segments.ts','package-lock.json'].map(file=>({file,sha256:sha(readFileSync(new URL(file,import.meta.url)))})),...result}))
   }else throw Error('Expected propose WORD, approve ID NAME, list or check FORMAT FILE')
 }catch(error){
   console.error(error instanceof Error&&/^Duplicate resource key on line \d+$/.test(error.message)
     ?error.message:'Editorial operation failed. Check the command, proposal or input format.')
   process.exitCode=1
 }finally{store.close()}
}
