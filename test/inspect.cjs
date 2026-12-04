const { spawn } = require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { WS } = require('./ws.cjs');
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const PORT=9342;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function getJSON(u){return new Promise((res,rej)=>{http.get(u,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej)})}
(async()=>{
 const prof=fs.mkdtempSync('/tmp/pmr-chrome-');
 const ch=spawn(CHROME,['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port='+PORT,'--user-data-dir='+prof,'--window-size=1200,900','about:blank'],{stdio:'ignore'});
 let t;for(let i=0;i<50;i++){try{const l=await getJSON(`http://127.0.0.1:${PORT}/json/list`);if(l.length){t=l[0];break}}catch(e){}await sleep(250)}
 const ws=new WS(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const P=new Map();ws.onmessage=e=>{const m=JSON.parse(typeof e==='string'?e:e.data);if(m.id&&P.has(m.id)){P.get(m.id)(m);P.delete(m.id)}};
 const send=(m,p={})=>new Promise(r=>{const i=++id;P.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
 const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description};
 await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1200,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'http://127.0.0.1:5173/'});await sleep(2000);
 console.log(await ev(`(() => {
   const img = document.querySelector('.map-image');
   const cs = getComputedStyle(img);
   return JSON.stringify({
     opacity: cs.opacity, filter: cs.filter, mixBlendMode: cs.mixBlendMode,
     src: img.src, complete: img.complete, natural: [img.naturalWidth,img.naturalHeight],
     parentOpacity: getComputedStyle(document.getElementById('map')).opacity,
     canvases: [...document.querySelectorAll('#map canvas')].map(c=>({w:c.width,h:c.height,style:getComputedStyle(c).opacity,bg:getComputedStyle(c).backgroundColor})),
   });
 })()`));
 // zoom in on ocean corner and screenshot
 await ev(`(() => { const m = window.__APP.state; const el=document.querySelector('.leaflet-container'); })()`);
 await ev(`(() => { const v = window.__APP; })()`);
 const s=await send('Page.captureScreenshot',{format:'png'});
 fs.writeFileSync(path.join(__dirname,'shot-inspect.png'),Buffer.from(s.result.data,'base64'));
 ws.close();ch.kill('SIGKILL');fs.rmSync(prof,{recursive:true,force:true});
})();
