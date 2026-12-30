import assert from 'node:assert/strict'

export function fixtureBlob(){
 let bytes:string|undefined
 const methods:string[]=[]
 const store:import('./evidence.ts').BlobStore=async(path,method,payload)=>{
   assert.match(path,/^proofparlour\/[a-f0-9]{64}\/[a-f0-9-]{36}\.json$/)
   methods.push(method)
   if(method==='PUT'){
     if(bytes)return new Response(null,{status:412})
     assert.ok(payload)
     assert.doesNotMatch(payload,/https?:|Example evidence|private text|passage|missing-title/)
     bytes=payload
     return new Response(null,{status:201})
   }
   if(!bytes)return new Response(null,{status:404})
   if(method==='DELETE'){
     assert.equal(payload,'"test-version"')
     bytes=undefined
     return new Response(null,{status:202})
   }
   return new Response(bytes,{headers:{'content-length':String(Buffer.byteLength(bytes)),etag:'"test-version"'}})
 }
 return {store,methods,alter(){bytes=bytes?.replace(/[a-f]/,'!')}}
}
