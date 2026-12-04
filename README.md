# PUBG 地图测距

![screenshot](docs/screenshot.png)

在 6 张 8×8 km 的 PUBG 地图上量**起点到终点的直线距离**，并标注各地图的**密室 / 安全门**点位。

纯前端、无后端，构建产物是静态文件，可直接部署到 GitHub Pages。

## 功能

- 6 张 8×8 km 地图：艾伦格、米拉玛、泰戈、德斯顿、荣都、维寒迪
- 三级渐进加载：512 低清先出图 → 1024 → 2048 高清，弱网也能快速看到地图
- 点一下起点、再点一下终点，右上角实时显示米数、100m 格数、方位角、ΔX / ΔY
- 起点固定（点第三下可重选），终点圆点可拖动微调；滚轮缩放、拖动平移；一键清除标记
- 起点周围显示**半径 700m 射程圈**；超出时线段变红、标出「最远可打」点并提示超出多少米
- 100m / 1km 网格叠加，默认关闭（点「网格」或按 G 打开，放大后显示 100m 细网格）
- 密室点位图层：按类型区分（钥匙密室 / 无钥匙 / 安全门），点击图钉可一键设为起点 / 终点
- 维护模式（入口在右下角「维护点位」）：点击地图新增点位、拖动校正、删除、导出 JSON、恢复默认
- 移动端适配；所有计算在本机完成

## 本地运行

```bash
npm install
npm run fetch-maps      # 下载官方高清地图并压缩（约 560MB 下载，产物 ~5.5MB）
npm run dev             # http://127.0.0.1:5173
```

只更新某一张图：

```bash
node scripts/fetch-maps.mjs erangel
```

重新生成密室点位数据（来源见下）：

```bash
node scripts/fetch-secrets.mjs
```

## 构建

```bash
npm run build           # 输出 dist/
npm run preview         # 本地预览构建产物
```

`vite.config.ts` 里 `base: './'`，所以 `dist/` 放在任意子路径下都能用。

## 部署到 GitHub Pages

1. 把仓库推到 GitHub（默认分支 `main`）。
2. 仓库 **Settings → Pages → Build and deployment → Source** 选 **GitHub Actions**。
3. 推送后 `.github/workflows/deploy.yml` 会自动构建并发布。

> 地图图片在 `public/maps/`，体积约 5.5MB，会一起进入仓库。每张 0.5–1MB，首屏只加载当前地图。

## 数据来源与声明

- **地图素材**：KRAFTON 官方 [PUBG API Assets](https://github.com/pubg/api-assets)（`Assets/Maps/*_Main_No_Text_High_Res.png`），按 PUBG 开发者条款 / 玩家创作政策使用，页面已署名。素材版权归 KRAFTON 所有。
- **地图尺寸**：官方 8×8 km，图片按全图范围换算，1 像素 ≈ 3.91 米（2048px 底图）。
- **密室坐标**：KRAFTON 不公布精确坐标。本项目使用 [PUBGIntel](https://www.pubgintel.com/pubg-maps) 的社区解包数据（`*_data2.js` 中的 `secretRooms`），按世界坐标换算为图片像素；点位属于社区整理，版本更新后可能失效。
- 本工具为玩家自制，与 KRAFTON / PUBG 官方无关，非商用。

## 目录

```
.
├─ index.html
├─ src/
│  ├─ main.ts          # 地图、测距、密室、维护模式
│  └─ styles.css
├─ scripts/
│  ├─ fetch-maps.mjs   # 官方高清图 → 2048 WebP → public/maps + maps.json
│  └─ fetch-secrets.mjs# 社区密室点位 → public/data/secrets/*.json
├─ public/
│  ├─ maps/*.webp
│  └─ data/
│     ├─ maps.json
│     └─ secrets/*.json
└─ .github/workflows/deploy.yml
```

## 已知限制

- 距离按地图平面直线计算，不含地形起伏。
- 密室点位来自社区解包，可能因版本更新偏移或失效；用「维护」模式校正后，改动只存在当前浏览器，导出 JSON 后可回写到 `public/data/secrets/`。
- 德斯顿的安全门在社区数据里只收录到 1 个（官方未公布坐标），其余可用维护模式补充。
- 底图为 2048px（约 3.91m/px），点击误差通常 ±8m 内。
