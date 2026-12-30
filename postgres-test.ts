// Executes just the queue tests against an ephemeral, password-protected loopback cluster.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync,readFileSync,existsSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {createServer} from 'node:net'
import {once} from 'node:events'
const bin=resolve(process.argv[2]||'private/pg-test/node_modules/@embedded-postgres/windows-x64/native/bin')
const exe=(name:string)=>join(bin,name+(process.platform==='win32'?'.exe':''))
const probe=createServer().listen(0,'127.0.0.1')
await once(probe,'listening')
const address=probe.address()
if(!address||typeof address==='string')throw Error('Missing loopback address')
const port=address.port
await new Promise<void>(done=>probe.close(()=>done()))
const dir=mkdtempSync(join(tmpdir(),'proof-pg-'))
const password=crypto.randomUUID()
const pass=join(dir,'password'),data=join(dir,'data'),log=join(dir,'log')
const ctl=(...args:string[])=>execFileSync(exe('pg_ctl'),['-D',data,'-w',...args],{windowsHide:true,stdio:'ignore'})
try{
 writeFileSync(pass,password+'\n',{mode:0o600})
 execFileSync(exe('initdb'),['-D',data,'-U','proof','--pwfile='+pass,'-A','scram-sha-256','--locale=C','-E','UTF8'],{windowsHide:true,stdio:'ignore'})
 ctl('-l',log,'-o','-h 127.0.0.1 -p '+port+(process.platform==='win32'?'':' -k '+dir),'start')
 execFileSync(process.execPath,['--test','queue.test.ts'],{stdio:'inherit',env:{...process.env,
   PROOF_TEST_POSTGRES:`postgresql://proof:${password}@127.0.0.1:${port}/postgres`}})
}catch(error){
 if(existsSync(log))console.error(readFileSync(log,'utf8'))
 throw error
}finally{
 if(existsSync(join(data,'postmaster.pid')))ctl('-m','fast','stop')
 rmSync(dir,{recursive:true,force:true,maxRetries:4})
}
