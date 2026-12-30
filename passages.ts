import type {Database} from './database.ts'
import {randomUUID} from 'node:crypto'
import {z} from 'zod'

const text=(size:number)=>z.string().max(size).refine(s=>!s.includes('\0'))
const note=text(4000).refine(s=>!!s.trim())
const capture=z.strictObject({
 id:z.uuid(),page:text(1000),quote:text(3000).refine(s=>!!s.trim()),note:text(1500)
})
export const passageMigration=`CREATE TABLE IF NOT EXISTS staff_passages(
 org TEXT NOT NULL,project TEXT NOT NULL,id TEXT NOT NULL,
 page TEXT NOT NULL,quote TEXT NOT NULL,note TEXT NOT NULL,
 submitted_by TEXT NOT NULL,created BIGINT NOT NULL,remove_at BIGINT NOT NULL,
 holder TEXT,lease TEXT,expires BIGINT,result TEXT,reviewed_by TEXT,completed BIGINT,
 PRIMARY KEY(org,project,id))`

export function staffInbox(db:Database,member:{org:string,project:string,reviewer:string},days:number){
 const {org,project,reviewer}=member
 if(!org||!project||!reviewer||!Number.isSafeInteger(days)||days<1||days>90)throw Error('Invalid staff inbox settings')
 const scope='org=$1 AND project=$2'
 const now=db.now
 const live=scope+' AND remove_at>'+now
 const q=(sql:string,...args:string[])=>db.query(sql,org,project,...args)
 async function purge(){
   await q(`DELETE FROM staff_passages WHERE ${scope} AND remove_at<=${now}`)
 }
 async function list(){
   await purge()
   return q(`SELECT id,page,quote,note,result,remove_at,CASE WHEN result IS NOT NULL THEN 'Reviewed'
     WHEN expires>${now} THEN 'In review' ELSE 'Waiting' END AS state
     FROM staff_passages WHERE ${live} ORDER BY created DESC,id DESC`)
 }
 async function submit(value:unknown){
   const entry=capture.parse(value)
   const url=new URL(entry.page)
   if(url.protocol!=='https:'||url.origin+url.pathname!==entry.page)throw Error('Use a clean public HTTPS page')
   const {id,page,quote,note}=entry
   if(db.lock){
     await db.query('BEGIN')
     try{
       await db.query('SELECT pg_advisory_xact_lock(hashtext($1))',JSON.stringify(['staff_passages',org,project,reviewer]))
       const result=await save()
       await db.query('COMMIT')
       return result
     }catch(error){await db.query('ROLLBACK');throw error}
   }
   return save()
   async function save(){
   const inserted=await q(`INSERT INTO staff_passages(org,project,id,page,quote,note,submitted_by,created,remove_at)
     SELECT $1,$2,$3,$4,$5,$6,$7,${now},${now}+${days*86400}
     WHERE NOT EXISTS (SELECT 1 FROM staff_passages WHERE ${live} AND submitted_by=$7
       AND page=$4 AND quote=$5 AND note=$6 AND result IS NULL)
     ON CONFLICT(org,project,id) DO NOTHING RETURNING id`,id,page,quote,note,reviewer)
   if(!inserted.length){
     const [match]=await q(`SELECT id FROM staff_passages WHERE ${live} AND id=$3 AND page=$4 AND quote=$5 AND note=$6 AND submitted_by=$7`,id,page,quote,note,reviewer)
     if(!match){
       const [open]=await q(`SELECT id FROM staff_passages WHERE ${live} AND page=$4 AND quote=$5 AND note=$6
         AND submitted_by=$7 AND result IS NULL AND NOT EXISTS
         (SELECT 1 FROM staff_passages WHERE ${scope} AND id=$3) ORDER BY created,id LIMIT 1`,id,page,quote,note,reviewer)
       if(!open)throw Error('Capture conflict')
       return {added:0,receipt:String(open.id)}
     }
   }
   return {added:inserted.length,receipt:id}
   }
 }
 async function claim(id:string){
   const [result]=await q(`UPDATE staff_passages SET holder=$4,lease=$5,
     expires=CASE WHEN remove_at<${now}+900 THEN remove_at ELSE ${now}+900 END
     WHERE ${live} AND id=$3 AND result IS NULL AND coalesce(expires,0)<=${now}
     RETURNING id,page,quote,note,expires,lease`,z.uuid().parse(id),reviewer,randomUUID())
   return result??null
 }
 async function complete(lease:string,result?:string){
   const finish=result!==undefined
   const rows=await q(`UPDATE staff_passages SET holder=NULL,lease=NULL,expires=NULL
     ${finish?',result=$5,reviewed_by=$4,completed='+now:''}
     WHERE ${live} AND lease=$3 AND holder=$4 AND expires>${now} AND result IS NULL RETURNING id`,
     z.uuid().parse(lease),reviewer,...(finish?[note.parse(result)]:[]))
   if(!rows.length)throw Error('Claim expired')
   return {saved:finish,released:!finish}
 }
 return {list,submit,claim,complete,purge}
}
