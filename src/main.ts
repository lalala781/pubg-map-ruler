import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import './styles.css';

/* ============================== 类型 ============================== */

interface MapInfo {
  id: string;
  name: string;
  en: string;
  sizeM: number;
  image: string;
  width: number;
  height: number;
  bytes?: number;
  images?: { low: string; mid: string; high: string };
}

type RoomType = 'key' | 'no-key' | 'security-door';

interface Room {
  id: string;
  name: string;
  type: RoomType;
  x: number;
  y: number;
  note?: string;
  source?: string;
  confidence?: 'high' | 'medium' | 'low';
  custom?: boolean;
}

interface Pt { x: number; y: number; }

interface PendingRoom { x: number; y: number; room?: Room; }

/* ============================== 常量 ============================== */

const TYPE_LABEL: Record<RoomType, string> = {
  key: '钥匙密室',
  'no-key': '无钥匙',
  'security-door': '安全门',
};

const KEY_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="8" cy="12" r="3"/><path d="M11 12h9m-2.5 0v3m-3-3v2"/></svg>';
const DOOR_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17M3 21h18"/><path d="M13 12h.01"/></svg>';
const SHIELD_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3z"/><path d="M9.5 12l1.8 1.8 3.4-3.6"/></svg>';

function roomSvg(t: RoomType): string {
  return t === 'security-door' ? SHIELD_SVG : t === 'no-key' ? DOOR_SVG : KEY_SVG;
}

/* ============================== 状态 ============================== */

const state = {
  maps: [] as MapInfo[],
  map: null as MapInfo | null,
  rooms: [] as Room[],
  showGrid: false,
  showSecrets: true,
  editMode: false,
  a: null as Pt | null,
  b: null as Pt | null,
  pending: null as PendingRoom | null,
  loadToken: 0,
};

let viewer: L.Map | null = null;
let gridMinor: L.Polyline | null = null;
let gridMajor: L.Polyline | null = null;
let measureLayer: L.LayerGroup | null = null;
let secretLayer: L.LayerGroup | null = null;
let markerA: L.Marker | null = null;
let markerB: L.Marker | null = null;
let lineMain: L.Polyline | null = null;
let lineDark: L.Polyline | null = null;
let lineOut: L.Polyline | null = null;
let rangeCircle: L.Circle | null = null;
let farMarker: L.Marker | null = null;
let pendingMarker: L.Marker | null = null;

/* ============================== 小工具 ============================== */

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');

let toastTimer: number | undefined;
function toast(msg: string, kind: 'ok' | 'err' | '' = ''): void {
  const el = $('toast');
  el.textContent = msg;
  el.className = `toast show ${kind}`.trim();
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { el.className = 'toast'; }, kind === 'err' ? 3800 : 2200);
}

function scaleOf(info: MapInfo): { mx: number; my: number } {
  return { mx: info.sizeM / info.width, my: info.sizeM / info.height };
}

/** 密室坐标统一以 4096px 底图为基准，底图换成 2048 时自动换算 */
const CANON_SIZE = 4096;
function roomToPt(room: Room): Pt {
  const info = state.map!;
  return { x: (room.x * info.width) / CANON_SIZE, y: (room.y * info.height) / CANON_SIZE };
}
function ptToCanon(pt: Pt): { x: number; y: number } {
  const info = state.map!;
  return { x: (pt.x * CANON_SIZE) / info.width, y: (pt.y * CANON_SIZE) / info.height };
}

const MORTAR_RANGE = 700;

function rangeRadiusPx(info: MapInfo): number {
  return (MORTAR_RANGE * info.width) / info.sizeM;
}

/** 把 A→B 在 700m 处切一刀，返回切点和是否超出 */
function splitAtRange(a: Pt, b: Pt, info: MapInfo): { p: Pt; out: boolean; d: number } {
  const d = distMeters(a, b, info);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const out = d > MORTAR_RANGE;
  const p = out
    ? { x: a.x + (dx * rangeRadiusPx(info)) / len, y: a.y + (dy * rangeRadiusPx(info)) / len }
    : { x: b.x, y: b.y };
  return { p, out, d };
}

