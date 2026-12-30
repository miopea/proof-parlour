import {createInterface} from 'node:readline'

export type Tool={name:string,description:string,inputSchema:{required:string[],[key:string]:unknown}}
type Caller=(name:string,args:Record<string,string>)=>unknown
export const versions=['2025-11-25','2025-06-18','2025-03-26','2024-11-05']
export async function serve(tools:Tool[],call:Caller){
 const lines=createInterface({input:process.stdin})
 for await(const line of lines){
   let req
   try{req=JSON.parse(line)}catch{
     console.log(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32700,message:'Invalid JSON'}}))
     continue
   }
   const reply=await message(tools,call,req)
   if(reply)console.log(JSON.stringify(reply))
 }
}
export async function message(tools:Tool[],call:Caller,req:any){
   if(!req||req.jsonrpc!=='2.0'||typeof req.method!=='string'||(req.id!==undefined&&typeof req.id!=='string'&&!Number.isSafeInteger(req.id)))
     return {jsonrpc:'2.0',id:null,error:{code:-32600,message:'Invalid Request'}}
   if(req.id===undefined)return
   const send=(result:unknown)=>({jsonrpc:'2.0',id:req.id,result})
   if(req.method==='initialize'){
     const version=req.params?.protocolVersion
     return send({protocolVersion:versions.includes(version)?version:'2025-06-18',
       capabilities:{tools:{}},serverInfo:{name:'proofparlour',title:'The Proof Parlour',version:'0.2.0'}})
   }else if(req.method==='ping')return send({})
   else if(req.method==='tools/list')return send({tools})
   else if(req.method==='tools/call'){
     const {name,arguments:args={}}=req.params||{}
     try{
       const tool=tools.find(t=>t.name===name)
       if(!tool||!args||typeof args!=='object'||Array.isArray(args)||
          Object.keys(args).length!==tool.inputSchema.required.length||
          !tool.inputSchema.required.every(k=>typeof args[k]==='string'&&args[k].length<=4000))
         throw Error('Invalid call')
       const value=await call(name,args)
       return send({content:[{type:'text',text:JSON.stringify(value)}]})
     }catch{
       return send({isError:true,content:[{type:'text',text:'Tool failed. Check arguments, access and lease validity.'}]})
     }
   }else return {jsonrpc:'2.0',id:req.id,error:{code:-32601,message:'Unknown method'}}
}
