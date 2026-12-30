import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:http'
import {isAbsolute} from 'node:path'
import {createHash} from 'node:crypto'
import {z} from 'zod'
import {verifyWake} from './routing.ts'

const label=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/)
const binding=z.strictObject({org:label,project:label,channel:z.enum(['webhook','switchboard','swarm'])})
type Binding=z.infer<typeof binding>
const timestamp=()=>Math.floor(Date.now()/1000)

// One dedicated database per receiving adapter. No campaign access or provider credentials.
export function wakeInbox(file:string,input:Binding,clock=timestamp){
 const route=binding.parse(input)
 if(!isAbsolute(file))throw Error('Use a private absolute inbox filename')
 const scope=createHash('sha256').update(JSON.stringify(route)).digest('hex')
 const db=new DatabaseSync(file)
 try{
   db.exec(`PRAGMA busy_timeout=5000;
     CREATE TABLE IF NOT EXISTS wake_binding(id INTEGER PRIMARY KEY CHECK(id=1),scope TEXT NOT NULL);
     CREATE TABLE IF NOT EXISTS wake_inbox(event TEXT PRIMARY KEY,received INTEGER NOT NULL,handled INTEGER);`)
   db.prepare('INSERT OR IGNORE INTO wake_binding VALUES(1,?)').run(scope)
   if(!db.prepare('SELECT 1 FROM wake_binding WHERE id=1 AND scope=?').get(scope))throw Error('Inbox belongs to another binding')
 }catch(error){db.close();throw error}
 function pending(){
   return db.prepare('SELECT event,received FROM wake_inbox WHERE handled IS NULL ORDER BY received,rowid LIMIT 100').all()
 }
 function acknowledge(event:string){
   return {added:db.prepare('UPDATE wake_inbox SET handled=? WHERE event=? AND handled IS NULL').run(clock(),z.uuid().parse(event)).changes}
 }
 function receiver(secret:string){
   if(!/^[0-9a-f]{64}$/.test(secret))throw Error('Use a dedicated signing key')
   const key=Buffer.from(secret,'hex')
   const server=createServer({requestTimeout:5000,headersTimeout:5000,maxHeaderSize:4096},async(req,res)=>{
     function end(status:number){
       res.writeHead(status,{'Cache-Control':'no-store','Connection':'close'})
       res.end()
     }
     if(req.url!=='/wake/'+route.channel||req.method!=='POST')return end(404)
     if(req.headers.origin||req.headers.cookie||req.headers.authorization||
        req.headers['content-type']!=='application/json'||req.headers['transfer-encoding']||req.headers['content-encoding'])return end(400)
     const length=Number(req.headers['content-length'])
     if(!Number.isSafeInteger(length)||length<1||length>512)return end(413)
     const signature=/^sha256=([a-f0-9]{64})$/.exec(String(req.headers['x-proof-signature']??''))?.[1]
     if(!signature)return end(403)
     let event:string
     const now=clock()
     try{
       const chunks:Buffer[]=[]
       for await(const chunk of req)chunks.push(chunk)
       const bytes=Buffer.concat(chunks)
       if(bytes.length!==length)return end(400)
       const body=bytes.toString('utf8')
       if(!Buffer.from(body).equals(bytes))return end(400)
       event=verifyWake({body,signature},now,key).event
       if(event!==req.headers['idempotency-key'])return end(403)
     }catch{return end(403)}
     try{
       const result=db.prepare('INSERT INTO wake_inbox(event,received) VALUES(?,?) ON CONFLICT(event) DO NOTHING').run(event,now)
       db.prepare('DELETE FROM wake_inbox WHERE handled IS NOT NULL AND handled<?').run(now-7*86400)
       end(result.changes?202:204)
     }catch{end(503)}
   })
   server.on('close',()=>key.fill(0))
   return server
 }
 return {pending,acknowledge,receiver,close:()=>db.close()}
}

export function inboxCommand(args:string[],env=process.env){
 const [command,id]=args
 if(!['listen','pending','ack'].includes(command)||args.length!==(command==='ack'?2:1))throw Error('Unknown inbox action')
 const store=wakeInbox(env.PROOF_WAKE_INBOX??'',binding.parse({org:env.PROOF_ORG,project:env.PROOF_PROJECT,channel:env.PROOF_WAKE_CHANNEL}))
 if(command==='listen'){
   const port=Number(env.PROOF_WAKE_PORT??4379)
   if(!Number.isInteger(port)||port<1024||port>65535){store.close();throw Error('Invalid port')}
   const server=store.receiver(env.PROOF_WAKE_KEY??'')
   server.once('close',store.close)
   server.on('error',()=>{console.error('Receiver unavailable');process.exitCode=1})
   server.listen(port,'127.0.0.1',()=>console.log('Listening on loopback port '+port+' for '+env.PROOF_WAKE_CHANNEL))
   return
 }
 try{console.log(JSON.stringify(command==='pending'?store.pending():store.acknowledge(id)))}
 finally{store.close()}
}
