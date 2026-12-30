import {SaxesParser} from 'saxes'
import {parse} from 'parse5'
import {readFileSync,statSync} from 'node:fs'
import {publicationPath,publicationOrigin} from './publication.ts'

// Only propose routes from supplied files. No network or campaign writes.
export function discover(origin:string,source:string,basePath?:string){
 publicationOrigin.parse({origin,build:'discovery'})
 if(Buffer.byteLength(source)>2*1024*1024)throw Error('Discovery file too large')
 const routes=new Set<string>()
 let excluded=0,duplicates=0
 function consider(value:string){
   if(routes.size+excluded+duplicates>=10000)throw Error('Discovery limit exceeded')
   let url:URL
   try{url=new URL(value,basePath?origin+basePath:undefined)}catch{excluded++;return}
   if(url.origin!==origin||url.username||url.password||!/^https:$/.test(url.protocol)){
     excluded++;return
   }
   url.searchParams.sort()
   const path=url.pathname+url.search
   if(!publicationPath.safeParse(path).success){excluded++;return}
   if(routes.has(path))duplicates++
   routes.add(path)
 }
 if(basePath!==undefined){
   publicationPath.parse(basePath)
   const pending:any[]=[parse(source)]
   while(pending.length){
     const node=pending.pop()
     if(['script','template','form','noscript','textarea','select'].includes(node.nodeName)||
        node.attrs?.some((a:any)=>['data-private','data-proof-private','hidden','contenteditable'].includes(a.name)))continue
     if(node.nodeName==='base')throw Error('HTML base override is unsupported')
     if(node.nodeName==='a'){
       const href=node.attrs.find((a:any)=>a.name==='href')?.value
       if(href&&!href.startsWith('#'))consider(href)
     }
     if(node.childNodes)for(const child of node.childNodes)pending.push(child)
   }
 }else{
   const parser=new SaxesParser({xmlns:true})
   const stack:string[]=[]
   let text=''
   parser.on('doctype',()=>{throw Error()})
   parser.on('opentag',tag=>{
     if(!stack.length&&tag.local!=='urlset'||stack.length>32||stack.join('/')==='urlset/url/loc')throw Error()
     stack.push(tag.uri&&tag.uri!=='http://www.sitemaps.org/schemas/sitemap/0.9'?'other':tag.local)
     if(stack.length===1&&stack[0]!=='urlset')throw Error()
     text=''
   })
   const collect=(s:string)=>{if(stack.join('/')==='urlset/url/loc')text+=s}
   parser.on('text',collect)
   parser.on('cdata',collect)
   parser.on('closetag',()=>{
     if(stack.join('/')==='urlset/url/loc')consider(text.trim())
     stack.pop()
   })
   try{parser.write(source).close()}catch{throw Error('Expected a bounded XML urlset without declarations of entities')}
 }
 return {origin,paths:[...routes].sort(),excluded,duplicates,requests:0}
}

export function discoverFile(origin:string,file:string,basePath?:string){
 const info=statSync(file)
 if(!info.isFile()||info.size>2*1024*1024)throw Error('Expected a small saved sitemap or HTML document')
 return discover(origin,readFileSync(file,'utf8'),basePath)
}
