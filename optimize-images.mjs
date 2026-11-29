/**
 * 重新生成 assets/img-optimized/（静态部署专用图片缓存）。
 *
 * 用法：node optimize-images.mjs
 * 需要 sharp：npm install --no-save sharp
 *
 * 输出规则：
 *   - 村貌照片：<name>-640.webp（卡片缩略图）+ <name>-1600.webp（详情大图）
 *   - 段落背景：<name>-960.webp（移动端）+ <name>-1600.webp（桌面端）
 *   - Logo：logo-160.webp
 *   - 站点图标：保留 PNG / ICO，必要时做无损尺寸优化
 *
 * 构建时只打包 WebP 变体，不再携带原始 JPG / PNG 照片，显著减少首屏请求与总体积。
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

let sharp;
try {
  sharp = require('sharp');
} catch (e) {
  console.error('缺少 sharp。先执行：npm install --no-save sharp');
  process.exit(1);
}

const SRC = path.join(__dirname, 'public', 'img');
const OUT = path.join(__dirname, 'assets', 'img-optimized');

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const isBackground = (name) => name === 'bg-scenery.png' || /^m-[a-z0-9-]+\.png$/i.test(name);
const isIcon = (name) => /^(favicon-|apple-touch-icon|icon-512)/i.test(name);
const isPhoto = (name) => /\.(jpe?g|png)$/i.test(name) && !isBackground(name) && !isIcon(name) && name !== 'logo.png';

let sourceBytes = 0;
let outputBytes = 0;
let variants = 0;

async function writeVariant(src, name, width, quality) {
  const out = await sharp(src)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .webp({ quality, effort: 6 })
    .toBuffer();
  fs.writeFileSync(path.join(OUT, name), out);
  outputBytes += out.length;
  variants += 1;
}

for (const name of fs.readdirSync(SRC).sort()) {
  const src = path.join(SRC, name);
  const st = fs.statSync(src);
  if (!st.isFile()) continue;
  sourceBytes += st.size;

  if (name === 'logo.png') {
    await writeVariant(src, 'logo-160.webp', 160, 88);
    continue;
  }

  if (isBackground(name)) {
    const base = name.replace(/\.png$/i, '');
    await writeVariant(src, `${base}-960.webp`, 960, 72);
    await writeVariant(src, `${base}-1600.webp`, 1600, 74);
    continue;
  }

  if (isPhoto(name)) {
    const base = name.replace(/\.(jpe?g|png)$/i, '');
    await writeVariant(src, `${base}-640.webp`, 640, 74);
    await writeVariant(src, `${base}-1600.webp`, 1600, 78);
    continue;
  }

  if (isIcon(name)) {
    if (st.size <= 50 * 1024) {
      fs.copyFileSync(src, path.join(OUT, name));
      outputBytes += st.size;
    } else {
      const out = await sharp(src)
        .rotate()
        .resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true })
        .png({ compressionLevel: 9, palette: true, quality: 90, effort: 8 })
        .toBuffer();
      fs.writeFileSync(path.join(OUT, name), out);
      outputBytes += out.length;
    }
    continue;
  }

  // 其他资源保持原样，避免遗漏未来新增的图标或透明素材。
  fs.copyFileSync(src, path.join(OUT, name));
  outputBytes += st.size;
}

const mb = (n) => (n / 1024 / 1024).toFixed(1) + 'MB';
console.log('[img] ' + path.relative(__dirname, OUT));
console.log(`[img] 原始图片 ${mb(sourceBytes)} -> WebP/图标缓存 ${mb(outputBytes)}（${variants} 个响应式变体）`);
