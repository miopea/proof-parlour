// Rasterize the existing brand tile at Chrome's supported display sizes.
import {chromium} from 'playwright'
import {readFileSync,writeFileSync} from 'node:fs'
const source=readFileSync('extension/assets/percy-curious-icon.svg').toString('base64')
const browser=await chromium.launch({channel:'chromium'})
try{
 const page=await browser.newPage()
 for(const size of [16,20,24,32,40,48,64,128]){
   const png=await page.evaluate(async({source,size})=>{
     const tile=new Image()
     tile.src='data:image/svg+xml;base64,'+source
     await tile.decode()
     const canvas=document.createElement('canvas')
     canvas.width=canvas.height=size
     const ctx=canvas.getContext('2d')!
     ctx.imageSmoothingQuality='high'
     ctx.drawImage(tile,0,0,size,size)
     return canvas.toDataURL('image/png').split(',')[1]
   },{source,size})
   writeFileSync('extension/percy-'+size+'.png',Buffer.from(png,'base64'))
 }
}finally{await browser.close()}