function distMeters(a: Pt, b: Pt, info: MapInfo): number {
  const { mx, my } = scaleOf(info);
  return Math.hypot((b.x - a.x) * mx, (b.y - a.y) * my);
}

function bearingOf(a: Pt, b: Pt, info: MapInfo): number {
  const { mx, my } = scaleOf(info);
  const dx = (b.x - a.x) * mx;
  const dy = (b.y - a.y) * my;
  return (Math.atan2(dx, -dy) * 180 / Math.PI + 360) % 360;
}

function dirName(deg: number): string {
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
  return names[Math.round(deg / 45) % 8];
}

function gridRef(pt: Pt, info: MapInfo): string {
  const n = 8;
  const col = Math.min(n - 1, Math.max(0, Math.floor((pt.x / info.width) * n)));
  const row = Math.min(n - 1, Math.max(0, Math.floor((pt.y / info.height) * n)));
  return String.fromCharCode(65 + col) + (row + 1);
}

function coordText(pt: Pt, info: MapInfo): string {
  const { mx, my } = scaleOf(info);
  return `X ${fmt(pt.x * mx)} m · Y ${fmt(pt.y * my)} m`;
}

/* ============================== Leaflet 坐标转换 ============================== */

function imgToLatLng(pt: Pt): L.LatLng {
  const info = state.map!;
  // 图片左上角 = 北纬最高、西经最小
  return L.latLng(info.height - pt.y, pt.x);
}

function latLngToImg(ll: L.LatLng): Pt {
  const info = state.map!;
  return { x: ll.lng, y: info.height - ll.lat };
}

/* ============================== 启动 ============================== */

