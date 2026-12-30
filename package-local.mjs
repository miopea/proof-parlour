import {readFileSync, mkdirSync, writeFileSync, copyFileSync, mkdtempSync, rmSync} from 'node:fs'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {files,stageFiles} from './package-files.mjs'
mkdirSync('dist',{recursive:true})
const stage=mkdtempSync('dist/stage-')
try{
 const root=join(stage,'proofparlour')
 stageFiles(root)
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
