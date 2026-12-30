import test from 'node:test'
import assert from 'node:assert/strict'
import {zipSync,strToU8} from 'fflate'
import {segments} from './segments.ts'
import {rules} from './editorial.ts'
import {digest,compareReference} from './reference.ts'

test('reference checks pin approved text and align missing paragraphs without echoing prose',async()=>{
 const a=Buffer.from('<p>Very very good.</p><p>Secret.</p><p>End.</p>')
 const b=Buffer.from('<p>Very very good.</p><p>End.</p>')
 await assert.rejects(compareReference('html',a,digest(b),b),/approval/)
 const report=await compareReference('html',a,digest(a),b)
 assert.deepEqual(report.findings,[{rule:'missing-segment',reference:'line 1'}])
 assert.doesNotMatch(JSON.stringify(report),/Secret|Very/)
})
test('duplicate localization keys are detected before comparison without exposing private text',async()=>{
 const original=Buffer.from('{"nav":{"name":"Home"}}')
 const repeated=Buffer.from('{\r\n"nav":{"name":"private",\r\n"na\\u006de":"Home"}}')
 for(const [a,b] of [[original,repeated],[repeated,original]]){
   await assert.rejects(compareReference('json',a,digest(a),b,'translation'),{message:'Duplicate resource key on line 3'})
 }
 const valid=Buffer.from(JSON.stringify([{item:'"}: { "item":'}, {item:'another'}]))
 assert.deepEqual((await segments('json',valid)).map(s=>s.source),['pointer /0/item','pointer /1/item'])
 await assert.rejects(segments('json',Buffer.from('{"private":"draft",}')),{message:'Invalid JSON resource'})
})

test('translation checks match by key and preserve named and numbered substitutions',async()=>{
 const a=Buffer.from(JSON.stringify({next:'Next',greeting:'Hello {{name}} %1$s',lost:'Read',empty:'Done'}))
 const b=Buffer.from(JSON.stringify({greeting:'Bonjour {{name}}',next:'Suivant',empty:'',added:'Oui'}))
 const report=await compareReference('json',a,digest(a),b,'translation')
 assert.deepEqual(report.findings.map(f=>f.rule),['placeholder-mismatch','missing-key','empty-translation','added-key'])
 assert.equal(report.findings[0].current,'pointer /greeting')
})

test('translation preserves positional order while allowing named and numbered arguments to move',async()=>{
 const source=Buffer.from(JSON.stringify({changed:'%s %d',valid:'{élève} {{book.title}} %1$s %2$d',escaped:'%%s',twice:'{id} {id}',unicode:'{élève}'}))
 const target=Buffer.from(JSON.stringify({changed:'%d %s',valid:'%2$d %1$s {{ book.title }} {élève}',escaped:'literal',twice:'{id}',unicode:'{student}'}))
 const result=await compareReference('json',source,digest(source),target,'translation')
 assert.deepEqual(result.findings.map(f=>f.current),['pointer /changed','pointer /twice','pointer /unicode'])
})

test('approved repetitions match equivalent Unicode spellings and preserve source offsets',()=>{
 const store=rules(':memory:')
 try{
   const rule=store.propose('Été')!
   const parts=[{source:'line 1',text:'Un ÉTÉ e\u0301te\u0301. Été, été. été2 été. été été2'}]
   assert.equal(store.check(parts).candidates.length,0)
   store.approve(String(rule.id),'Editor')
   assert.deepEqual(store.check(parts).candidates.map(m=>[m.character,m.excerpt]),[[4,'ÉTÉ e\u0301te\u0301']])
   assert.throws(()=>store.propose('two words'))
   const phrase=store.phrase('spelling','teh','the')!
   store.approve(String(phrase.id),'Editor')
   assert.deepEqual(store.check([{source:'a',text:'𐐀teh teh\u0301 teh𐐀'}]).candidates,[])
   store.withdraw(String(rule.id),'Editor')
   assert.equal(store.check(parts).candidates.length,0)
 }finally{store.close()}
})

