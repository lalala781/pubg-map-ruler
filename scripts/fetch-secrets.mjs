#!/usr/bin/env node
/**
 * 生成密室点位数据。
 *
 * 来源：PUBGIntel 交互地图（社区从游戏文件解包，点位为 8×8 km 世界坐标）。
 * 说明：KRAFTON 官方不公布密室坐标，这些点位属于社区整理，仅作参考；
 *       工具内置「维护模式」可自行校正/补充。
 *
 * 输出：public/data/secrets/{mapId}.json（坐标为 4096px 底图像素）
 */
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'data', 'secrets');
const IMG = 4096;

const MAPS = [
  { id: 'erangel', slug: 'erangel', name: '艾伦格', type: 'key', note: '需密室钥匙；艾伦格 Pochinki 教堂地下室另有无需钥匙的房间' },
  { id: 'miramar', slug: 'miramar', name: '米拉玛', type: 'key', note: '需密室钥匙，入口多在废弃矿洞' },
  { id: 'taego', slug: 'taego', name: '泰戈', type: 'key', note: '需密室钥匙' },
  { id: 'deston', slug: 'deston', name: '德斯顿', type: 'security-door', note: '安全门，需安全钥匙；德斯顿安全门较多，社区数据仅收录部分，可在维护模式补充' },
  { id: 'rondo', slug: 'rondo', name: '荣都', type: 'key', note: '需密室钥匙，房间有四扇门' },
  { id: 'vikendi', slug: 'vikendi', name: '维寒迪', type: 'key', note: '需安全钥匙' },
];

function gridRef(x, y) {
  const n = 8;
  const col = Math.min(n - 1, Math.max(0, Math.floor((x / IMG) * n)));
  const row = Math.min(n - 1, Math.max(0, Math.floor((y / IMG) * n)));
  return String.fromCharCode(65 + col) + (row + 1);
}

async function fetchData(slug) {
  const url = `https://www.pubgintel.com/maps/${slug}_data2.js`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; pubg-map-ruler/0.1)' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  const text = await res.text();
  const world = Number((text.match(/"world":(\d+)/) || [])[1]);
  const raw = (text.match(/"secretRooms":(\[[^\]]*\])/) || [])[1];
  if (!world || !raw) return [];
  const flat = JSON.parse(raw);
  let x = 0, y = 0;
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) {
    x += flat[i];
    y += flat[i + 1];
    // 原始为 world-cm/10，解码后乘 10 得到 cm
    pts.push({ x: (x * 10 / world) * IMG, y: (y * 10 / world) * IMG });
  }
  return pts;
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const only = process.argv.slice(2);
  for (const m of MAPS) {
    if (only.length && !only.includes(m.id)) continue;
    const pts = await fetchData(m.slug);
    const sorted = pts
      .map((p) => ({ ...p, row: Math.floor((p.y / IMG) * 8), col: Math.floor((p.x / IMG) * 8) }))
      .sort((a, b) => a.row - b.row || a.col - b.col || a.x - b.x);

    const rooms = sorted.map((p, i) => ({
      id: `${m.id}-secret-${i + 1}`,
      name: `密室 #${i + 1} · ${gridRef(p.x, p.y)}`,
      type: m.type,
      x: +p.x.toFixed(1),
      y: +p.y.toFixed(1),
      note: m.note,
      source: 'PUBGIntel（社区解包）',
      confidence: 'medium',
    }));

    const data = {
      map: m.id,
      name: m.name,
      source: 'PUBGIntel community map data (datamined coordinates)',
      note: 'KRAFTON 不公布精确坐标；本数据为社区整理，版本更新后可能失效，可在维护模式中校正。',
      version: '2026-12',
      count: rooms.length,
      rooms,
    };
    await writeFile(path.join(OUT, `${m.id}.json`), JSON.stringify(data, null, 2) + '\n');
    console.log(`${m.id}: ${rooms.length} rooms -> public/data/secrets/${m.id}.json`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
