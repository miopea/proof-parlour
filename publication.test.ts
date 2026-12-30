import test from 'node:test'
import assert from 'node:assert/strict'
import {compareOccurrences,comparePublication,previewPublication,publicAddress} from './publication.ts'
import {initial} from './settings.ts'
import {checkBook} from './contract.ts'
import {discover} from './discovery.ts'
import {previewApi,checkApi,exerciseApi,rehearseWrites} from './api-check.ts'

test('comparison reserves exact matches before assigning markup changes or reduced counts',()=>{
 const compare=(before:string[],after:string[])=>compareOccurrences('headings',before,after)
 assert.deepEqual(compare(['h1:A:B','h2:A:B','h3:C'],['h2:A:B','h4:A:B']),{changed:[3],markup:[1],fewer:[]})
 assert.deepEqual(compare(['h1:X','h1:X','h1:X'],['h2:X','h1:X']),{changed:[],markup:[2],fewer:[3]})
 assert.deepEqual(compare(['h1:X','h1:X'],['h2:X']),{changed:[2],markup:[1],fewer:[]})
 assert.deepEqual(compareOccurrences('links',['a','a','b'],['a']),{changed:[3],markup:[],fewer:[2]})
 assert.deepEqual(compareOccurrences('paragraphs',['one:A'],['two:A']),{changed:[1],markup:[],fewer:[]})
 assert.deepEqual(compare(['h1:A','h2:B'],['h2:B','h1:A']),{changed:[],markup:[],fewer:[]})
})

test('write rehearsal isolates retries, other readers and cleanup without an external transport',async()=>{
 const action='rehearse-writes'
 for(const bad of [{action,url:'https://example.org'},{action,method:'POST'},{action,body:{}},{action:'run'}])
   await assert.rejects(rehearseWrites(bad))
 const reports=await Promise.all([rehearseWrites({action}),rehearseWrites({action})])
 assert.deepEqual(reports[0],reports[1])
 const report=reports[0]
 assert.equal(report.externalRequests+report.remaining,0)
 assert.deepEqual(report.results.map(r=>r.status),[422,201,200,409,404,404,200,204,404])
 assert.ok(report.results.every(r=>r.valid))
})

test('documented API checks require exact approval, enforce strict shape and keep responses out of reports',async()=>{
 const spec={contract:'book',method:'GET',path:'/api/book',status:200,maxElapsedMs:100,
   builds:[{origin:'https://one.example.org',build:'v1'},{origin:'https://two.example.org',build:'v2'}],
   fields:{id:{type:'integer',expected:1},title:{type:'string',stable:true}}}
 const yaml=JSON.stringify(spec)
 const {sha256}=previewApi(yaml)
 for(const bad of [{method:'POST'},{path:'/admin?token=secret'},{headers:{}},{builds:[{origin:'http://127.0.0.1',build:'v1'}]},
   {fields:{id:{type:'integer',expected:'one'}}}])assert.throws(()=>previewApi(JSON.stringify({...spec,...bad})))
 const calls:string[]=[]
 const valid={status:200,body:'{"id":1,"title":"secret"}',elapsedMs:90,mediaType:'application/json'}
 const load=async(url:string)=>{calls.push(url);return valid}
 await assert.rejects(checkApi(yaml+' ',sha256,load),/exact/)
 assert.deepEqual(calls,[])
 const good=await checkApi(yaml,sha256,load)
 const sample={status:200,elapsedMs:50,body:valid.body}
 const fixture={action:'fixture',yaml,samples:[sample,sample]}
 const rehearsal=await exerciseApi(fixture)
 assert.equal(rehearsal.externalRequests,0)
 assert.equal(rehearsal.results.every(r=>r.valid),true)
 assert.doesNotMatch(JSON.stringify(rehearsal),/secret/)
 await assert.rejects(exerciseApi({...fixture,action:'run'}))
 await assert.rejects(exerciseApi({...fixture,headers:{Authorization:'secret'}}))
 await assert.rejects(exerciseApi({...fixture,samples:[sample]}))
 await assert.rejects(exerciseApi({...fixture,samples:[sample,{...sample,body:'x'.repeat(8193)}]}))
 assert.ok(good.results.every(r=>r.valid))
 assert.deepEqual(calls,['https://one.example.org/api/book','https://two.example.org/api/book'])
 assert.doesNotMatch(JSON.stringify(good),/secret/)
 for(const changes of [{body:'{"id":1,"title":"other"}'},{elapsedMs:101},{status:401},{body:'{}'},{body:'not json'},
   {body:'{"id":2,"title":"secret"}'},{body:'{"id":1,"title":"secret","extra":1}'}]){
   const bad=await checkApi(yaml,sha256,async url=>url===calls[0]?valid:{...valid,...changes})
   assert.equal(bad.results[1].valid,false)
 }
 const unavailable=await checkApi(yaml,sha256,async url=>{if(url===calls[0])throw Error('secret');return valid})
 assert.ok(unavailable.results.every(r=>r.blocked&&!r.valid))
 assert.doesNotMatch(JSON.stringify(unavailable),/secret/)
})

