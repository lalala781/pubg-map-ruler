const { spawn } = require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { WS } = require('./ws.cjs');
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const PORT=9347;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function getJSON(u){return new Promise((res,rej)=>{http.get(u,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej)})}
(async()=>{
 const prof=fs.mkdtempSync('/tmp/pmr-chrome-');
 const ch=spawn(CHROME,['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port='+PORT,'--user-data-dir='+prof,'--window-size=1440,900','about:blank'],{stdio:'ignore'});
 let t;for(let i=0;i<50;i++){try{const l=await getJSON(`http://127.0.0.1:${PORT}/json/list`);if(l.length){t=l[0];break}}catch(e){}await sleep(250)}
 const ws=new WS(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const P=new Map();const events=[];ws.onmessage=e=>{const m=JSON.parse(typeof e==='string'?e:e.data);if(m.id&&P.has(m.id)){P.get(m.id)(m);P.delete(m.id)}else if(m.method)events.push(m)};
 const send=(m,p={})=>new Promise(r=>{const i=++id;P.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
 const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description};
 await send('Page.enable');await send('Runtime.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'http://127.0.0.1:4173/'});await sleep(1800);
 const out={};
 out.dom=await ev(`({
   coordsCard: !!document.querySelector('.coords'),
   secretList: !!document.getElementById('secretList'),
   secretSearch: !!document.getElementById('secretSearch'),
   editLink: !!document.getElementById('btnEdit'),
   distBadge: !!document.querySelector('.dist-badge'),
   pins: document.querySelectorAll('.secret-pin').length,
   img: (()=>{const i=document.querySelector('.map-image');return i?{src:i.getAttribute('src'),w:i.naturalWidth}:null})(),
   zoom: document.getElementById('hudZoom').textContent,
   scale: document.getElementById('hudScale').textContent,
 })`);
 const rect=await ev(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
 const click=async(fx,fy)=>{const x=rect.x+rect.w*fx,y=rect.y+rect.h*fy;
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(200);};
 await click(0.42,0.42); await click(0.6,0.56);
 out.measure=await ev(`({
   dist: document.getElementById('distValue').textContent,
   dots: document.querySelectorAll('.measure-dot').length,
   badge: !!document.querySelector('.dist-badge'),
   textA: document.body.innerText.includes('设为 A'),
   hint: document.getElementById('hint').className,
 })`);
 const s=await send('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync(path.join(__dirname,'shot-ui-new.png'),Buffer.from(s.result.data,'base64'));
 // 维护入口
 await ev(`document.getElementById('btnEdit').click()`);await sleep(300);
 out.edit=await ev(`({banner:!document.getElementById('editBanner').hidden, cardHidden:document.getElementById('editCard').hidden})`);
 await ev(`document.getElementById('btnEditClose').click()`);
 await sleep(200);
 // 移动端
 await send('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:2,mobile:true});
 await send('Page.reload');await sleep(2000);
 const m=await send('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync(path.join(__dirname,'shot-ui-mobile.png'),Buffer.from(m.result.data,'base64'));
 out.mobile=await ev(`({zoom:document.getElementById('hudZoom').textContent, rooms:document.querySelectorAll('.secret-pin').length})`);
 out.errors=events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails.text);
 console.log(JSON.stringify(out,null,2));
 ws.close();ch.kill('SIGKILL');fs.rmSync(prof,{recursive:true,force:true});
})();