async function boot(): Promise<void> {
  try {
    const res = await fetch('data/maps.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const index = await res.json();
    state.maps = index.maps as MapInfo[];
    if (!state.maps.length) throw new Error('maps.json 为空');
  } catch (e) {
    $('hudMap').textContent = '地图清单加载失败';
    $('hintText').textContent = '请先运行 npm run fetch-maps 生成地图';
    $('hint').classList.add('show');
    console.error(e);
    return;
  }

  renderTabs();
  const hash = location.hash.replace('#', '');
  const saved = localStorage.getItem('pmr:lastMap') || '';
  const pick = state.maps.find((m) => m.id === hash) || state.maps.find((m) => m.id === saved) || state.maps[0];
  await selectMap(pick.id);
}

function renderTabs(): void {
  const tabs = $('mapTabs');
  tabs.innerHTML = '';
  for (const m of state.maps) {
    const b = document.createElement('button');
    b.className = 'map-tab';
    b.dataset.id = m.id;
    b.innerHTML = `${m.name}<small>${m.sizeM / 1000}×${m.sizeM / 1000}</small>`;
    b.addEventListener('click', () => { void selectMap(m.id); });
    tabs.appendChild(b);
  }
}

async function selectMap(id: string): Promise<void> {
  const info = state.maps.find((m) => m.id === id);
  if (!info) return;
  state.map = info;
  state.a = null;
  state.b = null;
  state.pending = null;
  state.editMode = false;
  location.hash = id;
  localStorage.setItem('pmr:lastMap', id);

  document.querySelectorAll<HTMLElement>('.map-tab').forEach((el) => {
    el.classList.toggle('active', el.dataset.id === id);
  });
  // 让当前地图 tab 在窄屏也能看到
  const tabsEl = $('mapTabs');
  const activeEl = tabsEl.querySelector<HTMLElement>('.map-tab.active');
  if (activeEl) {
    tabsEl.scrollLeft = activeEl.offsetLeft - tabsEl.clientWidth / 2 + activeEl.clientWidth / 2;
  }
  $('map').style.opacity = '0.35';
  $('hudMap').innerHTML = `${info.name} · <b>8×8 km</b>`;
  $('hudScale').innerHTML = `<b>${(info.sizeM / info.width).toFixed(2)}</b> m/px · ${info.width}px 底图`;

  initViewer(info);
  await loadRooms(info.id);
  renderSecretLayer();
  renderMeasure();
  updatePanel();
  updateEditUI();
}

function initViewer(info: MapInfo): void {
  if (viewer) { viewer.remove(); viewer = null; }
  gridMinor = gridMajor = null;
  markerA = markerB = null;
  lineMain = lineDark = lineOut = null;
  rangeCircle = null;
  farMarker = null;
  pendingMarker = null;

  const token = ++state.loadToken;

  const map = L.map('map', {
    crs: L.CRS.Simple,
    minZoom: -5,
    maxZoom: 2,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    attributionControl: true,
    zoomControl: false,
    preferCanvas: true,
    fadeAnimation: true,
  });
  viewer = map;

  L.control.zoom({ position: 'bottomright' }).addTo(map);
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('地图素材 © KRAFTON · PUBG API Assets');

  map.createPane('gridPane');
  const gp = map.getPane('gridPane');
  if (gp) { gp.style.zIndex = '450'; gp.style.pointerEvents = 'none'; }

  const bounds = L.latLngBounds([0, 0], [info.height, info.width]);
  const images = info.images || { low: info.image, mid: info.image, high: info.image };
  $('mapLoading').classList.add('show');

  // 三级渐进加载：先出 512 低清占位，再换 1024，最后 2048 高清
  const overlay = L.imageOverlay(images.low, bounds, { className: 'map-image' }).addTo(map);
  const imgEl = overlay.getElement();
  if (imgEl) {
    imgEl.setAttribute('fetchpriority', 'high');
    (imgEl as HTMLImageElement).decoding = 'async';
  }
  const hideLoading = (): void => {
    if (token !== state.loadToken) return;
    $('map').style.opacity = '1';
    $('mapLoading').classList.remove('show');
  };
  const hdChip = $('hudHd');
  let progressiveStarted = false;
  const startProgressive = (): void => {
    if (progressiveStarted || token !== state.loadToken) return;
    progressiveStarted = true;
    if (images.low !== images.mid || images.mid !== images.high) hdChip.hidden = false;

    const load = (url: string, onDone?: () => void): void => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => {
        if (token !== state.loadToken) return;
        overlay.setUrl(url);
        onDone?.();
      };
      im.onerror = () => onDone?.();
      im.src = url;
    };

    if (images.mid !== images.low) {
      load(images.mid, () => {
        if (images.high !== images.mid) {
          load(images.high, () => { if (token === state.loadToken) hdChip.hidden = true; });
        } else {
          hdChip.hidden = true;
        }
      });
    } else {
      load(images.high, () => { if (token === state.loadToken) hdChip.hidden = true; });
    }
  };

  overlay.once('load', () => {
    hideLoading();
    startProgressive();
  });
  overlay.on('load', hideLoading);
  overlay.on('error', () => {
    hideLoading();
    toast('地图图片加载失败，请检查 public/maps', 'err');
  });
  window.setTimeout(hideLoading, 5000);

  map.fitBounds(bounds, { padding: [12, 12] });
  const fitted = map.getZoom();
  map.setMinZoom(fitted - 2.5);
  map.setMaxZoom(Math.max(fitted + 2, 1));

  map.on('click', (e: L.LeafletMouseEvent) => {
    if (!state.map) return;
    const pt = latLngToImg(e.latlng);
    if (pt.x < 0 || pt.y < 0 || pt.x > state.map.width || pt.y > state.map.height) return;
    if (state.editMode) { openRoomForm(pt); return; }
    measureClick(pt);
  });
  map.on('zoomend', () => {
    updateGridVisibility();
    updateHudZoom();
  });

  measureLayer = L.layerGroup().addTo(map);
  secretLayer = L.layerGroup().addTo(map);
  buildGrid(info);
  updateHudZoom();
  setTimeout(() => map.invalidateSize(), 60);
  setTimeout(() => { $('map').style.opacity = '1'; }, 800);
}

