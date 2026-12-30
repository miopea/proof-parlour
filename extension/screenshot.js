function setupScreenshot(tab,entry,id,selection){
 const el=name=>document.getElementById(name)
 const canvas=document.querySelector('canvas')
 const ctx=canvas.getContext('2d')
 const approve=el('approveImage'),save=el('saveImage'),status=el('imageStatus')
 let pixels,lines=[]
 el('photo').hidden=false
 function discard(){
   pixels=null
   lines=[]
   canvas.width=canvas.height=0
   approve.checked=false
   el('mask').value=''
   save.disabled=el('imagePreview').hidden=true
   status.textContent=''
 }
 function draw(){
   if(!pixels)return
   const input=el('mask').value.trim()
   const hidden=input?input.split(',').map(s=>s.trim()):[]
   const valid=hidden.every(n=>/^[1-9][0-9]*$/.test(n)&&Number(n)<=lines.length)
   ctx.fillStyle='#24142e'
   if(!valid)ctx.fillRect(0,0,canvas.width,canvas.height)
   else{
     ctx.putImageData(pixels,0,0)
     for(const n of hidden){
       const {top,bottom}=lines[n-1]
       ctx.fillRect(0,top,canvas.width,bottom-top)
     }
   }
   save.disabled=!approve.checked||!valid
   status.textContent=valid?lines.length+' lines, numbered from the top. Only the preview is saved.':'Preview covered. Use comma-separated numbers from 1 to '+lines.length+'.'
 }
 async function geometry(){
   const [active]=await chrome.tabs.query({active:true,currentWindow:true})
   if(active.id!==tab.id)throw Error()
   const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:selection,args:[false,true]})
   if(result?.page!==entry.page||result?.quote!==entry.quote)throw Error()
   return result
 }
 let changed=false
 for(const field of [el('quote'),el('page')])field.addEventListener('input',()=>{
   changed=true
   discard()
   el('snap').disabled=true
   status.textContent='Text or address edited. Reopen the extension to capture the original selection.'
 })
 el('snap').onclick=async()=>{
   discard()
   el('snap').disabled=true
   let bitmap
   try{
     const before=await geometry()
     const data=await chrome.tabs.captureVisibleTab(tab.windowId,{format:'png'})
     const after=await geometry()
     if(JSON.stringify(before)!==JSON.stringify(after))throw Error()
     bitmap=await createImageBitmap(await (await fetch(data)).blob())
     if(changed)throw Error()
     const sx=bitmap.width/before.width,sy=bitmap.height/before.height
     if(Math.abs(sx-sy)>.02)throw Error()
     const boxes=before.rects.map(([x,y,w,h])=>({
       left:Math.ceil(x*sx),top:Math.ceil(y*sy),right:Math.floor((x+w)*sx),bottom:Math.floor((y+h)*sy)
     })).filter(r=>r.right>r.left&&r.bottom>r.top).sort((a,b)=>a.top-b.top)
     if(!boxes.length)throw Error()
     const x=Math.min(...boxes.map(b=>b.left)),y=boxes[0].top
     const width=Math.max(...boxes.map(b=>b.right))-x,height=Math.max(...boxes.map(b=>b.bottom))-y
     if(width>8192||height>8192||width*height>8000000)throw Error()
     canvas.width=width
     canvas.height=height
     ctx.fillStyle='white'
     ctx.fillRect(0,0,canvas.width,canvas.height)
     for(const b of boxes){
       const w=b.right-b.left,h=b.bottom-b.top
       ctx.drawImage(bitmap,b.left,b.top,w,h,b.left-x,b.top-y,w,h)
       const line=lines.at(-1)
       if(line&&line.bottom>b.top-y)line.bottom=Math.max(line.bottom,b.bottom-y)
       else lines.push({top:b.top-y,bottom:b.bottom-y})
     }
     pixels=ctx.getImageData(0,0,canvas.width,canvas.height)
     el('imagePreview').hidden=false
     draw()
   }catch{
     discard()
     status.textContent='Keep a short public selection fully visible. Check for overlapping private fields, media or frames and try again.'
   }finally{bitmap?.close();el('snap').disabled=changed}
 }
 el('discardImage').onclick=discard
 el('mask').oninput=()=>{approve.checked=false;draw()}
 approve.onchange=draw
 save.onclick=()=>{
   if(!pixels||save.disabled||!approve.checked)return
   const link=document.createElement('a')
   const data=canvas.toDataURL('image/png')
   const prefix='data:image/png;base64,'
   const bytes=(data.length-prefix.length)*3/4-(data.endsWith('==')?2:data.endsWith('=')?1:0)
   if(!data.startsWith(prefix)||bytes>8388608){
     discard()
     status.textContent='PNG exceeds the Studio limit. Select a smaller passage and try again.'
     return
   }
   link.href=data
   link.download=id+'.proof.png'
   link.click()
   discard()
   status.textContent='PNG download requested. Images are never transferred to Studio.'
 }
}
