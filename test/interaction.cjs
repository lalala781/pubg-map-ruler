// 交互测试：密室弹窗、设为 B、维护模式新增点位、切图
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { WS } = require('./ws.cjs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9343;
const URL_ = process.env.URL_ || 'http://127.0.0.1:5173/';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJSON(u) {
  return new Promise((res, rej) => {
    http.get(u, (r) => {
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

async function main() {
  const prof = fs.mkdtempSync('/tmp/pmr-chrome-');
  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + prof, '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 60; i++) {
    try { const l = await getJSON(`http://127.0.0.1:${PORT}/json/list`); if (l.length) { target = l[0]; break; } } catch {}
    await sleep(250);
  }
  const ws = new WS(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pending = new Map(); const events = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(typeof ev === 'string' ? ev : ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) events.push(m);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    const res = r.result || {};
    if (res.exceptionDetails) return { error: res.exceptionDetails.exception?.description || res.exceptionDetails.text };
    return res.result?.value;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(1800);

  const out = {};
  out.rooms = await ev(`window.__APP.state.rooms.length`);

  // 点击第一个密室图钉
  const pinPos = await ev(`(() => { const el = document.querySelector('.secret-pin-wrap'); if(!el) return null; const r = el.getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2}; })()`);
  out.pinPos = pinPos;
  if (pinPos) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pinPos.x, y: pinPos.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pinPos.x, y: pinPos.y, button: 'left', clickCount: 1 });
    await sleep(500);
    out.popup = await ev(`(() => { const p = document.querySelector('.secret-pop .pop-title'); return p ? p.textContent : null; })()`);
    // 点“设为 B”
    const btn = await ev(`(() => { const b=[...document.querySelectorAll('.secret-pop [data-act]')].find(x=>x.dataset.act==='b'); if(!b) return null; const r=b.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
    out.btnB = btn;
    if (btn) {
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: btn.x, y: btn.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: btn.x, y: btn.y, button: 'left', clickCount: 1 });
      await sleep(400);
    }
    out.afterSetB = await ev(`({ b: window.__APP.state.b, dist: document.getElementById('distValue').textContent })`);
  }

  // 维护模式：点击地图新增点位
  await ev(`document.getElementById('btnEdit').click()`);
  await sleep(200);
  const rect = await ev(`(() => { const r=document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x + rect.w * 0.3, y: rect.y + rect.h * 0.3, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + rect.w * 0.3, y: rect.y + rect.h * 0.3, button: 'left', clickCount: 1 });
  await sleep(300);
  out.formVisible = await ev(`!document.getElementById('roomForm').hidden`);
  await ev(`document.getElementById('rfName').value='测试点位'; document.getElementById('rfNote').value='自动化测试'; document.getElementById('rfSave').click()`);
  await sleep(300);
  out.afterAdd = await ev(`({ count: window.__APP.state.rooms.length, last: window.__APP.state.rooms[window.__APP.state.rooms.length-1]?.name, stored: !!localStorage.getItem('pmr:rooms:erangel') })`);
  await ev(`document.getElementById('btnEditClose').click()`);

  // 切图（如果已有多张）
  out.maps = await ev(`window.__APP.state.maps.map(m=>m.id)`);
  if (out.maps.length > 1) {
    await ev(`document.querySelectorAll('.map-tab')[1].click()`);
    await sleep(1600);
    out.switched = await ev(`({ id: window.__APP.state.map.id, rooms: window.__APP.state.rooms.length, img: document.querySelector('.map-image')?.getAttribute('src') })`);
  }

  out.errors = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.text);
  console.log(JSON.stringify(out, null, 2));
  ws.close(); chrome.kill('SIGKILL'); fs.rmSync(prof, { recursive: true, force: true });
}
main().catch((e) => { console.error('FAIL', e); process.exit(1); });
