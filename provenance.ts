import {readFileSync,readdirSync,writeFileSync,mkdirSync} from 'node:fs'
import {createHash} from 'node:crypto'

const read=(path:string)=>readFileSync(path,'utf8')
const pkg=JSON.parse(read('package.json'))
const lock=JSON.parse(read('package-lock.json'))
const manifest=JSON.parse(read('extension/manifest.json'))
const files=['extension/capture.html','studio.html','brand/BRAND.md','brand/CHARACTER.md']
const errors:string[]=[]
if(pkg.private!==true||pkg.name!=='the-proof-parlour'||pkg.bin?.proofparlour!=='proofparlour.ts')errors.push('package identity')
if(!manifest.name.startsWith('The Proof Parlour')||JSON.stringify([...manifest.permissions].sort())!=='["activeTab","scripting"]'||manifest.host_permissions)errors.push('capture identity or permissions')
if(manifest.manifest_version!==3||manifest.optional_permissions||manifest.optional_host_permissions||
   manifest.content_scripts||manifest.web_accessible_resources||manifest.background?.service_worker!=='handoff.js'||
   manifest.action?.default_popup!=='capture.html'||!/^\d+\.\d+\.\d+$/.test(manifest.version)||
   JSON.stringify(manifest.externally_connectable)!==JSON.stringify({matches:['http://127.0.0.1/*']}))
 errors.push('capture access or pairing')
for(const file of files){
 const body=read(file)
 if(!body.includes('The Proof Parlour')||/proofwright|proof lab/i.test(body))errors.push('name in '+file)
}
const assets=readdirSync('extension/assets').filter(file=>file.endsWith('.svg')).sort().map(file=>{
 const svg=read('extension/assets/'+file)
 if(!/^percy-(curious|sleepy|aha|delighted|focused|skeptical)(-icon)?\.svg$/.test(file)||
   /<script|<foreignObject|\son\w+\s*=|href\s*=\s*["'](?!#)|url\((?!#)/i.test(svg))errors.push('inspect '+file)
 return {file,sha256:createHash('sha256').update(svg).digest('hex')}
})
if(assets.length!==12)errors.push('portrait inventory')
const icons=[16,20,24,32,40,48,64,128].map(size=>{
 const file='percy-'+size+'.png'
 const bytes=readFileSync('extension/'+file)
 if(bytes.length<33||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||
   bytes.readUInt32BE(16)!==size||bytes.readUInt32BE(20)!==size||
   (size<128&&manifest.action?.default_icon?.[size]!==file)||
   ([16,32,48,64,128].includes(size)&&manifest.icons?.[size]!==file))errors.push('icon '+file)
 return {file,source:'percy-curious-icon.svg',sha256:createHash('sha256').update(bytes).digest('hex')}
})
const licenses:Record<string,number>={}
const dependencies=Object.keys(lock.packages).filter(Boolean).sort().map(path=>{
 const {version,license,integrity,dev,optional}=lock.packages[path]
 if(!license||!integrity)errors.push('missing metadata '+path)
 licenses[license]=(licenses[license]||0)+1
 return {path,version,license,integrity,development:!!dev,optional:!!optional}
})
const result={name:pkg.name,private:pkg.private,licenses,dependencies,assets,icons,errors}
if(process.argv.includes('--json'))console.log(JSON.stringify(result,null,2))
else console.log(JSON.stringify({packages:dependencies.length,licenses,assets:assets.length,icons:icons.length,errors}))
if(errors.length)process.exitCode=1
else if(process.argv.includes('--extension')){
 const {captureZip:bytes,captureHash:sha256}=await import('./capture-package.ts')
 const {unzipSync}=await import('fflate')
 const included=Object.keys(unzipSync(bytes))
 mkdirSync('private',{recursive:true})
 const path='private/proofparlour-capture-'+manifest.version+'-'+sha256.slice(0,12)+'.zip'
 try{writeFileSync(path,bytes,{flag:'wx'})}catch(error){
   if((error as NodeJS.ErrnoException).code!=='EEXIST'||!readFileSync(path).equals(bytes))throw error
 }
 console.log(JSON.stringify({path,sha256,files:included.length}))
}
