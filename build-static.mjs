/**
 * 生成 Qoder Sites / 任意静态托管可用的部署副本（不改动现有源码）。
 *
 * 用法：
 *   node build-static.mjs                   # 输出到 q0der-dist/
 *   node build-static.mjs dist-my           # 指定输出目录
 *   node build-static.mjs --no-images       # 跳过图片压缩（调试用）
 *
 * 做了什么：
 *   1. 把 public/ 原样复制到输出目录（HTML / CSS / JS / 图片 / ECharts / 底图）
 *   2. 用 data-villages.js、data-routes.js 预生成两个只读接口的数据，
 *      写进 data/static-data.json（结构与 server.js 的 /api/home、/api/village 一致）
 *   3. 往副本的 index.html 里插入 static-api.js：把 /api/* 的 fetch 重定向到本地 JSON
 *      （现有 app.js、server.js 一行都不用改，动态版照常走 Node 接口）
 *   4. 把副本里的资源引用全部改成相对路径，使站点既能部署在域名根，
 *      也能部署在 /preview/xxx/ 这类子路径下（分享链接同步修正为带子路径）
 *   5. 压缩图片（约 37MB -> 11MB），体积大或不需要时可加 --no-images 跳过
 *
 * 注意：seed 数据（data-villages.js / data-routes.js）更新后需要重新执行本脚本。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const { villages: SEED_VILLAGES, MODULE_LABELS } = require('./data-villages.js');
const { routes: SEED_ROUTES } = require('./data-routes.js');

const argv = process.argv.slice(2);
const flags = argv.filter((a) => a.startsWith('--'));
const positional = argv.filter((a) => !a.startsWith('--'));
const OUT_DIR = path.resolve(__dirname, positional[0] || 'q0der-dist');
const PUBLIC_DIR = path.join(__dirname, 'public');
// 预压缩图片缓存：由 optimize-images.mjs 生成，提交到仓库后构建就不需要 sharp，任何机器产物一致
const OPTIMIZED_DIR = path.join(__dirname, 'assets', 'img-optimized');
const OPTIMIZE_IMAGES = !flags.includes('--no-images');
const DEFAULT_MODULES = ['intro', 'history', 'culture', 'goods', 'poi', 'route', 'honor'];

/* 图片压缩是可选的：装了 sharp 才做，没装就原样复制，构建永不失败 */
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

/* ---------- 1. 生成接口数据（与 server.js 的返回结构保持一致） ---------- */

function buildHome() {
  // 与 server.js 的 VILLAGE_LIST_FIELDS 对齐：首页列表不携带正文长字段
  const list = SEED_VILLAGES.map((v) => ({
    id: v.id,
    name: v.name,
    province: v.province || '重庆市',
    county: v.county,
    town: v.town || null,
    tagline: v.tagline || null,
    tags: v.tags || [],
    lat: typeof v.lat === 'number' ? v.lat : null,
    lng: typeof v.lng === 'number' ? v.lng : null,
    coord_note: v.coord_note || 'approx',
    lit_at: v.lit_at || null,
    created_by: '旧林游资料组',
    is_seed: true,
    modules: v.modules || DEFAULT_MODULES,
    poi_count: (v.pois || []).length
  }));
  // DB: order=lit_at.asc,id.asc（Postgres 升序时 NULL 排最后）
  list.sort((a, b) => {
    if (a.lit_at === b.lit_at) return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    if (!a.lit_at) return 1;
    if (!b.lit_at) return -1;
    return a.lit_at < b.lit_at ? -1 : 1;
  });

  const counties = Array.from(new Set(list.map((v) => v.county))).sort();
  const provinces = Array.from(new Set(list.map((v) => v.province || '重庆市'))).sort();
  const tags = Array.from(new Set(list.flatMap((v) => v.tags || []))).sort();

  return {
    stats: {
      villages: list.length,
      counties: counties.length,
      pois: list.reduce((a, v) => a + v.poi_count, 0),
      routes: SEED_ROUTES.length
    },
    counties,
    provinces,
    tags,
    villages: list,
    routes: routeRows(),
    module_labels: MODULE_LABELS
  };
}

