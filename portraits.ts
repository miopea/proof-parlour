import {readFileSync} from 'node:fs'
import type {ServerResponse} from 'node:http'

const portraits=new Map<string,Buffer>()
for(const expression of ['curious','focused','aha','skeptical','sleepy','delighted']){
 for(const variant of ['','-icon']){
   const path='/assets/percy-'+expression+variant+'.svg'
   try{portraits.set(path,readFileSync(new URL('./extension'+path,import.meta.url)))}
   catch{ /* Missing artwork must never prevent reviews. */ }
 }
}

export function portrait(path:string,res:ServerResponse){
 if(!path.startsWith('/assets/'))return false
 const image=portraits.get(path)
 res.writeHead(image?200:404,{'Content-Type':'image/svg+xml','X-Content-Type-Options':'nosniff',
   'Content-Security-Policy':"default-src 'none'; sandbox"})
 res.end(image)
 return true
}