test('nested API examples compare list lengths and values without returning response details',async()=>{
 const spec={contract:'reader',method:'GET',path:'/book',status:200,maxElapsedMs:50,
   builds:[{origin:'https://one.example.org',build:'old'},{origin:'https://two.example.org',build:'new'}],
   fields:{'book.chapters[].title':{type:'string',stable:true},'book.chapters[].ready':{type:'boolean',expected:true},
     'tags[]':{type:'integer',stable:true},'book.info.year':{type:'integer'}}}
 const yaml=JSON.stringify(spec)
 const chapter={title:'private title',ready:true}
 const book={chapters:[chapter,{...chapter,title:'other'}],info:{year:2024}}
 const sample={book,tags:[1,2]}
 const check=async(right:unknown,left:unknown=sample)=>{
   const result=await exerciseApi({action:'fixture',yaml,samples:[left,right].map(data=>({status:200,elapsedMs:20,body:JSON.stringify(data)}))})
   assert.doesNotMatch(JSON.stringify(result),/private|other|2024/)
   return result.results[1]
 }
 assert.ok((await check(sample)).valid)
 for(const chapters of [[],Array(101).fill(chapter),[{}],[{...chapter,private:true}],['private'],chapter]){
   const bad=await check({...sample,book:{...book,chapters}})
   assert.equal(bad.checks?.schema,false)
 }
 assert.deepEqual((await check({...sample,book:{...book,chapters:[...book.chapters].reverse()}})).fieldIssues?.consistent,['book.chapters[].title'])
 assert.deepEqual((await check({...sample,tags:[1]})).fieldIssues?.consistent,['tags[]'])
 assert.deepEqual((await check({...sample,book:{...book,chapters:[{...chapter,ready:false}]}})).fieldIssues?.expected,['book.chapters[].ready'])
 assert.ok((await check(sample,{})).blocked)
 for(const keys of [['a','a.b'],['a.b','a'],['a[].b','a.c'],['a[].b[]'],['a..b'],['a.constructor'],['a.__proto__'],['a.b.c.d.e.f.g']]){
   const fields=Object.fromEntries(keys.map(k=>[k,{type:'string'}]))
   assert.throws(()=>previewApi(JSON.stringify({...spec,fields})),/Invalid API/)
 }
})

test('offline route discovery filters foreign URLs, private sections and secret queries',()=>{
 const origin='https://press.example.org'
 const result=discover(origin,`<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
   <url><loc>${origin}/read?page=2&amp;lang=en</loc></url>
   <url><loc>${origin}/read?lang=en&amp;page=2#part</loc></url>
   <url><loc>https://other.example.org/secret</loc></url>
   <url><loc>${origin}/?token=secret</loc></url>
 </urlset>`)
 assert.deepEqual(result,{origin,paths:['/read?lang=en&page=2'],excluded:2,duplicates:1,requests:0})
 assert.deepEqual(discover(origin,'<div data-private><a href="/secret">x</a></div><a href="next">next</a><a href="//other.test/secret">x</a>','/book/one').paths,['/book/next'])
 assert.throws(()=>discover(origin,'<sitemapindex/>'))
 assert.throws(()=>discover(origin,'<!DOCTYPE urlset><urlset/>'))
 assert.throws(()=>discover(origin,'<base href="/other">','/'))
})

