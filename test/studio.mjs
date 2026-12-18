// Dev helper: node test/studio.mjs <outDir> <model[,model...]> [views] [w] [h] [far] [tint r,g,b] [dmg] [burn]
// Renders each model on a plain floor from fixed angles: <outDir>/<model>_<view>.png
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2], models = (process.argv[3] || 'pickupGeo').split(',');
const VIEWS = {
  front: [0, 4, 8.2, 1.0], f34: [32, 7, 10.5, 0.95], side: [90, 3, 12.5, 0.95], r34: [148, 8, 10.5, 0.95], rear: [180, 4, 8.2, 1.0],
  top: [90, 80, 14, 0.9], face: [22, 5, 5.2, 1.0, undefined, 2.3], tail: [160, 6, 5.2, 1.0, undefined, -2.3], f60: [60, 6, 10.5, 0.95],
  low: [38, 1, 8, 0.8], rside: [112, 4, 5.5, 0.95, undefined, -2.0], wheel: [80, 4, 4.2, 0.7, undefined, 1.9], nose: [90, 2, 4.5, 0.95, undefined, 2.2], hi: [35, 28, 10.5, 0.9],
};
const views = (process.argv[4] || 'f34,side,r34,front,rear').split(',');
const w = +process.argv[5] || 960, h = +process.argv[6] || 540;
const far = process.argv[7] === '1', tint = process.argv[8] ? process.argv[8].split(',').map(Number) : null;
const dmg = +process.argv[9] || 0, burn = +process.argv[10] || 0;
mkdirSync(out, { recursive: true });
const res = await build({ entryPoints: [root + '/test/studio-entry.js'], bundle: true, format: 'iife', target: 'es2020', write: false, logLevel: 'warning' });
const html = out + '/studio.html';
writeFileSync(html, '<!doctype html><meta charset="utf-8"><body><script>' + res.outputFiles[0].text.replace(/<\/script/gi, '<\\/script') + '</script>');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const errs = [];
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(t)) errs.push(`[${m.type()}] ${t.slice(0, 1800)}`); else if (m.type() === 'log') console.log('LOG', t.slice(0, 2000)); });
page.on('pageerror', (e) => errs.push('[pageerror] ' + (e.stack || e.message).slice(0, 1500)));
await page.goto('file://' + html);
await page.waitForFunction(() => window.studio && window.studio.ready, null, { timeout: 60000 });
for (const m of models) {
  const info = await page.evaluate(([m, far, tint, dmg, burn]) => window.studio.show(m, far, tint, dmg, burn), [m, far, tint, dmg, burn]);
  console.log(m, JSON.stringify(info));
  for (const v of views) {
    await page.evaluate((a) => window.studio.view(...a), VIEWS[v]);
    await page.screenshot({ path: `${out}/${m}_${v}.png` });
  }
}
console.log(errs.length ? errs.slice(0, 12).join('\n') : 'NO CONSOLE ERRORS');
await browser.close();
