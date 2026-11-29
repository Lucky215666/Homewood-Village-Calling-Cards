# Qoder Sites 静态部署说明

> 结论：站点已按「纯静态」打包好，产物在 `q0der-dist/`（约 12.5MB）。
> 根路径、子路径都能跑，不需要 Node 运行时、不需要环境变量、不需要数据库。
>
> **`q0der-dist/` 是构建产物，已在 `.gitignore` 中忽略，不入库。** 需要部署时执行
> `npm run build` 重新生成；换图时先 `npm run optimize:images`。

---

## 一、文件分工

### 业务源码（本次有改动）

`public/`（`index.html` / `app.js` / `motion.js` / `style.css`）在上一版基础上做了一轮
前端性能与降级优化，详见第三节。`server.js`、`data-villages.js`、`data-routes.js` 未改。

### 新增（部署用的构建链）

| 文件 | 作用 | 是否入库 |
|---|---|---|
| `build-static.mjs` | 生成 `q0der-dist/`：复制 `public/`、预生成接口数据、注入静态适配层、资源路径相对化、套用压缩图片 | 是 |
| `optimize-images.mjs` | 从 `public/img` 重新生成 `assets/img-optimized/`（仅在换图时需要） | 是 |
| `assets/img-optimized/` | 预压缩图片缓存（9.3MB，122 个文件：117 个响应式 WebP 变体 + 5 个站点图标）。提交后构建无需 sharp，任何机器产物一致 | 是 |
| `q0der-dist/` | 可直接上传的部署产物（约 12.5MB） | 否（`.gitignore`） |
| `qoder-sites-dist.zip` | 历史上传压缩包 | 否（`.gitignore`） |
| `QoderSites-静态部署说明.md` | 本文件 | 是 |

### 改动（仅构建入口）

`package.json` 的 `scripts` 增加三行：`build` / `build:static` / `optimize:images`。
`npm start`（`node server.js`）行为不变。

---

## 二、为什么能静态化

| 依赖 | 位置 | 静态化后的处理 |
|---|---|---|
| `GET /api/home` | `public/app.js` | 预生成到 `data/static-data.json`，由适配层返回 |
| `GET /api/village?id=xxx` | `public/app.js` | 同上，按 id 从同一份 JSON 取 |
| `/vendor/*.json` 底图 | `public/app.js` | 本来就是静态文件，原样复制 |
| 路由 | `public/app.js` 的 hash 路由（`#/v/xxx`） | 静态托管天然支持，不需要 rewrite 规则 |
| 写入接口（投稿、点亮） | 只读版已移除 | 无影响 |
| Supabase / PostgREST | 只在 `server.js` 里 | 静态版不启动 Node，用不到 |

前端只有这两个只读接口调用，没有写死的 Supabase 地址、没有 SSR、没有 cookie/session。
唯一外链是地图底图的备用 CDN，本地 `vendor/` 齐全，走不到它。

### 适配层怎么工作

`static-api.js` 在 `app.js` 之前加载，包装 `window.fetch`：

- `/api/home` → 读 `data/static-data.json` 的 `home`
- `/api/village?id=xxx` → 读 `villages[id]`，找不到保持 404 语义
- 其他请求原样放行

同时它把 `window.__STATIC_BUILD__` 置为 `true`（仅当图片缓存完整），前端据此把
`/img/x.jpg` 映射到响应式 WebP 变体 `img/x-640.webp` / `img/x-1600.webp`；
缓存不完整时该标志为 `false`，前端继续用原图，静态版不会因为缺图而破相。

---

## 三、本次前端优化（业务源码改动）

1. **图片按需加载**
   - 段落背景、名片卡封面、典型案例大图、线路配图原来在 HTML/CSS 里直接写死，
     打开页面就会把几十张大图全部下载。现在统一改成 `data-bg` + `IntersectionObserver`
     （提前 320px 预取），滚动到附近才设置 `background-image`。
   - 详情页大图与图集使用 `srcset` / `sizes`，静态版提供 640/1600 两档 WebP；
     首屏 logo 补了 `width` / `height` / `fetchpriority` / `decoding`。
   - 静态版构建时会删除原始 JPG/PNG，只保留 WebP 变体。
2. **脚本减负**
   - `echarts.min.js` 与 `app.js` 改为 `defer`，不再阻塞解析。
   - GSAP 只在桌面端、且未开启「减少动态效果」时动态 `import`；移动端不下载 GSAP，
     Hero 数字滚动改用原生 rAF 实现同样效果。