function routeRows() {
  return SEED_ROUTES.map((r) => ({
    id: r.id,
    title: r.title,
    region: r.region || null,
    days: r.days || 1,
    season: r.season || null,
    summary: r.summary || null,
    nodes: r.nodes || [],
    provenance: r.provenance || null,
    caveat: r.caveat || null,
    source: r.source || null,
    sort: r.sort || 0
  })).sort((a, b) => a.sort - b.sort);
}

function buildVillage(id) {
  const village = SEED_VILLAGES.find((v) => v.id === id);
  if (!village) return null;

  // 与 server.js 的 villageRows 种子列对齐（select=* 返回的即这些列）
  const row = {
    id: village.id,
    name: village.name,
    province: village.province || '重庆市',
    county: village.county,
    town: village.town || null,
    tagline: village.tagline || null,
    tags: village.tags || [],
    lat: typeof village.lat === 'number' ? village.lat : null,
    lng: typeof village.lng === 'number' ? village.lng : null,
    coord_note: village.coord_note || 'approx',
    intro: village.intro || null,
    history: village.history || null,
    culture: village.culture || null,
    goods: village.goods || null,
    honors: village.honors || null,
    sources: village.sources || null,
    modules: village.modules || DEFAULT_MODULES,
    is_seed: true,
    created_by: '旧林游资料组',
    lit_at: village.lit_at || null
  };

  const pois = (village.pois || []).map((p) => ({
    id: p.id,
    village_id: village.id,
    name: p.name,
    kind: p.kind || '景点',
    descr: p.descr || null,
    grade: p.grade || null,
    sort: p.sort || 0
  })).sort((a, b) => a.sort - b.sort);

  const persons = (village.persons || []).map((p) => ({
    id: p.id,
    village_id: village.id,
    name: p.name,
    era: p.era || null,
    kind: p.kind || null,
    title: p.title || null,
    bio: p.bio || null,
    anecdote: p.anecdote || null,
    source: p.source || null,
    sort: p.sort || 0
  })).sort((a, b) => a.sort - b.sort);

  // 与 server.js 的关联线路规则一致：乡镇 / 区县 / 村名出现在线路的 region+title+summary 里
  const routes = routeRows().filter((r) => {
    const hay = (r.region || '') + ' ' + (r.title || '') + ' ' + (r.summary || '');
    return (village.town && hay.includes(village.town))
      || (village.county && hay.includes(village.county))
      || hay.includes(village.name);
  });

  return {
    village: Object.assign({}, row, { modules: row.modules && row.modules.length ? row.modules : DEFAULT_MODULES }),
    pois,
    routes,
    persons,
    module_labels: MODULE_LABELS
  };
}

/* ---------- 2. 静态数据 + fetch 重定向 ---------- */

const SHIM = `/* 静态部署适配层：由 build-static.mjs 生成，请勿手改。
   把现有 app.js 对 /api/home、/api/village?id= 的请求重定向到 data/static-data.json。
   这样动态版与静态版共用同一份 app.js，无需分叉。 */
window.__STATIC_BUILD__ = __STATIC_IMAGES_READY__;
(function () {
  var nativeFetch = window.fetch.bind(window);
  var dataUrl = new URL('data/static-data.json', document.baseURI).href;
  var pending = null;

  function load() {
    if (!pending) {
      pending = nativeFetch(dataUrl, { cache: 'no-cache' }).then(function (res) {
        if (!res.ok) throw new Error('静态数据加载失败：' + res.status);
        return res.json();
      });
    }
    return pending;
  }

  function jsonResponse(body, status) {
    return new Response(JSON.stringify(body), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
    });
  }

  window.fetch = function (input, init) {
    var raw = typeof input === 'string' ? input : (input && input.url) || '';
    var url;
    try { url = new URL(raw, document.baseURI); } catch (e) { return nativeFetch(input, init); }

    if (url.origin === window.location.origin) {
      if (url.pathname === '/api/home') {
        return load().then(function (d) { return jsonResponse(d.home); });
      }
      if (url.pathname === '/api/village') {
        var id = (url.searchParams.get('id') || '').trim();
        if (!id) return Promise.resolve(jsonResponse({ error: '缺少 id' }, 400));
        return load().then(function (d) {
          var hit = d.villages[id];
          return hit ? jsonResponse(hit) : jsonResponse({ error: '未找到该乡村名片' }, 404);
        });
      }
    }
    return nativeFetch(input, init);
  };
})();
`;

