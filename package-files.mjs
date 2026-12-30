// The files every installation gets. An explicit list, so nothing private is ever packaged.
import {readFileSync, readdirSync, lstatSync, mkdirSync, copyFileSync, writeFileSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {skills} from './workers/methods.mjs'

process.chdir(dirname(fileURLToPath(import.meta.url)))
// The portable distribution shares the runner's explicit file allowlist.
export const files=readFileSync('.dockerignore','utf8').split(/\r?\n/).filter(s=>/^![\w.-]+\.(ts|html|json)$/.test(s)).map(s=>s.slice(1))
const portraits=readdirSync('extension/assets').filter(n=>/^percy-[a-z-]+\.svg$/.test(n))
if(portraits.length!==12)throw Error('Check portrait assets')
files.push('README.md','LICENSE','NOTICE','CONTRIBUTING.md','INTEGRATIONS.md','SECURITY.md','docs/screenshots/studio.png','docs/screenshots/coverage.png','docs/screenshots/export.png','docs/screenshots/connections.png','THIRD-PARTY.md','docs/screenshots/review-footer.png','workers/README.md','GUIDE.md','PRIVACY.md','PRODUCT.md','DISTRIBUTION.md','install-local.mjs','local-cli.mjs','manage.mjs','.agents/skills/proof-interview/SKILL.md',...portraits.map(n=>'extension/assets/'+n))
files.push('workers/methods.mjs',...Object.values(skills).map(n=>'.agents/skills/'+n+'/SKILL.md'))
files.push('workers/link-check.mjs','workers/triage.mjs','workers/recovery.mjs','workers/quality.mjs','workers/signals.mjs','workers/swarm.mjs','workers/playwright-review.mjs','workers/activity.mjs','workers/capture-check.mjs','workers/marsh.mjs','workers/coverage.sql','workers/connections.mjs','workers/problem.mjs','workers/publishing.mjs','workers/catalog.mjs','workers/reporting.mjs','workers/staff.mjs','workers/explore.mjs','workers/visitor.mjs','workers/browser-runtime.mjs','workers/media-probe.mjs','workers/doctor.mjs','workers/collect.mjs','workers/adapter.mjs','workers/staff-profiles.mjs','workers/policy.mjs','workers/integrations.mjs','workers/integration-status.mjs','workers/protected-review.mjs','workers/destinations.mjs','LICENSE','NOTICE','INTEGRATIONS.md','SECURITY.md','CONTRIBUTING.md','web/dist/index.html','web/dist/assets/app.js','web/dist/assets/app.css')
// Fail here, not in someone's installation, when a packaged file needs one that is not listed.
for(const file of files.filter(f=>/^[^/]+\.(ts|mjs)$|^workers\/.+\.mjs$/.test(f)))
 for(const [,path] of readFileSync(file,'utf8').matchAll(/(?:^import\s*|\bfrom\s*|\bimport\(\s*)['"](\.{1,2}\/[^'"]+)['"]/gm)){
   const needed=join(dirname(file),path).replaceAll('\\','/')
   if(!files.includes(needed))throw Error(file+' needs '+needed+'. Add it to package-files.mjs.')
 }
// Copy the listed files and write the package files without developer dependencies.
export function stageFiles(root){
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
}
