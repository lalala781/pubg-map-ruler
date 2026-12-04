const { spawn } = require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { WS } = require('./ws.cjs');
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const PORT=9351;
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
 await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'http://127.0.0.1:4173/'});await sleep(1800);
 const rect=await ev(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
 const click=async(fx,fy)=>{const x=rect.x+rect.w*fx,y=rect.y+rect.h*fy;
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(250);};
 const state=async()=>await ev(`({dist:document.getElementById('distValue').textContent,pill:document.getElementById('rangePill').textContent,text:document.getElementById('rangeText').textContent,hidden:document.getElementById('rangeLine').hidden,out:document.querySelectorAll('.far-label').length})`);
 // 圈内 ~600m
 await click(0.45,0.45); await click(0.50,0.45);
 const inside=await state();
 let s=await send('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync(path.join(__dirname,'shot-range-in.png'),Buffer.from(s.result.data,'base64'));
 // 清除后重新点一个远点
 await ev(`document.getElementById('btnClear').click()`);await sleep(200);
 await click(0.45,0.45); await click(0.60,0.45);
 const outside=await state();
 s=await send('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync(path.join(__dirname,'shot-range-out.png'),Buffer.from(s.result.data,'base64'));
 console.log(JSON.stringify({inside,outside,errors:events.filter(e=>e.method==='Runtime.exceptionThrown').map(e=>e.params.exceptionDetails.text)},null,2));
 ws.close();ch.kill('SIGKILL');fs.rmSync(prof,{recursive:true,force:true});
})();
