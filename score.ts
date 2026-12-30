import type {reportSchema} from './archive.ts'
import type {z} from 'zod'

// Independent, versioned expectations. Compare the entire location set per group.
const both=['desktop','phone']
const book='https://press.test/book',help='https://guide.test/help'
const endpoint='https://press.test/api/invalid'
function key(rule:string,locations:string[]){
 return JSON.stringify([rule,[...locations].sort()])
}
function expected(rule:string,routes:string[],views=both,version=2){
 return key(rule,routes.flatMap(route=>views.map(view=>
   [route,view,'press-'+version,'guide-'+version].join('|'))))
}
const truth=[
 expected('lost-paragraphs',[book]),expected('lost-formatting',[book]),expected('lost-images',[book]),
 expected('horizontal-overflow',[book],['phone']),expected('lost-links',[help]),
 expected('repeated-footer',[book,help]),expected('broken-destination',['https://guide.test/missing']),
 expected('api-contract',[endpoint],['desktop'],1),expected('api-contract',[endpoint],['desktop'])
]

type Input={config:{name:string,standards:string},findings:z.infer<typeof reportSchema>['findings']}
export function score(report:Input){
 if(report.config.name!=='publication-smoke'||report.config.standards!=='publication-v2')
   throw Error('Unknown fixture version')
 const actual=report.findings.map(f=>key(f.rule,f.locations.map(loc=>
   [loc.route,loc.viewport,...('press' in loc.build?[loc.build.press,loc.build.guide]:[])].join('|'))))
 const unique=new Set(actual)
 const falsePositives=[...unique].filter(k=>!truth.includes(k))
 const misses=truth.filter(k=>!unique.has(k))
 const duplicates=actual.length-unique.size
 return {expected:truth.length,matched:truth.length-misses.length,falsePositives,misses,duplicates,
   duplicateRate:actual.length?duplicates/actual.length:0}
}

if(import.meta.main){
 const {run}=await import('./campaign.ts')
 const result=score(await run())
 console.log(JSON.stringify(result,null,2))
 if(result.misses.length||result.falsePositives.length||result.duplicates)process.exitCode=1
}
