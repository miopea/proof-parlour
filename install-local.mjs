// Per-user Linux / WSL installation. No elevated privileges or background service.
import {rotateLocal} from './manage.mjs'
import {writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {cpSync,mkdirSync,readlinkSync,renameSync,symlinkSync,mkdtempSync,rmSync,readFileSync,chmodSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {version} from './version.ts'

const [major,minor]=process.versions.node.split('.').map(Number)
if(major<24||major===24&&minor<12||process.platform==='win32')throw Error('Use Node 24.12+ on Linux or WSL.')
if(!/^local-[a-f0-9]{16}$/.test(version))throw Error('Run npm run package:local and use the extracted installer.')
process.umask(0o077)
const from=dirname(fileURLToPath(import.meta.url))
const prefix=resolve(process.env.PROOF_PREFIX||join(homedir(),'.local'))
const base=join(prefix,'share/proofparlour')
const bin=join(prefix,'bin/proofparlour')
const current=join(base,'current')
const target=join(current,'proofparlour')
const legacy=join(current,'local-cli.mjs')
function link(file){
 try{return readlinkSync(file)}catch(e){if(e.code!=='ENOENT')throw Error('Existing file at '+file);return ''}
}
const existing=link(bin),prior=link(current)
if(existing&&existing!==target&&existing!==legacy||prior&&!/^release-[\w-]+$/.test(prior))throw Error('Existing installation conflicts with this prefix')
mkdirSync(dirname(bin),{recursive:true})
mkdirSync(base,{recursive:true})
const stage=mkdtempSync(join(base,'release-'))
let activated=false
try{
 // Copy only the packaged runtime, never an adjacent database or .npmrc.
 const allowed=JSON.parse(readFileSync(join(from,'runtime-files.json'),'utf8'))
 for(const file of allowed){
   if(!/^[a-zA-Z0-9_./-]+$/.test(file)||file.startsWith('/')||file.includes('..'))throw Error('Invalid package path')
   cpSync(join(from,file),join(stage,file))
 }
 chmodSync(join(stage,'proofparlour'),0o700)
 const run=(cmd,args)=>execFileSync(cmd,args,{cwd:stage,stdio:'inherit'})
 run('npm',['ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'])
 run(join(stage,'proofparlour'),['--version'])
 run(join(stage,'proofparlour'),['setup'])
 const next=join(base,'.next-'+process.pid)
 symlinkSync(stage.slice(base.length+1),next)
 const launcher=bin+'.next-'+process.pid
 symlinkSync(target,launcher)
 renameSync(next,current)
 activated=true
 renameSync(launcher,bin)
 try {
   writeFileSync(join(stage,'.local-build'),stage.slice(base.length+1),{flag:'wx',mode:0o600})
   rotateLocal(base,prior)
 } catch { console.warn('Installed successfully. Could not rotate old local builds.') }
 console.log('Installed',version,'at',bin)
 console.log('Start with',bin,'studio')
 if(prior)console.log('Previous release retained at',join(base,prior))
}finally{if(!activated)rmSync(stage,{recursive:true,force:true})}
