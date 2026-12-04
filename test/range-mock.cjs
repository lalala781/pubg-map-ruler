const { spawn } = require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const { WS } = require('./ws.cjs');
const sharp=require('sharp');
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'; const PORT=9350;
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
 await send('Page.enable');
 await send('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});
 await send('Page.navigate',{url:'http://127.0.0.1:4173/'});await sleep(1800);
 const rect=await ev(`(()=>{const r=document.getElementById('map').getBoundingClientRect();return{x:r.x,y:r.y,w:r.width,h:r.height}})()`);
 const click=async(fx,fy)=>{const x=rect.x+rect.w*fx,y=rect.y+rect.h*fy;
  await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1});
  await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1});await sleep(200);};
 await click(0.36,0.42); await click(0.64,0.60);
 await sleep(300);
 const dots=await ev(`[...document.querySelectorAll('.measure-dot')].map(e=>{const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})`);
 const scale=await ev(`document.querySelector('.map-image').clientWidth/2048`);
 const dist=await ev(`document.getElementById('distValue').textContent`);
 const shot=await send('Page.captureScreenshot',{format:'png'});
 const base=Buffer.from(shot.result.data,'base64');
 const R=700*(2048/8000)*scale;
 const [d1,d2]=dots;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="900">
   <circle cx="${d1.x}" cy="${d1.y}" r="${R}" fill="#ffb02010" stroke="#ffb020" stroke-width="2" stroke-dasharray="8 6"/>
   <circle cx="${d1.x}" cy="${d1.y}" r="${50*(2048/8000)*scale}" fill="none" stroke="#ff5d5d" stroke-width="1.5" stroke-dasharray="3 4"/>
   <text x="${d1.x+R+8}" y="${d1.y-R/2}" font-family="PingFang SC, sans-serif" font-size="14" fill="#ffb020" font-weight="700">半径 700m</text>
   <text x="${d1.x+6}" y="${d1.y+18}" font-family="PingFang SC, sans-serif" font-size="11" fill="#ff5d5d">50m</text>
   <text x="${d2.x+12}" y="${d2.y+22}" font-family="PingFang SC, sans-serif" font-size="12" fill="#ffd27a">实际距离 ${dist} m</text>
 </svg>`;
 await sharp(base).composite([{input:Buffer.from(svg),top:0,left:0}]).png().toFile('/Users/quanhao/Documents/deepseek-harness/default-workspace/range-circle-demo.png');
 console.log(JSON.stringify({dots,scale,R:+R.toFixed(1)}));
 ws.close();ch.kill('SIGKILL');fs.rmSync(prof,{recursive:true,force:true});
})();
