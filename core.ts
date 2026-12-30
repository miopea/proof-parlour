import {DatabaseSync} from 'node:sqlite'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
export type Entry={id:string,page:string,quote:string,note?:string}
export function openStore(file:string){
 const db=new DatabaseSync(file)
 db.exec(`PRAGMA busy_timeout=5000;
 CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,page TEXT,quote TEXT,note TEXT,lease TEXT,expires INTEGER,result TEXT);
 CREATE TABLE IF NOT EXISTS checks(id TEXT,issue TEXT,PRIMARY KEY(id,issue));
 CREATE TABLE IF NOT EXISTS invitations(digest TEXT PRIMARY KEY,id TEXT UNIQUE,page TEXT,expires INTEGER);
 CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,channel TEXT,created INTEGER);`)
 function add(e:Entry){return insert(e,false)}
 function insert(e:Entry,feedback:boolean){
   if(!e || typeof e.id!=='string'|| !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(e.id)||typeof e.page!=='string'||e.page.length>1000||
     typeof e.quote!=='string'||!e.quote.trim()||e.quote.length>3000||typeof (e.note??'')!=='string'||(e.note??'').length>1500)throw Error('Invalid capture')
   const u=new URL(e.page)
   if(!['http:','https:'].includes(u.protocol)||u.username||u.password)throw Error('Invalid source')
   const page=u.origin+u.pathname
   if(page.length>1000||e.quote.includes('\0')||e.note?.includes('\0'))throw Error('Invalid capture')
   db.exec('SAVEPOINT capture')
   try{
    const note=e.note??''
    // Start with a write so two tabs cannot both pass an empty-inbox check.
    const added=db.prepare(`INSERT OR IGNORE INTO reviews(id,page,quote,note)
      SELECT ?,?,?,? WHERE ? OR NOT EXISTS (
        SELECT 1 FROM reviews r WHERE page=? AND quote=? AND note=? AND result IS NULL
        AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.id=r.id))`)
      .run(e.id,page,e.quote,note,Number(feedback),page,e.quote,note).changes
    if(!added){
      const prior=db.prepare(`SELECT id,page,quote,note FROM reviews r WHERE id=? OR
        (? AND page=? AND quote=? AND note=? AND result IS NULL AND NOT EXISTS (SELECT 1 FROM feedback f WHERE f.id=r.id))
        ORDER BY (id=?) DESC,rowid LIMIT 1`).get(e.id,Number(!feedback),page,e.quote,note,e.id)
      if(!prior||prior.page!==page||prior.quote!==e.quote||prior.note!==note)throw Error('Capture ID reused with different data')
      db.exec('RELEASE capture')
      return {added,receipt:String(prior.id)}
    }
    for(const match of e.quote.matchAll(/\b([a-z]+)\s+\1\b/gi)){
      db.prepare('INSERT OR IGNORE INTO checks VALUES(?,?)').run(e.id,'Possible repetition at character '+(match.index!+1)+': '+match[0])
    }
    db.exec('RELEASE capture')
    return {added,receipt:e.id}
   }catch(error){db.exec('ROLLBACK TO capture; RELEASE capture');throw error}
 }
 function list(){
   return db.prepare(`SELECT id,page,quote,note,result,CASE WHEN result IS NOT NULL THEN 'Reviewed' WHEN expires>unixepoch() THEN 'In review' ELSE 'Waiting' END AS state FROM reviews ORDER BY rowid DESC`).all().map(row=>({...row,state:row.state,result:row.result,candidates:db.prepare('SELECT issue FROM checks WHERE id=?').all(row.id).map(x=>x.issue)}))
 }
 function claim(id?:string){
   return db.prepare(`UPDATE reviews SET lease=?,expires=unixepoch()+900 WHERE id=(SELECT id FROM reviews WHERE result IS NULL AND coalesce(expires,0)<=unixepoch() AND (? IS NULL OR id=?) ORDER BY rowid LIMIT 1) RETURNING id,page,quote,note,lease,expires`).get(randomUUID(),id??null,id??null)??null
 }
 function release(lease:string){
   if(typeof lease!=='string'||!db.prepare('UPDATE reviews SET lease=NULL,expires=NULL WHERE lease=? AND expires>unixepoch() AND result IS NULL').run(lease).changes)throw Error('Invalid or expired lease')
   return {released:true}
 }
 function finish(lease:string,result:string){
   if(typeof lease!=='string'||typeof result!=='string'||!result.trim()||result.length>4000)throw Error('Expected lease and short review')
   if(!db.prepare('UPDATE reviews SET result=?,lease=NULL,expires=NULL WHERE lease=? AND expires>unixepoch()').run(result,lease).changes)throw Error('Invalid or expired lease')
   return {saved:true}
 }
 const digest=(token:string)=>createHash('sha256').update(token).digest('hex')
 function publicPage(page:string){
   const url=new URL(page)
   if(url.protocol!=='https:'||url.origin+url.pathname!==page||page.length>1000)throw Error('Expected a clean HTTPS page')
   return page
 }
 function invite(page:string,minutes=60){
   if(!Number.isInteger(minutes)||minutes<1||minutes>1440)throw Error('Choose 1 to 1440 minutes')
   const token=randomBytes(32).toString('hex'),id=randomUUID()
   db.exec('DELETE FROM invitations WHERE expires<=unixepoch()')
   db.prepare('INSERT INTO invitations VALUES(?,?,?,unixepoch()+?)').run(digest(token),id,publicPage(page),minutes*60)
   return {token,id}
 }
 function revoke(id:string){
   return {revoked:db.prepare('DELETE FROM invitations WHERE id=?').run(id).changes}
 }
 function access(token:string,anonymousPage?:string){
   if(token===''&&anonymousPage)return {page:publicPage(anonymousPage),id:null}
   if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))throw Error('Invalid invitation')
   const row=db.prepare('SELECT page,id FROM invitations WHERE digest=? AND expires>unixepoch()').get(digest(token))
   if(!row)throw Error('Invalid invitation')
   return {page:String(row.page),id:String(row.id)}
 }
 function feedback(token:string,entry:Entry,anonymousPage?:string){
   db.exec('BEGIN IMMEDIATE')
   try{
     const {page,id}=access(token,anonymousPage)
     const channel=id?'guest':'anonymous'
     if(entry.page!==page||id&&entry.id!==id)throw Error('Wrong scope')
     const known=db.prepare('SELECT channel FROM feedback WHERE id=?').get(entry.id)
     if(known&&known.channel!==channel)throw Error('Wrong channel')
     if(!known&&!id&&db.prepare("SELECT 1 FROM feedback WHERE channel='anonymous' AND created>unixepoch()-3600 LIMIT 1 OFFSET 19").get())throw Error('Hourly limit')
     const {added}=insert(entry,true)
     if(!added&&!known)throw Error('Receipt unavailable')
     if(added)db.prepare('INSERT INTO feedback VALUES(?,?,unixepoch())').run(entry.id,channel)
     db.exec('COMMIT')
     return {receipt:entry.id}
   }catch(error){db.exec('ROLLBACK');throw error}
 }
 return {add,list,claim,release,finish,invite,revoke,access,feedback,close:()=>db.close()}
}