const line='Read the the guide.'
test('literal rules need approval, respect boundaries and separate interface suggestions',()=>{
 const store=rules(':memory:')
 try{
   const parts=[{source:'line 1',text:'Teh word is Tehology. Click here.'}]
   const spelling=store.phrase('spelling','Teh','The')!
   const optional=store.phrase('suggestion','Click here','Open the guide')!
   assert.equal(store.check(parts).candidates.length,0)
   store.approve(String(spelling.id),'Editor')
   store.approve(String(optional.id),'Editor')
   const literature=store.check(parts)
   assert.equal(literature.candidates.length,1)
   assert.equal(literature.candidates[0].replacement,'The')
   assert.equal(literature.suggestions.length,0)
   assert.equal(store.check(parts,'interface').suggestions.length,1)
   assert.throws(()=>store.check(parts,'anything'))
   assert.throws(()=>store.phrase('suggestion','x','x'))
 }finally{store.close()}
})
const word=(content:string)=>Buffer.from(zipSync({'word/document.xml':strToU8(
 '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+content+'</w:body></w:document>')}))
const cases:[string,Buffer,string][]=[
 ['html',Buffer.from('<script>the the</script><p data-private>the the</p>\n<p>Read <b>the</b> the guide.</p>'),'line 2'],
 ['email',Buffer.from('<table>\n<tr><td>'+line+'</td></tr></table>'),'line 2'],
 ['json',Buffer.from(JSON.stringify({nav:{'a/b~':line}})),'pointer /nav/a~1b~0'],
 ['md',Buffer.from('# Intro\n\nRead **the** the guide.\n\n```\nthe the\n```'),'block at line 3'],
 ['docx',word('<w:p/><w:p><w:r><w:t>Read the </w:t></w:r><w:r><w:t>the guide.</w:t></w:r></w:p>'),'paragraph 2']
]
test('proposals require approval and preserve deliberate repetitions outside scope',()=>{
 const store=rules(':memory:')
 try{
   const {id}=store.propose('the')!
   const parts=[{source:'test',text:line+' Very very good.'}]
   assert.equal(store.check(parts).candidates.length,0)
   assert.throws(()=>store.approve(String(id),''))
   assert.throws(()=>store.propose('.*'))
   store.approve(String(id),'editor')
   assert.throws(()=>store.approve(String(id),'editor'))
   assert.equal(store.check(parts).candidates.length,1)
   assert.throws(()=>store.withdraw(String(id),' '))
   store.withdraw(String(id),'lead')
   assert.throws(()=>store.withdraw(String(id),'lead'))
   assert.equal(store.check(parts).candidates.length,0)
   store.approve(String(id),'second editor')
   assert.equal(store.check(parts).candidates.length,1)
   assert.deepEqual(store.history().map(h=>[h.id,h.approver,h.operator]),[[id,'editor','lead']])
 }finally{store.close()}
})
for(const [format,input,source] of cases)test(format+' locates synthetic repeated article',async()=>{
 const store=rules(':memory:')
 try{
   const id=String(store.propose('the')!.id)
   store.approve(id,'editor')
   const parts=await segments(format,input)
   assert.deepEqual(store.check(parts).candidates,[{source,character:6,excerpt:'the the',rule:id,state:'needs review'}])
 }finally{store.close()}
})
test('Markdown source locations survive Windows, Unix and mixed line endings',async()=>{
 for(const ending of ['\r\n','\n','\r']){
   const bytes=Buffer.from('# Intro'+ending+ending+'Read the the guide.\n'+ending+'Final paragraph.'+ending)
   assert.deepEqual(await segments('md',bytes),[
     {source:'block at line 1',text:'Intro'},
     {source:'block at line 3',text:'Read the the guide.'},
     {source:'block at line 5',text:'Final paragraph.'}
   ])
 }
})
test('reject malformed archives and unsupported input',async()=>{
 await assert.rejects(segments('docx',Buffer.from('bad')))
 await assert.rejects(segments('json',Buffer.from('{')))
 await assert.rejects(segments('exe',Buffer.alloc(0)))
 await assert.rejects(segments('html',Buffer.alloc(8388609)))
})
