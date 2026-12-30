import {readFileSync, readdirSync, mkdirSync, lstatSync, writeFileSync, copyFileSync, mkdtempSync, rmSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'

process.chdir(dirname(fileURLToPath(import.meta.url)))
// The portable distribution shares the runner's explicit file allowlist.
const files=readFileSync('.dockerignore','utf8').split(/\r?\n/).filter(s=>/^![\w.-]+\.(ts|html|json)$/.test(s)).map(s=>s.slice(1))
const portraits=readdirSync('extension/assets').filter(n=>/^percy-[a-z-]+\.svg$/.test(n))
if(portraits.length!==12)throw Error('Check portrait assets')
files.push('README.md','docs/screenshots/studio.png','docs/screenshots/coverage.png','docs/screenshots/export.png','THIRD-PARTY.md','docs/screenshots/review-footer.png','workers/README.md','GUIDE.md','PRIVACY.md','PRODUCT.md','DISTRIBUTION.md','install-local.mjs','local-cli.mjs','.agents/skills/proof-interview/SKILL.md',...portraits.map(n=>'extension/assets/'+n))
import {skills} from './workers/methods.mjs'
files.push('workers/methods.mjs',...Object.values(skills).map(n=>'.agents/skills/'+n+'/SKILL.md'))
files.push('workers/link-check.mjs','workers/triage.mjs','workers/recovery.mjs','workers/quality.mjs','workers/signals.mjs','workers/swarm.mjs','workers/playwright-review.mjs','workers/activity.mjs','workers/capture-check.mjs','workers/marsh.mjs','workers/coverage.sql','workers/connections.mjs','workers/problem.mjs','workers/publishing.mjs','workers/catalog.mjs','workers/reporting.mjs','workers/staff.mjs','workers/explore.mjs','workers/visitor.mjs','workers/browser-runtime.mjs','workers/media-probe.mjs','workers/doctor.mjs','workers/collect.mjs','workers/adapter.mjs','workers/staff-profiles.mjs','workers/policy.mjs','workers/protected-review.mjs','workers/destinations.mjs','LICENSE','NOTICE','INTEGRATIONS.md','SECURITY.md','CONTRIBUTING.md','web/dist/index.html','web/dist/assets/app.js','web/dist/assets/app.css')
// Fail here, not in someone's installation, when a packaged file needs one that is not listed.
for(const file of files.filter(f=>/^[^/]+\.(ts|mjs)$|^workers\/.+\.mjs$/.test(f)))
 for(const [,path] of readFileSync(file,'utf8').matchAll(/(?:^import\s*|\bfrom\s*|\bimport\(\s*)['"](\.{1,2}\/[^'"]+)['"]/gm)){
   const needed=join(dirname(file),path).replaceAll('\\','/')
   if(!files.includes(needed))throw Error(file+' needs '+needed+'. Add it to package-local.mjs.')
 }
mkdirSync('dist',{recursive:true})
const stage=mkdtempSync('dist/stage-')
try{
 const root=join(stage,'proofparlour')
 for(const file of files){
   if(!lstatSync(file).isFile())throw Error('Unexpected file type: '+file)
   mkdirSync(dirname(join(root,file)),{recursive:true})
   copyFileSync(file,join(root,file))
 }
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 const lock=JSON.parse(readFileSync('package-lock.json','utf8'))
 for(const target of [pkg,lock.packages['']]){
   target.dependencies.playwright=target.devDependencies.playwright
   delete target.devDependencies
   delete target.bin
 }
 for(const [name,item] of Object.entries(lock.packages)){
   if(['node_modules/playwright','node_modules/playwright-core'].includes(name))delete item.dev
   else if(item.dev)delete lock.packages[name]
 }
 pkg.scripts={studio:'./proofparlour studio'}
 for(const [file,obj] of [['package.json',pkg],['package-lock.json',lock]])writeFileSync(join(root,file),JSON.stringify(obj,null,2)+'\n')
 copyFileSync('target/release/proofparlour',join(root,'proofparlour'))
 files.push('proofparlour')
 const sha=createHash('sha256')
 for(const file of files.sort())sha.update(file).update(readFileSync(join(root,file)))
 const version='local-'+sha.digest('hex').slice(0,16)
 writeFileSync(join(root,'version.ts'),"export const version='"+version+"'\n")
 writeFileSync(join(root,'runtime-files.json'),JSON.stringify(files))
 const archive='proofparlour.tar.gz'
 execFileSync('tar',['-czf',join('dist',archive),'-C',stage,'proofparlour'])
 const digest=createHash('sha256').update(readFileSync(join('dist',archive))).digest('hex')
 writeFileSync('dist/'+archive+'.sha256',digest+'  '+archive+'\n')
 console.log(version, 'dist/'+archive, digest)
}finally{rmSync(stage,{recursive:true,force:true})}
