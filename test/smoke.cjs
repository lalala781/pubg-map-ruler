// 用 Chrome DevTools Protocol 跑冒烟测试并截图
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { WS } = require('./ws.cjs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9341;
const URL_ = process.env.URL_ || 'http://127.0.0.1:5173/';
const OUT = __dirname;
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
    '--headless=new', '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=' + PORT, '--user-data-dir=' + prof,
    '--window-size=1440,900', '--force-device-scale-factor=1', 'about:blank',
  ], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 60; i++) {
    try {
      const list = await getJSON(`http://127.0.0.1:${PORT}/json/list`);
      if (list.length) { target = list[0]; break; }
    } catch {}
    await sleep(250);
  }
  if (!target) { console.error('FAIL: chrome'); chrome.kill('SIGKILL'); process.exit(1); }

  const ws = new WS(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(typeof ev === 'string' ? ev : ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    else if (msg.method) events.push(msg);
  };
  const send = (method, params = {}) => new Promise((res) => {
    const mid = ++id;
    pending.set(mid, res);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.error) return { error: r.error };
    const res = r.result || {};
    if (res.exceptionDetails) return { error: res.exceptionDetails.exception?.description || res.exceptionDetails.text };
    return { value: res.result?.value };
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL_ });
  await sleep(1800);

  const results = {};
  results.title = await evaluate('document.title');
  results.consoleErrors = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.text);
  results.maps = await evaluate(`(() => {
    const s = window.__APP.state;
    return { count: s.maps.length, ids: s.maps.map(m => m.id), current: s.map && s.map.id };
  })()`);
  results.overlay = await evaluate(`(() => {
    const img = document.querySelector('.map-image');
    return img ? { src: img.getAttribute('src'), w: img.clientWidth, h: img.clientHeight } : null;
  })()`);

  // 点击 A / B
  const rect = (await evaluate(`(() => { const r = document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`)).value;
  const click = async (fx, fy) => {
    const x = rect.x + rect.w * fx, y = rect.y + rect.h * fy;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(180);
  };
  await click(0.42, 0.40);
  await click(0.56, 0.52);
  results.measure = await evaluate(`(() => {
    const s = window.__APP.state;
    return {
      a: s.a, b: s.b,
      text: document.getElementById('distValue').textContent,
      cells: document.getElementById('distCells').textContent,
      bearing: document.getElementById('distBearing').textContent,
      coordsA: document.getElementById('coordA').textContent,
      grid: document.getElementById('gridRef').textContent,
      copyEnabled: !document.getElementById('btnCopy').disabled,
    };
  })()`);

  // 理论值校验：在 8x8km / 4096px 图上，1px = 1.953m
  results.math = await evaluate(`(() => {
    const s = window.__APP.state;
    if (!s.a || !s.b || !s.map) return null;
    const m = window.__APP.distMeters(s.a, s.b, s.map);
    const px = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    return { m: +m.toFixed(2), px: +px.toFixed(2), perPx: +(m / px).toFixed(4) };
  })()`);

  // 网格线数量 & 密室图钉
  results.layers = await evaluate(`(() => ({
    gridPaths: document.querySelectorAll('path[stroke="#ffb020"]').length > 0,
    secretPins: document.querySelectorAll('.secret-pin').length,
    zoom: window.__APP.state.map ? document.getElementById('hudZoom').textContent : null,
  }))()`);

  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'shot-desktop.png'), Buffer.from(shot.result.data, 'base64'));

  // 移动端
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await sleep(700);
  const shot2 = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(OUT, 'shot-mobile.png'), Buffer.from(shot2.result.data, 'base64'));

  results.errorsAfter = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.text);
  console.log(JSON.stringify(results, null, 2));

  ws.close();
  chrome.kill('SIGKILL');
  fs.rmSync(prof, { recursive: true, force: true });
}
main().catch((e) => { console.error('FAIL', e); process.exit(1); });
