const { spawn } = require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { WS } = require('./ws.cjs');
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const PORT=9348;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function getJSON(u){return new Promise((res,rej)=>{http.get(u,r=>{let d='';r.on('data',c=>d+=c);r.on('end',()=>{try{res(JSON.parse(d))}catch(e){rej(e)}})}).on('error',rej)})}
(async()=>{
 const prof=fs.mkdtempSync('/tmp/pmr-chrome-');
 const ch=spawn(CHROME,['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port='+PORT,'--user-data-dir='+prof,'--window-size=1440,900','about:blank'],{stdio:'ignore'});
 let t;for(let i=0;i<50;i++){try{const l=await getJSON(`http://127.0.0.1:${PORT}/json/list`);if(l.length){t=l[0];break}}catch(e){}await sleep(250)}
 const ws=new WS(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j});
 let id=0;const P=new Map();ws.onmessage=e=>{const m=JSON.parse(typeof e==='string'?e:e.data);if(m.id&&P.has(m.id)){P.get(m.id)(m);P.delete(m.id)}};
 const send=(m,p={})=>new Promise(r=>{const i=++id;P.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}))});
 const ev=async e=>{const r=await send('Runtime.evaluate',{expression:e,returnByValue:true,awaitPromise:true});return r.result?.result?.value ?? r.result?.exceptionDetails?.exception?.description};
 await send('Page.enable');await send('Runtime.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'http://127.0.0.1:4173/'});await sleep(1800);
 const clickAt=async(x,y)=>{await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(400)};
 // 打开第一个图钉
 const pins=await ev(`[...document.querySelectorAll('.secret-pin-wrap')].slice(0,2).map(e=>{const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})`);
 await clickAt(pins[0].x,pins[0].y);
 const btnA=await ev(`(()=>{const b=[...document.querySelectorAll('.secret-pop [data-act]')].find(x=>x.dataset.act==='a');const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
 await clickAt(btnA.x,btnA.y);
 // 第二个图钉设为终点
 await clickAt(pins[1].x,pins[1].y);
 const btnB=await ev(`(()=>{const b=[...document.querySelectorAll('.secret-pop [data-act]')].find(x=>x.dataset.act==='b');const r=b.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
 await clickAt(btnB.x,btnB.y);
 const out=await ev(`({a:window.__APP.state.a,b:window.__APP.state.b,dist:document.getElementById('distValue').textContent,cells:document.getElementById('distCells').textContent,dots:document.querySelectorAll('.measure-dot').length})`);
 console.log(JSON.stringify(out,null,2));
 ws.close();ch.kill('SIGKILL');fs.rmSync(prof,{recursive:true,force:true});
})();
