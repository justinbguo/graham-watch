import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const { PNG } = createRequire(import.meta.url)('pngjs');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = resolve(root, process.argv[2] ?? 'scripts/favicon-base.png');
const destPath = resolve(root, process.argv[3] ?? 'assets/favicon.png');
const base = PNG.sync.read(readFileSync(srcPath));
const width = base.width;
const height = base.height;

const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }));
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
let layer;
try {
  await page.setContent(
    `<!doctype html><style>html,body{margin:0}</style><canvas id="c" width="${width}" height="${height}"></canvas>`,
  );
  layer = await page.evaluate(() => {
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
    ctx.font = '900 40px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#14110e';
    ctx.strokeText('W', canvas.width / 2, canvas.height / 2 + 2);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('W', canvas.width / 2, canvas.height / 2 + 2);
    return [...ctx.getImageData(0, 0, canvas.width, canvas.height).data];
  });
} finally {
  await browser.close();
}

const out = new PNG({ width, height });
for (let i = 0; i < base.data.length; i += 4) {
  const cover = layer[i + 3] / 255;
  out.data[i] = Math.round(base.data[i] * (1 - cover) + layer[i] * cover);
  out.data[i + 1] = Math.round(base.data[i + 1] * (1 - cover) + layer[i + 1] * cover);
  out.data[i + 2] = Math.round(base.data[i + 2] * (1 - cover) + layer[i + 2] * cover);
  out.data[i + 3] = 255;
}
writeFileSync(destPath, PNG.sync.write(out, { colorType: 2 }));
