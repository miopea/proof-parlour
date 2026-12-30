// Only synthetic data. Each CLI invocation uses a new process or container.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomUUID} from 'node:crypto'

const container=process.argv[2]==='--compose'
assert.deepEqual(process.argv.slice(2),container?['--compose']:[])
const dir=container?'/data':mkdtempSync(join(tmpdir(),'parlour-recovery-'))
const project='parlour-'+randomUUID()
const compose=(...args)=>execFileSync('docker',['compose','-f','compose.yaml','-p',project,...args],
 {encoding:'utf8',stdio:['ignore','pipe','inherit'],timeout:900000})
const cli=(database,...args)=>{
 const path=join(dir,database+'.sqlite')
 const output=container?compose('run','--rm','-T','-e','PROOF_DB='+path,'runner',...args):
   execFileSync(process.execPath,['work.ts',...args],{encoding:'utf8',timeout:120000,env:{...process.env,PROOF_DB:path,PROOF_EVIDENCE_DIR:join(dir,'evidence')}})
 return JSON.parse(output)
}
try{
 let id
 if(container){
   const config=JSON.parse(compose('config','--format','json')).services.runner
   assert.equal(config.network_mode,'none')
   assert.equal(config.ports?.length??0,0)
   assert.deepEqual(config.volumes.map(v=>[v.type,v.target]),[['volume','/data']])
   compose('build','runner')
   // Inspect installed browsers without starting a browser away from the test host.
   const seed=`
    import {accessSync,constants} from 'node:fs'
    import {chromium,firefox,webkit} from 'playwright'
    import {connect,migrate} from './database.ts'
    import {local} from './queue.ts'
    import {campaign} from './fixtures.ts'
    import './campaign.ts'
    import './publication.ts'
    if(process.getuid()===0)throw Error('Expected unprivileged user')
    for(const engine of [chromium,firefox,webkit])accessSync(engine.executablePath(),constants.X_OK)
    const db=await connect(process.env.PROOF_DB)
    await migrate(db)
    console.log(JSON.stringify(await local(db,'local').save({
      id:crypto.randomUUID(),started:new Date(),engine:'fixture',node:process.version,
      config:{...campaign,revision:0,retention:'local database'},sourceHashes:[],
      coverage:{documents:0,apiChecks:0,submissions:0,reviewed:0},inventory:[],journeys:[],api:[],
      findings:[{rule:'missing-title',evidence:'Synthetic missing title',locations:[]}]
    })))
    await db.close()`
   id=JSON.parse(compose('run','--rm','-T','--entrypoint','node','runner','--input-type=module','-e',seed)).id
 }else id=cli('campaign','run').id
 assert.ok(id)
 const run=(...args)=>cli('campaign',...args)
 assert.equal(run('history')[0].run_id,id)
 const {lease,item}=run('claim',id)
 assert.ok(lease)
 assert.equal(run('claim_item',id,String(item)),null)
 run('finish',lease,'confirmed','Synthetic review')
 const receipt=run('record',id,String(item))
 assert.equal(receipt.added,1)
 const evidence=run('files','save',id,'1')
 assert.match(evidence.sha256,/^[a-f0-9]{64}$/)
 const file=join(dir,'restore.json')
 assert.equal(run('backup',file).saved,1)
 const preview=cli('unused','verify-archive',file)
 assert.equal(preview.decisions,1)
 assert.equal(preview.receipts,1)
 assert.match(preview.sha256,/^[a-f0-9]{64}$/)
 assert.equal(cli('restored','restore',file,preview.sha256).restored,1)
 const verified=cli('restored','files','verify',evidence.key,evidence.sha256)
 assert.equal(verified.run,id)
 assert.equal(verified.verified,true)
 const recovered=cli('restored','read',id)
 assert.equal(recovered.jobs[item].outcome,'confirmed')
 assert.equal(recovered.report.coverage.submissions,0)
 assert.deepEqual(cli('restored','record',id,String(item)),{receipt:receipt.receipt,added:0})
 if(!container)assert.equal(recovered.jobs.length,9)
 console.log(JSON.stringify({mode:container?'compose':'node',findings:recovered.jobs.length,reviewRecovered:true,evidenceVerified:true,duplicateReceipts:0}))
}finally{
 if(container)compose('down','--volumes')
 else rmSync(dir,{recursive:true,force:true})
}