/* ============================== 网格 ============================== */

function buildGrid(info: MapInfo): void {
  if (!viewer) return;
  const n = Math.round(info.sizeM / 100);
  const stepX = info.width / n;
  const stepY = info.height / n;
  const minor: L.LatLngExpression[][] = [];
  const major: L.LatLngExpression[][] = [];

  for (let i = 0; i <= n; i++) {
    const x = i * stepX;
    (i % 10 === 0 ? major : minor).push([[0, x], [info.height, x]]);
  }
  for (let i = 0; i <= n; i++) {
    const lat = info.height - i * stepY;
    (i % 10 === 0 ? major : minor).push([[lat, 0], [lat, info.width]]);
  }

  gridMajor = L.polyline(major, {
    color: '#ffb020', weight: 1.2, opacity: 0.34,
    interactive: false, pane: 'gridPane',
  }).addTo(viewer);
  gridMinor = L.polyline(minor, {
    color: '#dfeaf2', weight: 1, opacity: 0.10,
    interactive: false, pane: 'gridPane',
  }).addTo(viewer);

  map_onResize();
  updateGridVisibility();
}

function map_onResize(): void {
  if (!viewer) return;
  viewer.off('resize');
  viewer.on('resize', () => updateGridVisibility());
}

function updateGridVisibility(): void {
  if (!viewer || !state.map) return;
  if (gridMinor) gridMinor.setStyle({ opacity: state.showGrid ? 0.10 : 0 });
  if (gridMajor) gridMajor.setStyle({ opacity: state.showGrid ? 0.34 : 0 });

  if (gridMinor && state.showGrid) {
    const px100 = (100 / state.map.sizeM) * state.map.width;
    const screen = px100 * Math.pow(2, viewer.getZoom());
    if (screen < 16) gridMinor.setStyle({ opacity: 0 });
  }
}

function updateHudZoom(): void {
  if (!viewer) return;
  const pct = Math.round(Math.pow(2, viewer.getZoom()) * 100);
  $('hudZoom').innerHTML = `缩放 <b>${pct}%</b>`;
}

/* ============================== 测距 ============================== */

function measureClick(pt: Pt): void {
  if (!state.a) state.a = pt;
  else if (!state.b) state.b = pt;
  else { state.a = pt; state.b = null; }
  renderMeasure();
  updatePanel();
}

