import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
const source=readFileSync('extension/capture.js','utf8')
test('preview handoff is bound to the intended tab, origin, frame and path for one use',async()=>{
 const listeners:Record<string,Function>={}
 const event=(key:string)=>({addListener:(fn:Function)=>{listeners[key]=fn}})
 const popup='chrome-extension://fixture/capture.html'
 let now=1000
 const context={URL,Date:{now:()=>now},setTimeout:()=>{},chrome:{
   runtime:{getURL:()=>popup,id:'fixture',onMessage:event('open'),onMessageExternal:event('read')},
   tabs:{onRemoved:event('close'),create:async()=>({id:42}),update:async()=>{}}
 }}
 runInNewContext(readFileSync('extension/handoff.js','utf8'),context)
 const entry={quote:'Public excerpt'}
 const open=(target:string)=>new Promise(resolve=>listeners.open({target,entry},{url:popup},resolve))
 const origin='http://127.0.0.1:4377'
 const read=(override={})=>{
   let result
   listeners.read('preview',{origin,url:origin+'/capture',tab:{id:42},frameId:0,...override},(value:unknown)=>{result=value})
   return result
 }
 assert.equal(listeners.open({target:'local',entry},{url:origin},assert.fail),undefined)
 assert.equal(await open('local'),true)
 for(const bad of [{tab:{id:7}},{frameId:3},{origin:'http://127.0.0.1:4378'},{url:origin+'/elsewhere'}])
   assert.equal(read(bad),undefined)
 assert.equal(read(),entry)
 assert.equal(read(),undefined)
 await open('local')
 listeners.close(42)
 assert.equal(read(),undefined)
 await open('local')
 now+=30000
 assert.equal(read(),undefined)
 assert.equal(listeners.open({target:'staff',entry},{url:popup},assert.fail),undefined)
 await open('local')
 assert.equal(read({url:origin+'/elsewhere'}),undefined)
 assert.equal(read({origin:'https://example.org',url:'https://example.org/capture'}),undefined)
 assert.equal(read({url:origin+'/'}),entry)
})
async function preview(blocked:boolean,quote='Read the the book.',designMode='off'){
 const fields:any={'#status':{},'#page':{},'#quote':{},'button':{disabled:true},form:{}}
 fields['form button']=fields.button
 const context:any={
  document:{designMode,querySelector:(key:string)=>fields[key],querySelectorAll:()=>[{}]},
  location:new URL('chrome-extension://preview/capture.html'),
  crypto,chrome:{tabs:{query:async()=>[{id:7}]},scripting:{executeScript:async({func}:any)=>{
   context.location=new URL('https://example.org/book?id=private#name')
   return [{result:func()}]
  }}},
  getSelection:()=>({rangeCount:1,getRangeAt:()=>({commonAncestorContainer:{getRootNode:()=>context.document},intersectsNode:()=>blocked}),toString:()=>quote})
 }
 runInNewContext(source,context)
 await new Promise(resolve=>setImmediate(resolve))
 return fields
}
test('popup shows public text without query or fragment',async()=>{
 const x=await preview(false)
 assert.equal(x.button.disabled,false);assert.equal(x['#page'].value,'https://example.org/book')
 assert.equal(x['#quote'].value,'Read the the book.')
})
test('long passages require a new selection and do not expose a partial draft',async()=>{
 const exact=await preview(false,'x'.repeat(3000))
 assert.equal(exact['#quote'].value.length,3000)
 const over=await preview(false,'x'.repeat(2999)+'📖')
 assert.equal(over.button.disabled,true)
 assert.equal(over['#quote'].value,undefined)
 assert.match(over['#status'].textContent,/shorter passage/)
})
test('document editing mode prevents capture without a field marker',async()=>{
 const x=await preview(false,'Draft in editor','on')
 assert.equal(x.button.disabled,true)
 assert.equal(x['#quote'].value,undefined)
})
test('selection intersecting a marked field stays blocked',async()=>{
 const x=await preview(true)
 assert.equal(x.button.disabled,true);assert.equal(x['#quote'].value,undefined)
})
