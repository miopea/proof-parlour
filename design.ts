import {createHash} from 'node:crypto'
import {lstatSync,readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import type {Page} from 'playwright'
import {z} from 'zod'

export const design=z.strictObject({
 route:z.string().max(512),viewport:z.enum(['phone','tablet','desktop']),
 sha256:z.hash('sha256'),maxChangedPercent:z.number().min(0).max(100)
})
const directory=process.env.PROOF_DESIGN_DIR||'private/designs'
const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
function dimensions(bytes:Buffer){
 if(bytes.length<33||bytes.length>8*1024*1024||bytes.subarray(0,16).toString('hex')!=='89504e470d0a1a0a0000000d49484452')
   throw Error('Expected a PNG up to 8 MiB')
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20)
 if(!width||!height||width>1600||height>1024)throw Error('Expected a viewport PNG up to 1600 by 1024')
 return {width,height}
}
function read(file:string){
 const stat=lstatSync(file)
 if(!stat.isFile()||stat.size>8*1024*1024)throw Error('Expected a bounded PNG file')
 return readFileSync(file)
}
export function registerDesign(file:string){
 const bytes=read(file),sha256=digest(bytes)
 const size=dimensions(bytes)
 mkdirSync(directory,{recursive:true,mode:0o700})
 const path=join(directory,sha256+'.png')
 try{writeFileSync(path,bytes,{flag:'wx',mode:0o600})}
 catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST'||digest(read(path))!==sha256)throw e}
 return {sha256,...size}
}
export function designFile(sha256:string):Buffer{
 return read(join(directory,z.hash('sha256').parse(sha256)+'.png'))
}
export function verifiedDesign(bytes:Buffer,sha256:string,width:number,height:number){
 const size=dimensions(bytes)
 if(size.width!==width||size.height!==height||digest(bytes)!==sha256)throw Error('Design dimensions or digest changed')
 return bytes
}

// Decode off-screen. Do not expose the supplied design to the publication document.
export async function compareDesign(page:Page,approved:Buffer){
 const actual=await page.screenshot({type:'png',animations:'disabled',caret:'hide',scale:'css'})
 const blank=await page.context().newPage()
 try{
   return await blank.evaluate(async ([left,right])=>{
     async function pixels(input:string){
       const bytes=Uint8Array.from(atob(input),c=>c.charCodeAt(0))
       const image=await createImageBitmap(new Blob([bytes],{type:'image/png'}))
       const canvas=document.createElement('canvas')
       canvas.width=image.width
       canvas.height=image.height
       const ctx=canvas.getContext('2d')!
       ctx.fillStyle='white'
       ctx.fillRect(0,0,image.width,image.height)
       ctx.drawImage(image,0,0)
       image.close()
       return ctx.getImageData(0,0,canvas.width,canvas.height).data
     }
     const a=await pixels(left),b=await pixels(right)
     if(a.length!==b.length)throw Error('Screenshot size mismatch')
     let changed=0
     for(let i=0;i<a.length;i+=4){
       if(Math.abs(a[i]-b[i])>16||Math.abs(a[i+1]-b[i+1])>16||Math.abs(a[i+2]-b[i+2])>16)changed++
     }
     return {changed,total:a.length/4}
   },[approved.toString('base64'),actual.toString('base64')])
 }finally{await blank.close()}
}