function renderMeasure(): void {
  if (!measureLayer || !viewer || !state.map) return;
  measureLayer.clearLayers();
  markerA = markerB = null;
  lineMain = lineDark = lineOut = null;
  rangeCircle = null;
  farMarker = null;
  pendingMarker = null;

  if (!state.a) return;

  // 700m 射程圈（半径 700m，不是直径）
  rangeCircle = L.circle(imgToLatLng(state.a), {
    radius: rangeRadiusPx(state.map),
    color: '#ffb020',
    weight: 1.1,
    opacity: 0.7,
    fillColor: '#ffb020',
    fillOpacity: 0.05,
    dashArray: '7 6',
    interactive: false,
  }).addTo(measureLayer);

  markerA = L.marker(imgToLatLng(state.a), {
    icon: dotIcon(),
    // 起点固定，避免误拖导致整圈射程一起移动；要换起点点第三下
    draggable: false,
    zIndexOffset: 1000,
    autoPan: true,
  }).addTo(measureLayer);

  if (!state.b) return;
  markerB = L.marker(imgToLatLng(state.b), {
    icon: dotIcon(),
    draggable: true,
    zIndexOffset: 1000,
    autoPan: true,
  }).addTo(measureLayer);
  bindDrag(markerB, 'b');

  const la = imgToLatLng(state.a);
  const lb = imgToLatLng(state.b);
  const split = splitAtRange(state.a, state.b, state.map);
  const lp = imgToLatLng(split.p);

  rangeCircle.setStyle(split.out
    ? { color: '#ff5d5d', fillColor: '#ff5d5d' }
    : { color: '#ffb020', fillColor: '#ffb020' });

  lineDark = L.polyline([la, lb], {
    color: '#05080a', weight: 4.5, opacity: 0.35, interactive: false,
  }).addTo(measureLayer);
  lineMain = L.polyline([la, lp], {
    color: '#ffb020', weight: 1.6, opacity: 0.95, interactive: false,
  }).addTo(measureLayer);
  lineOut = L.polyline([lp, lb], {
    color: '#ff5d5d', weight: 1.6, opacity: split.out ? 0.95 : 0,
    dashArray: '6 5', interactive: false,
  }).addTo(measureLayer);

  farMarker = L.marker(lp, {
    icon: farIcon(),
    opacity: split.out ? 1 : 0,
    interactive: false,
    zIndexOffset: 950,
  }).addTo(measureLayer);
}

