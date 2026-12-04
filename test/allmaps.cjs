// 遍历 6 张地图 + 移动端首屏
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { WS } = require('./ws.cjs');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9344;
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
  await sleep(2000);

  const ids = await ev(`window.__APP.state.maps.map(m => m.id)`);
  const report = { ids, maps: [] };

  for (let i = 0; i < ids.length; i++) {
    await ev(`document.querySelectorAll('.map-tab')[${i}].click()`);
    await sleep(1500);
    const info = await ev(`(() => {
      const s = window.__APP.state;
      const img = document.querySelector('.map-image');
      return {
        id: s.map.id,
        rooms: s.rooms.length,
        pins: document.querySelectorAll('.secret-pin').length,
        img: img ? img.getAttribute('src') : null,
        natural: img ? [img.naturalWidth, img.naturalHeight] : null,
        loaded: img ? img.complete && img.naturalWidth > 0 : false,
      };
    })()`);
    report.maps.push(info);
    if (i === 2 || i === 5) {
      const shot = await send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.join(__dirname, `shot-map-${info.id}.png`), Buffer.from(shot.result.data, 'base64'));
    }
  }

  // 距离抽查（Rondo）
  const rect = await ev(`(() => { const r = document.getElementById('map').getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`);
  const click = async (fx, fy) => {
    const x = rect.x + rect.w * fx, y = rect.y + rect.h * fy;
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    await sleep(200);
  };
  await click(0.45, 0.45);
  await click(0.55, 0.55);
  report.distance = await ev(`({
    title: document.title,
    ready: document.readyState,
    hasDist: !!document.getElementById('distValue'),
    value: document.getElementById('distValue') ? document.getElementById('distValue').textContent : null,
    bearing: document.getElementById('distBearing') ? document.getElementById('distBearing').textContent : null,
    a: window.__APP.state.a,
    b: window.__APP.state.b,
  })`);

  // 移动端首屏（重新加载，确保 fitBounds 按移动端尺寸计算）
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.reload');
  await sleep(2200);
  const m = await ev(`(() => {
    const s = window.__APP.state;
    const img = document.querySelector('.map-image');
    const r = img.getBoundingClientRect();
    const stage = document.getElementById('map').getBoundingClientRect();
    return {
      zoom: document.getElementById('hudZoom').textContent,
      imgBox: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      stage: { w: Math.round(stage.width), h: Math.round(stage.height) },
      fullyVisible: r.x >= 0 && r.y >= 0 && r.right <= window.innerWidth + 1 && r.bottom <= window.innerHeight + 1,
      rooms: s.rooms.length,
    };
  })()`);
  report.mobile = m;
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(__dirname, 'shot-mobile-final.png'), Buffer.from(shot.result.data, 'base64'));

  report.errors = events.filter((e) => e.method === 'Runtime.exceptionThrown').map((e) => e.params.exceptionDetails.text);
  console.log(JSON.stringify(report, null, 2));

  ws.close(); chrome.kill('SIGKILL'); fs.rmSync(prof, { recursive: true, force: true });
}
main().catch((e) => { console.error('FAIL', e); process.exit(1); });
