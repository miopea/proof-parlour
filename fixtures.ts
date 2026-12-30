const press='https://press.test'
const guide='https://guide.test'
export const campaign={
 name:'publication-smoke',environment:'synthetic',persona:'visitor',
 builds:[{press:'press-1',guide:'guide-1'},{press:'press-2',guide:'guide-2'}],
 viewports:[
   {name:'desktop',width:1280,height:800,isMobile:false},
   {name:'phone',width:390,height:844,isMobile:true}
 ],
 standards:'publication-v2',journey:'read-guide-v1',
 start:press+'/book',pages:[press+'/book',guide+'/help',guide+'/index',guide+'/missing'],
 api:[press+'/api/book',press+'/api/invalid'],
 images:[press+'/trail.svg'],
 actions:['GET document','GET fixture JSON','GET fixture image'],maxSubmissions:0,
 concurrency:1,maxPagesPerJourney:4,timeoutMs:30000,retention:'stdout only'
}

export function fixture(url:string,build:typeof campaign.builds[number]){
 const revised=build.press==='press-2'
 const broken=build.guide==='guide-2'
 const index=guide+(broken?'/missing':'/index')
 if(url===press+'/trail.svg')return {status:200,contentType:'image/svg+xml',
   body:'<svg xmlns="http://www.w3.org/2000/svg" width="120" height="30"><path d="M0 20 Q50 0 120 22" fill="none" stroke="purple"/></svg>'}
 if(campaign.api.includes(url)){
   const body={id:1,title:url.endsWith('/invalid')?null:'Field notes'}
   return {status:200,contentType:'application/json',body:JSON.stringify(body)}
 }
 const pages:Record<string,string>={
   [press+'/book']:`<h1>Field notes</h1><p>Follow the ${revised?'trail':'<em>trail</em>'}.</p>
     ${revised?'':'<p>Carry a printed map.</p><img src="/trail.svg" alt="Trail profile">'}
     <a href="${guide}/help">Read the guide</a>
     <form method="post" action="/order"><button>Order</button></form>
     <a href="/outside?key=private#hidden">Outside campaign</a>`,
   [guide+'/help']:`<h1>Guide</h1><a href="${index}">Index</a>`,
   [guide+'/index']:'<h1>Index</h1>'
 }
 const content=pages[url]
 return {
   status:content?200:404,contentType:'text/html',
   body:`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">
     <title>Trail library</title><main style="min-width:${revised&&url===press+'/book'?520:0}px">
     ${content??'<h1>Missing page</h1>'}</main>
     <footer>Return to ${revised?'the the':'the'} library</footer></html>`
 }
}