/* ---------- 3. 复制 public/ ---------- */

function copyPublic() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.cpSync(PUBLIC_DIR, OUT_DIR, {
    recursive: true,
    filter: (src) => !/\.DS_Store$|Thumbs\.db$/.test(src)
  });
}

/* ---------- 4. 资源引用改为相对路径（根路径 / 子路径都能跑） ---------- */

/**
 * 只改“资源路径”，不动业务路由：
 *   /img/...、/vendor/...、/style.css、/app.js  -> 相对路径
 *   /api/*（适配层按 pathname 匹配，必须保持根绝对）
 *   #/v/... 哈希路由（不经过服务器）
 */
function relativizeAssets() {
  const report = [];

  // index.html：src="/x"、href="/x" -> src="x"
  const indexPath = path.join(OUT_DIR, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const beforeHtml = html;
  html = html.replace(/(\s(?:src|href))="\/(?!\/)/g, '$1="');
  html = html.replace(/(\sdata-bg)="\/(?!\/)/g, '$1="');
  fs.writeFileSync(indexPath, html);
  report.push('index.html 相对化 ' + (html === beforeHtml ? '0' : 'ok'));

  // app.js / motion.js：去掉 '...' 字符串里的前导斜杠（仅 /img/ 与 /vendor/）
  for (const file of ['app.js', 'motion.js']) {
    const p = path.join(OUT_DIR, file);
    if (!fs.existsSync(p)) continue;
    let src = fs.readFileSync(p, 'utf8');
    const before = src;
    src = src.replace(/(['"])\/(img|vendor)\//g, '$1$2/');
    // 分享链接：原先 location.origin + '/#/v/' 在子路径部署时会丢掉前缀，改成基于 base 的绝对地址
    src = src.replace(
      "location.origin + '/#/v/'",
      "(new URL('#/v/', document.baseURI)).href"
    );
    if (src !== before) fs.writeFileSync(p, src);
    report.push(file + ' 相对化 ' + (src === before ? '0' : 'ok'));
  }

  // style.css：url('../img/x') 相对 CSS 文件解析，根路径恰好正确、子路径会指到上一级，改成同目录相对
  const cssPath = path.join(OUT_DIR, 'style.css');
  if (fs.existsSync(cssPath)) {
    let css = fs.readFileSync(cssPath, 'utf8');
    const before = css;
    css = css.replace(/url\((['"]?)\.\.\/(img\/)/g, 'url($1$2');
    if (css !== before) fs.writeFileSync(cssPath, css);
    report.push('style.css 相对化 ' + (css === before ? '0' : 'ok'));
  }

  // 自检：不允许残留根绝对资源引用
  const leftovers = [];
  const textFiles = ['index.html', 'app.js', 'motion.js', 'style.css'];
  const patterns = [
    /(?:src|href|data-bg)="\/(?!\/)/,
    /['"]\/(?:img|vendor)\//,
    /url\(['"]?\.\.\/img\//
  ];
  for (const f of textFiles) {
    const p = path.join(OUT_DIR, f);
    if (!fs.existsSync(p)) continue;
    const text = fs.readFileSync(p, 'utf8');
    if (patterns.some((re) => re.test(text))) leftovers.push(f);
  }
  if (leftovers.length) {
    throw new Error('以下文件仍有根绝对资源引用，子路径部署会 404：' + leftovers.join(', '));
  }

  return report;
}

/* ---------- 4b. 静态版首屏背景使用响应式 WebP ---------- */

function applyStaticImageCss(imagesReady) {
  if (!imagesReady) return;
  const cssPath = path.join(OUT_DIR, 'style.css');
  let css = fs.readFileSync(cssPath, 'utf8');
  css = css.replace(/url\((['"]?)img\/bg-scenery\.png\1\)/g, "url('img/bg-scenery-1600.webp')");
  css += `\n/* 静态部署：移动端首屏使用较小背景，减少解码内存。 */\n@media (max-width:920px){.hero .sec-bg{background-image:url('img/bg-scenery-960.webp')}}\n`;
  fs.writeFileSync(cssPath, css);
}

/* ---------- 5. 注入适配层与「子路径补斜杠」保护 ---------- */

const BASE_GUARD = `<script>/* 子路径部署保护：地址末尾缺少 / 时补上，避免相对资源被解析到上一级。仅在纯目录路径下触发，不改变正常访问。 */
(function(){var p=location.pathname,l=p.slice(p.lastIndexOf('/')+1);
if(l&&l.indexOf('.')===-1){try{history.replaceState(null,'',p+'/'+location.search+location.hash)}catch(e){}}})();</script>
`;

function patchIndex(imagesReady) {
  const file = path.join(OUT_DIR, 'index.html');
  let html = fs.readFileSync(file, 'utf8');
  let changed = false;

  if (imagesReady) {
    const beforeLogo = html;
    html = html.replace(/(src=")img\/logo\.png(\?v=2"?)/g, '$1img/logo-160.webp$2');
    if (html !== beforeLogo) changed = true;

    if (!html.includes('bg-scenery-1600.webp')) {
      const styleLink = html.match(/<link rel="stylesheet"[^>]+>/);
      if (styleLink) {
        const preload = `<link rel="preload" as="image" href="img/bg-scenery-1600.webp" media="(min-width: 921px)">\n<link rel="preload" as="image" href="img/bg-scenery-960.webp" media="(max-width: 920px)">`;
        html = html.replace(styleLink[0], styleLink[0] + '\n' + preload);
        changed = true;
      }
    }
  }

  // 保护脚本必须在任何 <link>/<script> 之前执行，但又要让 charset 先声明，避免编码误判
  if (!html.includes('子路径部署保护')) {
    const charset = /<meta charset="utf-8">\s*/;
    if (!charset.test(html)) throw new Error('index.html 里找不到 charset 声明');
    html = html.replace(charset, (m) => m + BASE_GUARD);
    changed = true;
  }

  // 适配层必须在 app.js 之前执行
  if (!html.includes('static-api.js')) {
    const anchor = html.match(/[ \t]*<script src="app\.js[^"]*"[^>]*><\/script>/);
    if (!anchor) throw new Error('index.html 里找不到 app.js 的 script 标签');
    html = html.replace(anchor[0], '  <script src="static-api.js"></script>\n' + anchor[0]);
    changed = true;
  }

  if (changed) fs.writeFileSync(file, html);
  return changed;
}

/* ---------- 6. 图片压缩 ---------- */

/**
 * 优先使用 assets/img-optimized/ 里的预压缩图片：
 * 这样即使构建机没装 sharp，产物也是同一份 13MB，而不是 41MB。
 * 只有缓存缺失时才现场压缩（需要 sharp）；两者都没有就原样复制。
 */
function applyOptimizedCache() {
  if (!fs.existsSync(OPTIMIZED_DIR)) return { cached: 0, ready: false, expected: [] };
  const distImg = path.join(OUT_DIR, 'img');
  const sourceImg = path.join(PUBLIC_DIR, 'img');
  const expected = [];
  const replaceable = [];

  for (const name of fs.readdirSync(sourceImg)) {
    const ext = path.extname(name).toLowerCase();
    if (name === 'logo.png') {
      expected.push('logo-160.webp');
      replaceable.push(name);
    } else if (name === 'bg-scenery.png' || /^m-[a-z0-9-]+\.png$/i.test(name)) {
      const base = name.replace(/\.png$/i, '');
      expected.push(`${base}-960.webp`, `${base}-1600.webp`);
      replaceable.push(name);
    } else if ((ext === '.jpg' || ext === '.jpeg' || ext === '.png')
      && !/^(favicon-|apple-touch-icon|icon-512)/i.test(name)) {
      const base = name.replace(/\.(jpe?g|png)$/i, '');
      expected.push(`${base}-640.webp`, `${base}-1600.webp`);
      replaceable.push(name);
    }
  }

  let cached = 0;
  for (const name of fs.readdirSync(OPTIMIZED_DIR)) {
    const src = path.join(OPTIMIZED_DIR, name);
    const dst = path.join(distImg, name);
    if (!fs.statSync(src).isFile()) continue;
    const isVariant = /-(?:640|960|1600)\.webp$/i.test(name) || name === 'logo-160.webp';
    if (isVariant || fs.existsSync(dst)) {
      fs.copyFileSync(src, dst);
      cached += 1;
    }
  }

  const ready = expected.every((name) => fs.existsSync(path.join(OPTIMIZED_DIR, name))
    && fs.existsSync(path.join(distImg, name)));
  if (ready) {
    // 静态版只保留 WebP 变体；原始照片不再进入部署包。
    replaceable.forEach((name) => {
      const file = path.join(distImg, name);
      if (fs.existsSync(file)) fs.rmSync(file);
    });
  }
  return { cached, ready, expected };
}

async function optimizeImages() {
  if (!OPTIMIZE_IMAGES) return { skipped: '--no-images' };
  if (!sharp) return { skipped: '未安装 sharp（图片原样复制）' };

  const dir = path.join(OUT_DIR, 'img');
  let before = 0;
  let after = 0;
  let touched = 0;

  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (!st.isFile()) continue;
    before += st.size;
    const ext = path.extname(name).toLowerCase();
    let out = null;

    if ((ext === '.jpg' || ext === '.jpeg') && st.size > 40 * 1024) {
      out = await sharp(p)
        .rotate()
        .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 78, mozjpeg: true, progressive: true })
        .toBuffer();
    } else if (ext === '.png' && st.size > 20 * 1024) {
      // 站内 PNG 都是照片类底纹（使用时叠了很重的蒙版/透明度），
      // 调色板量化 + 降采样在这一步体积收益最大，肉眼几乎无差。
      out = await sharp(p)
        .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true, quality: 82, effort: 8 })
        .toBuffer();
    }

    if (out && out.length < st.size) {
      fs.writeFileSync(p, out);
      after += out.length;
      touched += 1;
    } else {
      after += st.size;
    }
  }

  return { before, after, touched };
}

/* ---------- 7. 数据文件 ---------- */

function writeData(payload, imagesReady) {
  const dataDir = path.join(OUT_DIR, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'static-data.json');
  fs.writeFileSync(file, JSON.stringify(payload));
  fs.writeFileSync(path.join(OUT_DIR, 'static-api.js'), SHIM.replace('__STATIC_IMAGES_READY__', String(imagesReady)));
  return fs.statSync(file).size;
}

function dirSize(dir) {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

/* ---------- 执行 ---------- */

const payload = buildPayload();
function buildPayload() {
  const villages = {};
  for (const v of SEED_VILLAGES) villages[v.id] = buildVillage(v.id);
  return { generated_at: new Date().toISOString(), home: buildHome(), villages };
}

copyPublic();
const rel = relativizeAssets();
const cache = OPTIMIZE_IMAGES ? applyOptimizedCache() : { cached: 0, ready: false };
applyStaticImageCss(cache.ready);
const dataSize = writeData(payload, cache.ready);
patchIndex(cache.ready);
const img = cache.cached ? { cached: cache.cached, ready: cache.ready } : await optimizeImages();

const missing = Object.entries(payload.villages).filter(([, v]) => !v).map(([k]) => k);
if (missing.length) throw new Error('以下村的数据生成失败：' + missing.join(', '));

const total = dirSize(OUT_DIR);
const kb = (n) => (n / 1024).toFixed(0) + 'KB';
const mb = (n) => (n / 1024 / 1024).toFixed(1) + 'MB';

console.log('[static] 输出目录：' + path.relative(process.cwd(), OUT_DIR));
console.log('[static] 乡村 ' + payload.home.villages.length
  + ' 个 · 去处 ' + payload.home.stats.pois
  + ' 个 · 线路 ' + payload.home.routes.length
  + ' 条 · 区县 ' + payload.home.stats.counties + ' 个');
console.log('[static] 数据文件 data/static-data.json：' + kb(dataSize));
console.log('[static] 路径处理：' + rel.join(' · '));
if (img.cached) {
  console.log('[static] 图片：使用预压缩缓存 assets/img-optimized（' + img.cached + ' 个文件，响应式 WebP ' + (img.ready ? '就绪' : '未完整启用') + '）');
} else if (img.skipped) {
  console.log('[static] 图片：跳过（' + img.skipped + '）');
} else {
  console.log('[static] 图片：' + mb(img.before) + ' -> ' + mb(img.after)
    + '（压缩 ' + img.touched + ' 张）');
}
console.log('[static] 总体积：' + mb(total));
console.log('[static] 已完成：把该目录整个上传到静态托管即可（根路径或子路径都能跑），无需 Node 运行时与数据库');
