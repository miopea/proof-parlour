import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {version} from './version.ts'

const manifest=JSON.parse(readFileSync(new URL('extension/manifest.json',import.meta.url),'utf8'))
if(!/^\d+\.\d+\.\d+$/.test(manifest.version))throw Error('Invalid extension version')
export const captureVersion:string=manifest.version

export const capturePractice=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>The Proof Parlour · Try Capture</title>
<style>
:root{color-scheme:light dark;font:17px/1.55 system-ui;background:#fffaf1;color:#402545}
main{max-width:38rem;margin:6vh auto;padding:0 1rem}h1,h2{line-height:1.2}h1{font: bold 2rem Georgia,serif}h2{font-size:1.1rem}
section{padding:.5rem 1rem;border:2px solid #846195;border-radius:1rem;margin:1rem 0;background:#f4eafa}
section p{font:1.35rem/1.5 Georgia,serif}section:last-of-type{border-style:dashed;background:transparent}
a{color:inherit}a:focus-visible{outline:3px solid currentColor;outline-offset:4px}
@media(prefers-color-scheme:dark){:root{color:#fff9ee;background:#251929}section{background:#412e48;border-color:#d9b6ec}}
</style></head>
<body><main>
<a href="/">Back to The Proof Parlour</a>
<h1>Try Capture ${captureVersion}</h1>
<p>Pin Percy in your browser toolbar. Both examples are invented. Keep this check in the popup and close it without saving or sharing.</p>
<section><h2>1. Select the sentence</h2><p id="sample">Percy found the the missing comma.</p></section>
<p>Click Percy. Check that the preview shows only your selection. Try the screenshot preview and check the crop. Discard it, close the popup and reopen it to check that your note is gone.</p>
<section data-proof-private><h2>2. Try the protected sentence</h2><p id="protected">This sentence belongs in the private notebook.</p></section>
<p>Click Percy again. Capture should exclude this selection and leave the passage empty. If either check fails, stop before using real material.</p>
</main></body></html>`

async function pack(){
 const {zipSync,unzipSync}=await import('fflate')
 const files=['manifest.json','capture.html','capture.js','handoff.js','screenshot.js','assets/percy-curious-icon.svg',
   ...[16,20,24,32,40,48,64,128].map(size=>'percy-'+size+'.png')]
 const source=Object.fromEntries(files.sort().map(file=>{
   const path=new URL('extension/'+file,import.meta.url)
   return [file,file.endsWith('.png')?readFileSync(path):Buffer.from(readFileSync(path,'utf8').replaceAll('\r\n','\n'))]
 }))
 const zip=zipSync(source,{level:9,mtime:new Date(2000,0,1)})
 const contents=unzipSync(zip)
 if(Object.keys(contents).length!==files.length)throw Error("Unexpected Capture package content")
 for(const file of files)if(!source[file].equals(contents[file]))throw Error('Capture package mismatch')
 return Buffer.from(zip)
}
export const captureZip=version==='development'?await pack():readFileSync(new URL('capture.zip',import.meta.url))
export const captureHash=createHash('sha256').update(captureZip).digest('hex')
if(import.meta.main)writeFileSync('deploy/capture.zip',captureZip,{flag:'wx'})