test('fixture checks distinguish status, structure, timing and content without retaining bodies',()=>{
 const valid={status:200,body:'{"id":1,"title":"Field notes"}',mediaType:'application/json; charset=utf-8',elapsedMs:2000}
 assert.equal(checkBook(valid).valid,true)
 assert.equal(checkBook(valid).checks.consistent,null)
 assert.equal(checkBook(valid,valid).checks.consistent,true)
 for(const [field,changes] of Object.entries({
   status:{status:500},mediaType:{mediaType:'text/html'},json:{body:'bad json'},
   schema:{body:'{"id":1,"title":null}'},timing:{elapsedMs:2001},
   expectedRecord:{body:'{"id":2,"title":"private"}'},consistent:{body:'{"id":1,"title":"Revised"}'}
 })){
   const result=checkBook({...valid,...changes},valid)
   assert.equal(result.valid,false)
   assert.equal(result.checks[field as keyof typeof result.checks],false)
   assert.doesNotMatch(JSON.stringify(result),/private|Revised|bad json/)
 }
})

const plan={name:'books',old:{build:'one',origin:'https://old.example.org'},new:{build:'two',origin:'https://new.example.org'},
 routes:[{template:'article',old:'/read?lang=en&page=2',new:'/article'}]}

test('visitor paths require distinct approved pairs and cannot grant clicks or submissions',()=>{
 const routes=[...plan.routes,{template:'article',old:'/two',new:'/chapter'}]
 const path={version:1,steps:[1,2]}
 const preview=(visitorPaths:unknown[])=>previewPublication(JSON.stringify({...plan,routes,visitorPaths}))
 assert.equal(preview([path]).requests,4)
 for(const invalid of [[path,path],[{...path,steps:[2,2]}],[{...path,steps:[1,3]}],
   [{...path,version:2}],[{...path,action:'POST'}],[{...path,steps:[1,'/outside']}]]){
   assert.throws(()=>preview(invalid),/Invalid publication/)
 }
})

test('standards resolve through organization, project, application, template and campaign',()=>{
 const standards={organization:{overflowTolerancePx:1,requireCanonical:true},project:{overflowTolerancePx:2},
   application:{new:{overflowTolerancePx:3,requireDescription:true}},routeGroups:{article:{overflowTolerancePx:4}},
   campaign:{requireCanonical:false}}
 const preview=previewPublication(JSON.stringify({...plan,standards}))
 assert.deepEqual(preview.resolved.map(row=>[row.overflowTolerancePx,row.requireDescription,row.requireCanonical]),[[4,false,false],[4,true,false]])
 for(const invalid of [{project:{overflowTolerancePx:33}},{routeGroups:{unknown:{}}},{application:{other:{}}}]){
   assert.throws(()=>previewPublication(JSON.stringify({...plan,standards:invalid})))
 }
})
test('publication campaigns require bounded public targets and exact approval',async()=>{
 const yaml=JSON.stringify(plan)
 const preview=previewPublication(yaml)
 assert.equal(preview.requests,2)
 assert.equal(preview.plan.engine,'chromium')
 assert.throws(()=>previewPublication(JSON.stringify({...plan,engine:'unknown'})))
 await assert.rejects(comparePublication(JSON.stringify({...plan,engine:'firefox'}),preview.sha256,initial),/approve/)
 for(const origin of ['http://example.org','https://localhost','https://127.0.0.1','https://[::1]','https://foo.internal','https://example.org:8000','https://user@example.org']){
   assert.throws(()=>previewPublication(yaml.replace(plan.old.origin,origin)))
 }
 for(const path of ['//other.org','/../a','/x?token=hidden','/x#state','/x?page=2&page=1','/x?lang=secret']){
   assert.throws(()=>previewPublication(yaml.replace('/article',path)))
 }
 for(const ip of ['127.0.0.1','10.0.0.1','100.64.0.1','169.254.169.254','168.63.129.16','192.168.0.1','::1','0.0.0.0'])assert.equal(publicAddress(ip),false)
 assert.equal(publicAddress('8.8.8.8'),true)
 let loaded=false
 await assert.rejects(comparePublication(yaml+' ',preview.sha256,initial,async()=>{loaded=true;throw Error()}),/approve/)
 assert.equal(loaded,false)
})