function farIcon(): L.DivIcon {
  return L.divIcon({
    className: 'far-wrap',
    html: '<span class="far-label">最远可打</span>',
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function bindDrag(marker: L.Marker, which: 'a' | 'b'): void {
  marker.on('drag', () => {
    const pt = latLngToImg(marker.getLatLng());
    if (which === 'a') state.a = pt; else state.b = pt;
    updateGeometry();
    updatePanel();
  });
  marker.on('dragend', () => {
    renderMeasure();
    updatePanel();
  });
}

function updateGeometry(): void {
  if (!state.a || !state.map) return;
  if (rangeCircle) rangeCircle.setLatLng(imgToLatLng(state.a));
  if (!state.b) return;
  const split = splitAtRange(state.a, state.b, state.map);
  const la = imgToLatLng(state.a);
  const lb = imgToLatLng(state.b);
  const lp = imgToLatLng(split.p);
  lineMain?.setLatLngs([la, lp]);
  lineOut?.setLatLngs([lp, lb]);
  lineOut?.setStyle({ opacity: split.out ? 0.95 : 0 });
  farMarker?.setLatLng(lp);
  farMarker?.setOpacity(split.out ? 1 : 0);
  rangeCircle?.setStyle(split.out
    ? { color: '#ff5d5d', fillColor: '#ff5d5d' }
    : { color: '#ffb020', fillColor: '#ffb020' });
}

function dotIcon(): L.DivIcon {
  return L.divIcon({
    className: 'measure-dot',
    html: '<span class="measure-dot-inner"></span>',
    // 视觉上 10px，但保留 26px 的命中区域，方便拖终点
    iconSize: [26, 26],
    iconAnchor: [13, 13],
  });
}

/* ============================== 面板 ============================== */

function updatePanel(): void {
  const info = state.map;
  const a = state.a;
  const b = state.b;
  const hasA = !!a;
  const hasB = !!b;

  const valueEl = $('distValue');
  const distanceEl = $('distance');

  if (info && hasA && hasB && a && b) {
    const m = distMeters(a, b, info);
    const deg = bearingOf(a, b, info);
    const { mx, my } = scaleOf(info);

    valueEl.textContent = fmt(m);
    valueEl.classList.remove('empty');
    distanceEl.querySelector('.unit')!.textContent = 'm';
    $('distCells').textContent = `${(m / 100).toFixed(2)} 格`;
    $('distBearing').textContent = `${dirName(deg)} ${Math.round(deg)}°`;
    $('distDx').textContent = `${fmt(Math.abs((b.x - a.x) * mx))} m`;
    $('distDy').textContent = `${fmt(Math.abs((b.y - a.y) * my))} m`;
    $<HTMLButtonElement>('btnClear').disabled = false;
    $('hint').classList.remove('show');

    const rangeLine = $('rangeLine');
    const pill = $('rangePill');
    if (m <= MORTAR_RANGE) {
      pill.className = 'pill ok';
      pill.textContent = '射程内';
      $('rangeText').textContent = `距 ${MORTAR_RANGE} m 上限还有 ${fmt(MORTAR_RANGE - m)} m`;
    } else {
      pill.className = 'pill bad';
      pill.textContent = '超出射程';
      $('rangeText').textContent = `超出 ${fmt(m - MORTAR_RANGE)} m，需要向前推进`;
    }
    rangeLine.hidden = false;
  } else {
    valueEl.textContent = '—';
    valueEl.classList.add('empty');
    distanceEl.querySelector('.unit')!.textContent = 'm';
    $('distCells').textContent = '—';
    $('distBearing').textContent = '—';
    $('distDx').textContent = '—';
    $('distDy').textContent = '—';
    $<HTMLButtonElement>('btnClear').disabled = !hasA;
    $('rangeLine').hidden = true;

    if (info && !a) {
      $('hintText').textContent = '点击地图选择起点';
      $('hint').classList.add('show');
    } else if (info && a && !b) {
      $('hintText').textContent = '再点一下终点（点第三下可重新选起点）';
      $('hint').classList.add('show');
    } else {
      $('hint').classList.remove('show');
    }
  }
}

/* ============================== 密室 ============================== */

async function loadRooms(mapId: string): Promise<void> {
  const key = `pmr:rooms:${mapId}`;
  const override = localStorage.getItem(key);
  if (override) {
    try { state.rooms = JSON.parse(override) as Room[]; return; } catch { /* ignore */ }
  }
  try {
    const res = await fetch(`data/secrets/${mapId}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    state.rooms = (data.rooms || []) as Room[];
  } catch {
    state.rooms = [];
  }
}

function saveRooms(): void {
  if (!state.map) return;
  localStorage.setItem(`pmr:rooms:${state.map.id}`, JSON.stringify(state.rooms));
}

function renderSecretLayer(): void {
  if (!secretLayer || !state.map) return;
  secretLayer.clearLayers();
  if (!state.showSecrets) return;

  for (const room of state.rooms) {
    const marker = L.marker(imgToLatLng(roomToPt(room)), {
      icon: L.divIcon({
        className: 'secret-pin-wrap',
        html: `<div class="secret-pin type-${room.type}"><span>${roomSvg(room.type)}</span></div>`,
        iconSize: [20, 20],
        iconAnchor: [10, 20],
      }),
      title: room.name,
      draggable: state.editMode,
      riseOnHover: true,
    }).addTo(secretLayer);

    if (state.editMode) {
      marker.on('click', () => openRoomForm(roomToPt(room), room));
      marker.on('dragend', () => {
        const c = ptToCanon(latLngToImg(marker.getLatLng()));
        room.x = c.x;
        room.y = c.y;
        saveRooms();
        toast(`已移动「${room.name}」`, 'ok');
      });
    } else {
      marker.bindPopup(popupHtml(room), {
        className: 'secret-pop',
        minWidth: 240,
        maxWidth: 300,
        autoPanPadding: [24, 24],
      });
      marker.on('popupopen', (e) => bindPopupActions(e.popup!, room));
    }

  }
}

function popupHtml(room: Room): string {
  const note = room.note ? `<div class="pop-note">${escapeHtml(room.note)}</div>` : '';
  const conf = room.confidence === 'low' ? ' · 待核实' : '';
  return `
    <div class="pop-title">${escapeHtml(room.name)}</div>
    <div class="pop-type ${room.type}">${TYPE_LABEL[room.type]}${conf}</div>
    ${note}
    <div class="pop-actions">
      <button data-act="a">设为起点</button>
      <button data-act="b">设为终点</button>
      <button data-act="copy">复制坐标</button>
    </div>`;
}

function bindPopupActions(popup: L.Popup, room: Room): void {
  const el = popup.getElement();
  if (!el) return;
  el.querySelectorAll<HTMLButtonElement>('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.act;
      if (act === 'a') { state.a = roomToPt(room); }
      else if (act === 'b') { state.b = roomToPt(room); }
      else if (act === 'copy') {
        const txt = state.map ? coordText(roomToPt(room), state.map) : '';
        void navigator.clipboard?.writeText(`${room.name} · ${txt}`).then(
          () => toast('坐标已复制', 'ok'),
          () => toast('复制失败', 'err'),
        );
        return;
      }
      viewer?.closePopup();
      renderMeasure();
      updatePanel();
      toast(act === 'a' ? `已设为起点：${room.name}` : `已设为终点：${room.name}`, 'ok');
    });
  });
}

/* ============================== 维护模式 ============================== */

function updateEditUI(): void {
  $('editBanner').hidden = !state.editMode;
  $('btnEdit').textContent = state.editMode ? '退出维护' : '维护点位';
  $('btnEdit').classList.toggle('active', state.editMode);
  const mapEl = $('map');
  mapEl.classList.toggle('editing', state.editMode);
  if (!state.editMode) {
    $('editCard').hidden = true;
    $('roomForm').hidden = true;
  }
}

function toggleEdit(): void {
  state.editMode = !state.editMode;
  state.pending = null;
  hideRoomForm();
  updateEditUI();
  renderSecretLayer();
  if (state.editMode) toast('维护模式：点击地图添加密室点位');
  else toast('已退出维护模式');
}

function openRoomForm(pt: Pt, room?: Room): void {
  state.pending = { x: pt.x, y: pt.y, room };
  showPendingMarker(pt, !!room);
  $('editCard').hidden = false;
  const form = $('roomForm');
  form.hidden = false;
  ($('rfName') as HTMLInputElement).value = room?.name || '';
  ($('rfType') as HTMLSelectElement).value = room?.type || 'key';
  ($('rfNote') as HTMLInputElement).value = room?.note || '';
  ($('rfDelete') as HTMLButtonElement).hidden = !room;
  $('rfTitle').textContent = room ? '编辑密室' : '新增密室';
  ($('rfName') as HTMLInputElement).focus();
  const stage = $('map').getBoundingClientRect();
  void stage;
}

function hideRoomForm(): void {
  $('roomForm').hidden = true;
  const card = document.getElementById('editCard');
  if (card) card.hidden = true;
  state.pending = null;
  clearPendingMarker();
}

function showPendingMarker(pt: Pt, editing: boolean): void {
  if (!viewer) return;
  clearPendingMarker();
  pendingMarker = L.marker(imgToLatLng(pt), {
    icon: L.divIcon({
      className: 'pending-pin-wrap',
      html: `<div class="pending-pin${editing ? ' editing' : ''}"></div>`,
      iconSize: [20, 20],
      iconAnchor: [10, 10],
    }),
    interactive: false,
    zIndexOffset: 1200,
  }).addTo(viewer);
}

function clearPendingMarker(): void {
  if (pendingMarker && viewer) viewer.removeLayer(pendingMarker);
  pendingMarker = null;
}

function saveRoomForm(): void {
  const p = state.pending;
  if (!p) return;
  const name = ($('rfName') as HTMLInputElement).value.trim();
  if (!name) { toast('先填一个名称', 'err'); return; }
  const type = ($('rfType') as HTMLSelectElement).value as RoomType;
  const note = ($('rfNote') as HTMLInputElement).value.trim();

  const c = ptToCanon({ x: p.x, y: p.y });
  if (p.room) {
    p.room.name = name;
    p.room.type = type;
    p.room.note = note;
    p.room.x = c.x;
    p.room.y = c.y;
    toast('已更新点位', 'ok');
  } else {
    state.rooms.push({
      id: `custom-${Date.now().toString(36)}`,
      name, type, note,
      x: c.x, y: c.y,
      custom: true,
      confidence: 'medium',
    });
    toast('已新增点位', 'ok');
  }
  saveRooms();
  hideRoomForm();
  renderSecretLayer();
}

function deleteRoom(): void {
  const p = state.pending;
  if (!p?.room) return;
  state.rooms = state.rooms.filter((r) => r.id !== p.room!.id);
  saveRooms();
  hideRoomForm();
  renderSecretLayer();
  toast('已删除点位', 'ok');
}

function exportRooms(): void {
  if (!state.map) return;
  const data = { map: state.map.id, name: state.map.name, count: state.rooms.length, rooms: state.rooms };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${state.map.id}-secrets.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('已导出 JSON', 'ok');
}

function resetRooms(): void {
  if (!state.map) return;
  if (!confirm(`恢复「${state.map.name}」的默认密室数据？你手动修改的内容会丢失。`)) return;
  localStorage.removeItem(`pmr:rooms:${state.map.id}`);
  void loadRooms(state.map.id).then(() => {
    renderSecretLayer();
    toast('已恢复默认数据', 'ok');
  });
}

/* ============================== 事件绑定 ============================== */

function bindEvents(): void {
  $('btnReset').addEventListener('click', () => {
    if (!viewer || !state.map) return;
    viewer.flyToBounds(L.latLngBounds([0, 0], [state.map.height, state.map.width]), { padding: [12, 12], duration: 0.35 });
  });
  $('btnGrid').addEventListener('click', () => {
    state.showGrid = !state.showGrid;
    $('btnGrid').setAttribute('aria-pressed', String(state.showGrid));
    updateGridVisibility();
  });
  $('btnSecrets').addEventListener('click', () => {
    state.showSecrets = !state.showSecrets;
    $('btnSecrets').setAttribute('aria-pressed', String(state.showSecrets));
    renderSecretLayer();
  });
  $('btnClear').addEventListener('click', () => {
    state.a = null; state.b = null;
    renderMeasure(); updatePanel();
  });
  $('btnHelp').addEventListener('click', () => {
    const d = $('helpDialog') as HTMLDialogElement;
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  });
  $('btnEdit').addEventListener('click', () => {
    const d = $('helpDialog') as HTMLDialogElement;
    if (d.open) d.close();
    toggleEdit();
  });
  $('btnEditClose').addEventListener('click', toggleEdit);
  $('btnEditExport').addEventListener('click', exportRooms);
  $('btnEditReset').addEventListener('click', resetRooms);
  $('rfSave').addEventListener('click', saveRoomForm);
  $('rfCancel').addEventListener('click', hideRoomForm);
  $('rfDelete').addEventListener('click', deleteRoom);

  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement;
    if (t && /INPUT|TEXTAREA|SELECT/.test(t.tagName)) {
      if (e.key === 'Escape') t.blur();
      return;
    }
    if (e.key === 'g' || e.key === 'G') $('btnGrid').click();
    else if (e.key === 's' || e.key === 'S') $('btnSecrets').click();
    else if (e.key === 'r' || e.key === 'R') $('btnReset').click();
    else if (e.key === 'Escape') {
      if (state.editMode) toggleEdit();
      else { state.a = null; state.b = null; renderMeasure(); updatePanel(); }
    }
  });

  window.addEventListener('hashchange', () => {
    const id = location.hash.replace('#', '');
    if (id && id !== state.map?.id) void selectMap(id);
  });
}

/* ============================== 杂项 ============================== */

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}

/* ============================== 启动 ============================== */

bindEvents();
void boot();

// 暴露给自动化测试
(window as unknown as { __APP: unknown }).__APP = { state, distMeters, gridRef, imgToLatLng, latLngToImg };
