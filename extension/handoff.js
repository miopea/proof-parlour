// One pending preview per tab, held only in this worker's memory.
const previews=new Map()
const destinations={local:'http://127.0.0.1:4377'}
chrome.runtime.onMessage.addListener((message,sender,respond)=>{
 if(sender.url!==chrome.runtime.getURL('capture.html')||!Object.hasOwn(destinations,message?.target))return
 const origin=destinations[message.target]
 async function open(){
   const {id}=await chrome.tabs.create({url:'about:blank',active:false})
   previews.set(id,{origin,entry:message.entry,expires:Date.now()+30000})
   setTimeout(()=>previews.delete(id),30000)
   const path='/capture'
   await chrome.tabs.update(id,{url:origin+path+'#capture-'+chrome.runtime.id,active:true})
 }
 open().then(()=>respond(true),()=>respond(false))
 return true
})
chrome.tabs.onRemoved.addListener(id=>previews.delete(id))
chrome.runtime.onMessageExternal.addListener((request,sender,respond)=>{
 const id=sender.tab?.id
 const draft=previews.get(id)
 if(request!=='preview'||!draft||sender.frameId!==0||sender.origin!==draft.origin||
    !['/','/capture'].includes(new URL(sender.url).pathname)||draft.expires<=Date.now())return
 previews.delete(id)
 respond(draft.entry)
})