3. **地图懒初始化**
   - 地图底图 GeoJSON 与 ECharts 图表改为滚动接近地图时初始化（`initMapWhenNear`），
     首屏不再付地图的加载与渲染成本；省份缩略图同样按需绘制。
   - 增加初始化令牌，避免快速切换省份/筛选时旧请求覆盖新状态；
     地图容器增加「地图加载中…」占位。
4. **动效解耦**
   - 段落背景擦除不再依赖 GSAP，模块加载后立即接管；GSAP 加载失败时背景切换仍正常。
   - 「减少动态效果」下完全跳过 GSAP：不播放入场动画、地图用静态散点代替涟漪、
     Ken Burns 关闭。
   - 搜索 / 筛选重建列表后，通知背景层重新测量段落高度，避免擦除分界线错位。
5. **设计令牌兼容 Qoder Sites Nudge**
   - 新增 `--site-*` 变量并映射到原有 `--bg` / `--ink` / `--green` 等；
     字号、圆角、间距、动效时长支持平台按 `--site-type` / `--site-space` /
     `--site-radius` / `--site-motion` 调节，默认值与旧版视觉一致；
     各断点的字号改由 `--type-hero` / `--type-section` 统一控制。

---

## 四、怎么部署到 Qoder Sites

**方式 A：直接上传目录（最省事）**

```bash
npm run build          # 重新生成 q0der-dist/
```

把 `q0der-dist/` 整个作为站点上传。入口 `index.html`，不需要构建命令、不需要环境变量。

**方式 B：让 Qoder 跑构建**

构建命令 `npm run build`，输出目录 `q0der-dist`。产物仍是纯静态；构建机不需要 sharp
（走 `assets/img-optimized` 缓存）。

**方式 C：在 Qoder 会话里发布**

把仓库交给 Qoder，说「发布 q0der-dist 目录为站点」即可。

---

## 五、验证记录

本地无头 Chrome 实测（当前这一版）：

1. **数据**：静态数据 19 村 / 11 区县 / 96 去处 / 11 线路；首页统计显示 `19 · 11 · 96 · 11`
   （不是占位符，也不会被动画覆盖回 0）。
2. **桌面 1440×900**：首屏、名片墙（19 张）、线路（11 条）、地图、省份缩略图、筛选正常；
   控制台 0 报错，0 个 4xx/5xx；首屏图片请求 3 个，页面打开时只有 1/37 个 `data-bg`
   背景被加载，滚动后 37/37 全部按需加载成功。
3. **移动 390×844**：不加载 GSAP（`window.__gsap === null`）、Hero 数字滚动仍正确；
   地图在滚动到附近前不初始化；页面无横向溢出。
4. **减少动态效果**：不加载 GSAP、Hero 无动画、地图正常渲染、背景可读。
5. **子路径部署**：站点放在 `/preview/abc/` 下打开，样式、Logo、WebP 背景、`static-api.js`、
   `vendor/*.json` 底图全部 200，0 个 4xx/5xx。
6. **详情页**：`#/v/xiazhuang` 十个模块、时间轴、影像（6 张图）全部正常；
   线路详情浮层大图（`img/tianlu-aerial-1600.webp`）200。
7. **体积**：图片 30.7MB → 9.3MB；构建产物约 12.5MB。

---

## 六、维护规则

- **只改文案/数据**（`data-villages.js`、`data-routes.js`）：`npm run build`，
  然后重新上传 `q0der-dist/`。
- **新增或替换图片**：`npm install --no-save sharp` → `npm run optimize:images`
  → `npm run build`；`assets/img-optimized/` 的变更要一起提交。
- 删掉 `q0der-dist/static-api.js` 或 `q0der-dist/data/` 会导致页面空白，别删。
- 静态副本是快照，不会自动同步线上；QW Pages 动态版不受影响，两者可并存。
- `q0der-dist/` 不入库：每次部署前重新构建即可。

---

## 七、限制与注意

1. **业务数据仍需重新构建**：静态版不会自动更新。若将来要「不改代码就能改内容」，
   才需要方案三（Edge Function + 数据库迁移）。
2. **子路径需要末尾斜杠**：`https://host/preview/abc/` 正常；`https://host/preview/abc`
   （无斜杠）已由保护脚本自动补斜杠。
3. **图片是压缩版**：印刷级物料请用 `public/img` 原图，不用 `q0der-dist/img`。
4. **Qoder Sites 不能跑 Node**：当前只读展示用静态副本即可；恢复用户投稿等写入能力时
   才需要 Edge Function。
5. **移动端/桌面端动效在页面加载时判定一次**：加载后把窗口从桌面拖窄不会卸载 GSAP，
   反之移动端拉宽也不会补加载 GSAP；对真实用户没有影响。
