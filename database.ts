import {DatabaseSync} from 'node:sqlite'

type Row=Record<string,any>
type Query=(sql:string,...values:(string|number|null)[])=>Promise<Row[]>
export type Database={query:Query,close:()=>Promise<void>,now:string,lock:string,serial:string}

// Each handle owns a single connection. All values use numbered parameters.
export async function connect(target:string):Promise<Database>{
 if(/^postgres(ql)?:\/\//.test(target)){
   const {Client}=await import('pg')
   const client=new Client({connectionString:target,connectionTimeoutMillis:5000})
   await client.connect()
   return {
     query:async(sql,...values)=>(await client.query(sql,values)).rows,
     close:()=>client.end(),now:'floor(extract(epoch from clock_timestamp()))::bigint',
     lock:' FOR UPDATE SKIP LOCKED',serial:'BIGSERIAL PRIMARY KEY'
   }
 }
 const db=new DatabaseSync(target)
 db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON')
 return {
   query:async(sql,...values)=>db.prepare(sql).all(Object.fromEntries(values.map((v,i)=>['$'+(i+1),v]))),
   close:async()=>db.close(),now:'unixepoch()',lock:'',serial:'INTEGER PRIMARY KEY'
 }
}

// Ephemeral local activity only. No evidence or credentials are written here.
export async function localActivity(db:Database){
 const [row]=await db.query("SELECT id,kind,unixepoch()-started AS elapsed FROM local_activity WHERE expires>unixepoch() ORDER BY started DESC LIMIT 1")
 return row?{id:row.id,kind:row.kind,elapsed:row.elapsed,state:'running',source:'cli'}:undefined
}

export async function trackLocal<T>(db:Database,kind:'publication'|'sample'|'replay',task:(id:ReturnType<typeof crypto.randomUUID>)=>Promise<T>){
 const id=crypto.randomUUID()
 await db.query('DELETE FROM local_activity WHERE expires<=unixepoch()')
 await db.query('INSERT INTO local_activity VALUES($1,$2,unixepoch(),unixepoch()+30)',id,kind)
 const timer=setInterval(()=>{void db.query('UPDATE local_activity SET expires=unixepoch()+30 WHERE id=$1',id).catch(()=>{})},5000)
 try{return await task(id)}
 finally{
   clearInterval(timer)
   await db.query('DELETE FROM local_activity WHERE id=$1',id)
 }
}

export async function migrate(db:Database){
 if(!db.lock)await db.query('CREATE TABLE IF NOT EXISTS local_activity(id TEXT PRIMARY KEY,kind TEXT NOT NULL,started INTEGER NOT NULL,expires INTEGER NOT NULL)')
 const q=db.query
 await q(`CREATE TABLE IF NOT EXISTS schedules(
   org TEXT NOT NULL,project TEXT NOT NULL,id TEXT NOT NULL,revision TEXT NOT NULL,
   due BIGINT NOT NULL,interval_seconds INTEGER NOT NULL,remaining INTEGER NOT NULL,
   author TEXT NOT NULL,created BIGINT NOT NULL,PRIMARY KEY(org,project))`)
 await q(`CREATE TABLE IF NOT EXISTS issue_events(
   seq ${db.serial},org TEXT NOT NULL,project TEXT NOT NULL,run_id TEXT NOT NULL,item INTEGER NOT NULL,
   fingerprint TEXT NOT NULL,author TEXT NOT NULL,operation TEXT NOT NULL,value TEXT NOT NULL,created BIGINT NOT NULL)`)
 await q('CREATE INDEX IF NOT EXISTS issue_scope ON issue_events(org,project,run_id,item,seq)')
 await q('CREATE INDEX IF NOT EXISTS issue_history ON issue_events(org,project,fingerprint,seq)')
 await q(`CREATE TABLE IF NOT EXISTS requests(
   org TEXT NOT NULL, project TEXT NOT NULL, id TEXT NOT NULL, revision TEXT NOT NULL,
   lease TEXT, expires BIGINT, attempts INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project))`)
 await q(`CREATE TABLE IF NOT EXISTS campaign_settings(
   org TEXT NOT NULL, project TEXT NOT NULL, revision INTEGER NOT NULL, settings TEXT NOT NULL,
   author TEXT NOT NULL, updated BIGINT NOT NULL, PRIMARY KEY(org,project,revision))`)
 await q(`CREATE TABLE IF NOT EXISTS memberships(
   digest TEXT PRIMARY KEY, org TEXT NOT NULL, project TEXT NOT NULL, reviewer TEXT NOT NULL,
   role TEXT NOT NULL CHECK(role IN ('operator','reviewer')))`)
 await q(`CREATE TABLE IF NOT EXISTS runs(
   seq ${db.serial}, org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL,
   campaign TEXT NOT NULL, started TEXT NOT NULL, report TEXT NOT NULL,
   UNIQUE(org,project,run_id))`)
 await q(`CREATE TABLE IF NOT EXISTS jobs(
   org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL, item INTEGER NOT NULL,
   stage TEXT NOT NULL DEFAULT 'finding-review', priority INTEGER NOT NULL DEFAULT 0,
   attempts INTEGER NOT NULL DEFAULT 0, lease TEXT, expires BIGINT, holder TEXT,
   checkpoint TEXT, outcome TEXT, result TEXT, completed BIGINT, reviewer TEXT,
   stale INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project,run_id,item),
   FOREIGN KEY(org,project,run_id) REFERENCES runs(org,project,run_id))`)
 await q('CREATE INDEX IF NOT EXISTS ready_jobs ON jobs(org,project,stale,priority DESC,expires) WHERE outcome IS NULL')
 await q(`CREATE TABLE IF NOT EXISTS wakes(
   org TEXT NOT NULL, project TEXT NOT NULL, run_id TEXT NOT NULL, event TEXT NOT NULL UNIQUE,
   due BIGINT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, delivered INTEGER NOT NULL DEFAULT 0,
   PRIMARY KEY(org,project,run_id),
   FOREIGN KEY(org,project,run_id) REFERENCES runs(org,project,run_id))`)
 await q(`CREATE TABLE IF NOT EXISTS local_reports(
   org TEXT NOT NULL, project TEXT NOT NULL, fingerprint TEXT NOT NULL, receipt TEXT NOT NULL,
   run_id TEXT NOT NULL, item INTEGER NOT NULL, recorded BIGINT NOT NULL,
   PRIMARY KEY(org,project,fingerprint),
   FOREIGN KEY(org,project,run_id,item) REFERENCES jobs(org,project,run_id,item))`)
}
