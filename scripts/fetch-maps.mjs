#!/usr/bin/env node
/**
 * 下载 KRAFTON 官方地图素材（pubg/api-assets，Git LFS），压缩成 WebP。
 *
 * 用法：
 *   node scripts/fetch-maps.mjs            # 全量（约 900MB 下载，产物 10-25MB）
 *   node scripts/fetch-maps.mjs erangel    # 只处理指定地图
 *   node scripts/fetch-maps.mjs --low      # 用 819px 低清版（快速体验）
 *
 * 素材来源：https://github.com/pubg/api-assets (PUBG Developer Terms of Use)
 */
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(ROOT, '.cache');
const OUT = path.join(ROOT, 'public', 'maps');
const DATA = path.join(ROOT, 'public', 'data');

/** 官方地图清单：id / 素材名 / 中文名 / 英文名 / 边长(米) / 输出最长边 */
const MAPS = [
  { id: 'erangel', asset: 'Erangel', name: '艾伦格', en: 'Erangel', sizeM: 8000, maxDim: 2048 },
  { id: 'miramar', asset: 'Miramar', name: '米拉玛', en: 'Miramar', sizeM: 8000, maxDim: 2048 },
  { id: 'taego', asset: 'Taego', name: '泰戈', en: 'Taego', sizeM: 8000, maxDim: 2048 },
  { id: 'deston', asset: 'Deston', name: '德斯顿', en: 'Deston', sizeM: 8000, maxDim: 2048 },
  { id: 'rondo', asset: 'Rondo', name: '荣都', en: 'Rondo', sizeM: 8000, maxDim: 2048 },
  { id: 'vikendi', asset: 'Vikendi', name: '维寒迪', en: 'Vikendi', sizeM: 8000, maxDim: 2048 },
];

const LOW = process.argv.includes('--low');
const only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const selected = only.length ? MAPS.filter((m) => only.includes(m.id)) : MAPS;

const BASE = 'https://media.githubusercontent.com/media/pubg/api-assets/master/Assets/Maps';

function assetUrl(m) {
  const suffix = LOW ? '_Main_No_Text_Low_Res.png' : '_Main_No_Text_High_Res.png';
  return `${BASE}/${m.asset}${suffix}`;
}

async function exists(p) {
  try { await stat(p); return true; } catch { return false; }
}

async function download(m) {
  const file = path.join(CACHE, `${m.asset}${LOW ? '_low' : ''}.png`);
  if (await exists(file)) {
    const s = await stat(file);
    if (s.size > 200 * 1024) return file; // 已有缓存
  }
  const url = assetUrl(m);
  console.log(`[download] ${m.name} <- ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} ${url}`);
  const total = Number(res.headers.get('content-length') || 0);
  let got = 0, lastLog = 0;
  const t0 = Date.now();
  await pipeline(
    res.body,
    new (await import('node:stream')).Transform({
      transform(chunk, _enc, cb) {
        got += chunk.length;
        const now = Date.now();
        if (now - lastLog > 4000) {
          lastLog = now;
          const pct = total ? ((got / total) * 100).toFixed(1) + '%' : '';
          console.log(`  ${(got / 1048576).toFixed(1)}MB ${pct} ${(got / 1048576 / ((now - t0) / 1000)).toFixed(1)}MB/s`);
        }
        cb(null, chunk);
      },
    }),
    createWriteStream(file)
  );
  return file;
}

async function processMap(m) {
  const src = await download(m);
  const target = Math.min(m.maxDim, 2048);
  const img = sharp(src, { limitInputPixels: false });
  const meta = await img.metadata();
  const width = LOW ? meta.width : Math.min(target, meta.width);
  const outFile = path.join(OUT, `${m.id}.webp`);
  await img
    .resize({ width, kernel: 'lanczos3' })
    .webp({ quality: 82, effort: 5 })
    .toFile(outFile);
  // 低清 / 中清占位图，用于三级渐进加载
  const lowFile = path.join(OUT, `${m.id}-512.webp`);
  const midFile = path.join(OUT, `${m.id}-1024.webp`);
  await sharp(outFile).resize({ width: 512, kernel: 'lanczos3' }).webp({ quality: 70, effort: 5 }).toFile(lowFile);
  await sharp(outFile).resize({ width: 1024, kernel: 'lanczos3' }).webp({ quality: 75, effort: 5 }).toFile(midFile);

  const outMeta = await sharp(outFile).metadata();
  const size = (await stat(outFile)).size;
  const lowSize = (await stat(lowFile)).size;
  const midSize = (await stat(midFile)).size;
  console.log(`[done] ${m.id}: ${meta.width}->${outMeta.width}, 512:${(lowSize/1024).toFixed(0)}KB 1024:${(midSize/1024).toFixed(0)}KB 高清:${(size/1048576).toFixed(2)}MB`);
  return {
    id: m.id,
    name: m.name,
    en: m.en,
    sizeM: m.sizeM,
    image: `maps/${m.id}.webp`,
    images: {
      low: `maps/${m.id}-512.webp`,
      mid: `maps/${m.id}-1024.webp`,
      high: `maps/${m.id}.webp`,
    },
    width: outMeta.width,
    height: outMeta.height,
    bytes: size,
  };
}

async function main() {
  await mkdir(CACHE, { recursive: true });
  await mkdir(OUT, { recursive: true });
  await mkdir(DATA, { recursive: true });

  const results = [];
  for (const m of selected) {
    try {
      results.push(await processMap(m));
    } catch (e) {
      console.error(`[FAIL] ${m.id}: ${e.message}`);
    }
  }

  // 增量合并地图清单（只处理指定地图时保留其它条目）
  const indexPath = path.join(DATA, 'maps.json');
  let index = { maps: [], generatedAt: null };
  if (await exists(indexPath)) {
    try { index = JSON.parse(await readFile(indexPath, 'utf8')); } catch { /* ignore */ }
  }
  const byId = new Map(index.maps.map((x) => [x.id, x]));
  for (const r of results) byId.set(r.id, r);
  const order = MAPS.map((m) => m.id);
  index.maps = order.map((id) => byId.get(id)).filter(Boolean);
  index.generatedAt = new Date().toISOString();
  index.lowRes = LOW;
  await writeFile(indexPath, JSON.stringify(index, null, 2) + '\n');
  console.log(`[index] ${index.maps.length} maps -> public/data/maps.json`);
}

main().catch((e) => { console.error(e); process.exit(1); });
