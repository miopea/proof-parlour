import {parse} from 'parse5'
import {marked} from 'marked'
import {SaxesParser} from 'saxes'
import {fromBufferPromise} from 'yauzl'
import {text as streamText} from 'node:stream/consumers'

export type Segment={source:string,text:string}
const limit=8*1024*1024

function html(input:string){
 const result:Segment[]=[]
 const doc=parse(input,{sourceCodeLocationInfo:true})
 let current='',line=0
 function flush(){
   if(current.trim())result.push({source:'line '+line,text:current.trim().replace(/\s+/g,' ')})
   current=''
 }
 function walk(node:any){
   if(['script','style','template','noscript','input','textarea','select','svg','head'].includes(node.nodeName)||
     node.attrs?.some((a:any)=>['hidden','data-private','data-proof-private','contenteditable'].includes(a.name))) {
     flush()
     return
   }
   const boundary=/^(p|h[1-6]|li|div|td|th|br|section|main|article|footer|header|blockquote)$/.test(node.nodeName)
   if(boundary)flush()
   if(node.nodeName==='#text'){
     if(!current.trim()&&node.value.trim())line=node.sourceCodeLocation?.startLine||1
     current+=node.value
   }
   for(const child of node.childNodes||[])walk(child)
   if(boundary)flush()
 }
 walk(doc)
 flush()
 return result
}

async function word(bytes:Buffer){
 const zip=await fromBufferPromise(bytes,{lazyEntries:true})
 const result:Segment[]=[]
 let found=false
 try{
   if(zip.entryCount>2000)throw Error('Archive entry limit')
   for await(const entry of zip.eachEntry()){
     if(entry.fileName!=='word/document.xml')continue
     if(found||entry.uncompressedSize>limit||entry.isEncrypted())throw Error('Invalid Word part')
     found=true
     const xml=await streamText(await zip.openReadStreamPromise(entry))
     const parser=new SaxesParser({xmlns:true})
     let paragraph=0,content='',reading=false
     parser.on('doctype',()=>{throw Error('DTD forbidden')})
     parser.on('opentag',tag=>{
       if(tag.uri!=='http://schemas.openxmlformats.org/wordprocessingml/2006/main')return
       if(tag.local==='p'){paragraph++;content=''}
       if(tag.local==='t')reading=true
       if(['br','tab'].includes(tag.local))content+=' '
     })
     parser.on('text',s=>{if(reading)content+=s})
     parser.on('closetag',tag=>{
       if(tag.local==='t')reading=false
       if(tag.local==='p'&&content.trim())result.push({source:'paragraph '+paragraph,text:content.trim()})
     })
     parser.write(xml).close()
   }
   if(!found)throw Error('Missing Word document')
   return result
 }finally{zip.close()}
}

async function pdf(bytes:Buffer){
 const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs')
 const task=getDocument({data:Uint8Array.from(bytes),disableFontFace:true,useSystemFonts:false,
   stopAtErrors:true,verbosity:0,useWorkerFetch:false})
 const result:Segment[]=[]
 try{
   const doc=await task.promise
   if(doc.numPages>100)throw Error('Page limit')
   for(let n=1;n<=doc.numPages;n++){
     const page=await doc.getPage(n)
     const {items}=await page.getTextContent()
     let line=1,value=''
     function flush(){
       if(value.trim())result.push({source:'page '+n+' line '+line,text:value.trim()})
       line++;value=''
     }
     for(const item of items)if('str' in item){
       value+=item.str
       if(item.hasEOL)flush()
     }
     flush()
     page.cleanup()
   }
   return result
 }finally{await task.destroy()}
}

function resource(input:string){
 // Validate syntax first. JSON.parse alone discards earlier values for repeated keys.
 let value:unknown
 try{value=JSON.parse(input)}catch{throw Error('Invalid JSON resource')}
 const stack:Set<string>[]=[]
 let line=1
 for(let i=0;i<input.length;i++){
   const char=input[i]
   if(char==='\n'||char==='\r'&&input[i+1]!=='\n')line++
   if(char==='{'||char==='['){
     if(stack.length>=65)throw Error('Resource nesting limit')
     stack.push(new Set())
   }else if(char==='}'||char===']')stack.pop()
   else if(char==='"'){
     const start=i
     while(++i<input.length&&input[i]!=='"')if(input[i]==='\\')i++
     let next=i+1
     while(next<input.length&&/\s/.test(input[next]))next++
     if(input[next]!==':')continue
     const key=JSON.parse(input.slice(start,i+1)) as string
     const keys=stack.at(-1)!
     if(keys.has(key))throw Error('Duplicate resource key on line '+line)
     keys.add(key)
   }
 }
 return value
}

export async function segments(format:string,bytes:Buffer):Promise<Segment[]>{
 if(bytes.length>limit)throw Error('Document exceeds 8 MiB')
 if(format==='docx')return word(bytes)
 if(format==='pdf')return pdf(bytes)
 const input=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 if(format==='html'||format==='email')return html(input)
 const result:Segment[]=[]
 if(format==='md'){
   // Marked normalizes line endings before tokenizing. Match against the same text.
   const markdown=input.replace(/\r\n?/g,'\n')
   let cursor=0,line=1,previous=0
   for(const token of marked.lexer(markdown)){
     const start=markdown.indexOf(token.raw,cursor)
     if(start<0)continue
     cursor=start+token.raw.length
     if(!['paragraph','heading','list','blockquote','table'].includes(token.type))continue
     for(;previous<start;previous++)if(markdown[previous]==='\n')line++
     const rendered=marked.parse(token.raw,{async:false})
     for(const part of html(rendered))result.push({source:'block at line '+line,text:part.text})
   }
 }else if(format==='json'){
   function walk(value:unknown,path:string,depth:number){
     if(depth>64)throw Error('Resource nesting limit')
     if(typeof value==='string')result.push({source:'pointer '+path,text:value})
     else if(value&&typeof value==='object')for(const [k,v] of Object.entries(value)){
       walk(v,path+'/'+k.replaceAll('~','~0').replaceAll('/','~1'),depth+1)
     }
   }
   walk(resource(input),'',0)
 }else throw Error('Expected html, email, md, json, docx or pdf')
 return result
}
