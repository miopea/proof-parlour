;(function(){
 // Chrome serializes this function for injection. Keep it self-contained.
 function selection(embedded=false,geometry=false){
   if(!/^https?:$/.test(location.protocol)||document.designMode==='on')return null
   if(!embedded&&document.querySelector('[data-proofparlour-toolbar]'))return {toolbar:true}
   const s=getSelection()
   const blocked='input,textarea,select,[role~="textbox" i],[role~="searchbox" i],[role~="combobox" i],[role~="spinbutton" i],[contenteditable],[data-private],[data-proof-private],[data-proofparlour-toolbar]'
   if(s?.rangeCount!==1||s.isCollapsed||(!embedded&&document.activeElement?.closest(blocked)))return null
   const range=s.getRangeAt(0)
   if(range.commonAncestorContainer.getRootNode()!==document)return null
   if([...document.querySelectorAll(blocked)].some(el=>range.intersectsNode(el)))return null
   const quote=s.toString().trim()
   if(quote.length>3000)return {tooLong:true}
   const entry={page:location.origin+location.pathname,quote}
   if(!geometry)return entry
   if(range.startContainer!==range.endContainer||range.startContainer.nodeType!==Node.TEXT_NODE||
      visualViewport.scale!==1||visualViewport.offsetTop||visualViewport.offsetLeft)return null
   const rects=Array.from(range.getClientRects(),r=>[r.x,r.y,r.width,r.height]).filter(r=>r[2]>0&&r[3]>0)
   if(!rects.length||rects.length>100||rects.some(([x,y,w,h])=>x<0||y<0||x+w>innerWidth||y+h>innerHeight||h>120))return null
   // A private overlay can cover a public selection without intersecting its DOM range.
   for(const el of document.querySelectorAll(blocked+',iframe,object,embed,canvas,video')){
     // A display:contents wrapper has no box. A positioned child can escape its parent.
     const content=document.createRange()
     content.selectNodeContents(el)
     for(const box of [...el.getClientRects(),...content.getClientRects()]){
       if(box.width>0&&box.height>0&&rects.some(([x,y,w,h])=>
          box.left<x+w&&box.right>x&&box.top<y+h&&box.bottom>y))return null
     }
   }
   return {...entry,rects,width:innerWidth,height:innerHeight}
 }
 function preview(root,result,tab){
   const $=s=>root.querySelector(s)
   const status=$('#status')
   if(result?.toolbar){
     status.textContent='This page uses The Proof Parlour toolbar. Use Review passage on the page to avoid duplicates.'
     return
   }
   if(result?.tooLong){
     status.textContent='Select a shorter passage. The limit is 3,000 characters. Nothing was saved.'
     return
   }
   if(!result?.quote){
     status.textContent='Select public text first. Restricted pages, private sections and form fields are excluded.'
     return
   }
   const id=crypto.randomUUID()
   if(tab&&$('#photo'))setupScreenshot(tab,result,id,selection)
   $('#page').value=result.page
   $('#quote').value=result.quote
   status.textContent='Check the preview. No screenshot or upload.'
   $('form button').disabled=false
   if($('#pair'))$('#pair').hidden=false
   $('form').onsubmit=async e=>{
     e.preventDefault()
     if($('form button').disabled)return
     let source
     try{source=new URL($('#page').value)}catch{}
     if(!source||!/^https?:$/.test(source.protocol)||source.username||source.password||source.pathname.length+source.origin.length>1000){
       status.textContent='Enter a web address without credentials, up to 1,000 characters.'
       return
     }
     $('#page').value=source.origin+source.pathname
     const entry={id,page:$('#page').value,quote:$('#quote').value.trim(),note:$('#note').value}
     if(!entry.quote){status.textContent='Include a public passage.';return}
     if(root===document&&e.submitter?.value){
       const target=e.submitter.value
       const opened=await chrome.runtime.sendMessage({target,entry}).catch(()=>false)
       if(!opened)status.textContent='Could not open Studio. Save the file for manual import.'
       return
     }
     const a=document.createElement('a')
     a.download=id+'.proof.json'
     a.href=URL.createObjectURL(new Blob([JSON.stringify(entry)],{type:'application/json'}))
     a.click()
     setTimeout(()=>URL.revokeObjectURL(a.href),2000)
     status.textContent='Download requested. Import the file in The Proof Parlour.'
   }
 }
 async function popup(){
   const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
   const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:selection})
   preview(document,result,tab)
 }
 if(location.protocol==='chrome-extension:'){
   popup().catch(()=>preview(document,null))
   return
 }
 if(!document.currentScript?.hasAttribute('data-proofparlour')||!window.isSecureContext||
    document.querySelector('[data-proofparlour-toolbar]'))return
 const host=document.createElement('aside')
 host.setAttribute('data-proofparlour-toolbar','')
 const root=host.attachShadow({mode:'open'})
 root.innerHTML=`<style>
 :host{all:initial;color-scheme:light dark;font:16px/1.5 system-ui}
 dialog,button,input,textarea{font:inherit;border:1px solid #a786a9;border-radius:12px;padding:.6em .9em}
 dialog{width:min(25rem,80vw);max-height:80dvh;background:#fbf8f4;color:#281638;padding:1.25rem}
 dialog::backdrop{background:#20102a80}
 h2{margin:0;font:bold 1.5rem Georgia}
 input,textarea{box-sizing:border-box;width:100%;margin:.2em 0 .6em}
 button{cursor:pointer;background:#792969;color:#fff}
 :focus-visible{outline:3px solid #ad6ecb;outline-offset:3px}
 #open{position:fixed;bottom:1rem;right:1rem;z-index:1000;box-shadow:0 3px 14px #301a4433}
 #close{background:transparent;color:inherit;margin-top:.5em}
 small{display:block;margin-bottom:1em}
 @media(prefers-color-scheme:dark){dialog{background:#291936;color:#fbf8f4}}
 @media(max-height:710px),(max-width:420px){
   dialog{box-sizing:border-box;width:min(28rem,calc(100vw - 20px));max-height:calc(100dvh - 20px);padding:14px;line-height:1.3}
   #status{margin:.45em 0}
   input,textarea{display:block;margin:.2em 0 .45em;padding:.42em .55em}
   #quote{height:5.2em}
   #note{height:4em}
   small{margin-bottom:.6em}
   form:not([hidden]){display:contents}
   dialog button{padding:.6em .7em;min-height:44px}
   #close{margin:0 0 0 .3em}
 }
 </style>
 <button id="open" aria-haspopup="dialog">Review passage</button>
 <dialog aria-labelledby="title"><h2 id="title">The Proof Parlour</h2>
 <p id="status" role="status"></p>
 <form hidden autocomplete="off" spellcheck="false"><label>Page<input id="page" required maxlength="1000"></label>
 <label>Selected text<textarea id="quote" rows="4" required maxlength="3000"></textarea></label>
 <label>Your observation, if any<textarea id="note" rows="2" maxlength="1500"></textarea></label>
 <small>Remove private details from all fields, including the address. Only these fields and a random ID are saved.</small>
 <button disabled>Save local review</button></form><button id="close">Close</button></dialog>`
 const dialog=root.querySelector('dialog')
 const form=root.querySelector('form')
 const trigger=root.querySelector('#open')
 // WebKit collapses the selection during Tab navigation. Keep only a live
 // range for this focus transition. Never cache a quote or skip validation.
 let tabRange=null
 const forget=()=>{tabRange=null}
 document.addEventListener('keydown',event=>{
   if(event.key==='Escape')forget()
   if(event.key!=='Tab'||dialog.open)return
   forget()
   const selected=getSelection()
   if(selected?.rangeCount!==1||selected.isCollapsed)return
   const range=selected.getRangeAt(0)
   if(range.commonAncestorContainer.getRootNode()!==document)return
   tabRange=range.cloneRange()
   setTimeout(()=>{if(root.activeElement!==trigger)forget()},0)
 },true)
 trigger.addEventListener('blur',forget)
 document.addEventListener('pointerdown',forget,true)
 window.addEventListener('pagehide',forget)
 trigger.onclick=event=>{
   const range=tabRange
   forget()
   if(event.isTrusted&&event.detail===0&&root.activeElement===trigger&&range&&!range.collapsed&&
      range.commonAncestorContainer.getRootNode()===document&&getSelection()?.isCollapsed){
     getSelection().removeAllRanges()
     getSelection().addRange(range)
   }
   if(dialog.open)return
   const result=selection(true)
   clearPreview()
   form.hidden=!result?.quote
   preview(root,result)
   dialog.showModal()
 }
 root.querySelector('#close').onclick=()=>dialog.close()
 // A queued close event can arrive after the next keyboard activation.
 dialog.onclose=()=>{if(!dialog.open)clearPreview()}
 function clearPreview(){
   form.reset()
   form.onsubmit=null
   form.hidden=true
   form.querySelector('button').disabled=true
 }
 document.body.append(host)
})()
