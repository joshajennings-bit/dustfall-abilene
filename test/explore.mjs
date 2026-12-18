// Dev helper: node test/explore.mjs '<js run in page; may call shot("name")>' [query] [w] [h]
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const code = process.argv[2] || '', query = process.argv[3] || 'test&offline';
const w = +process.argv[4] || 1280, h = +process.argv[5] || 720;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const errs = [];
page.on('console', (m) => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(t)) errs.push(`[${m.type()}] ${t.slice(0, 1800)}`); else if (m.type() === 'log') console.log('LOG', t.slice(0, 2000)); });
page.on('pageerror', (e) => errs.push('[pageerror] ' + (e.stack || e.message).slice(0, 1500)));
await page.route('**/api/interpreter**', (r) => r.abort());
await page.exposeFunction('shot', async (name) => { await page.screenshot({ path: `${process.env.SHOT_DIR || root + "/shots"}/${name}.png` }); });
await page.goto('file://' + root + '/index.html?' + query);
await page.waitForFunction(() => (window.__game && window.__game.ready) || document.getElementById('err').textContent, null, { timeout: 180000 });
try {
  const r = await page.evaluate(`(async()=>{const g=window.__game; const view=async(n,x,y,z,tx,ty,tz)=>{g.setView(x,y,z,0,0);g.lookAt(tx,ty,tz);g.step(2);g.render();await shot(n);}; ${code} })()`);
  if (r !== undefined) console.log(typeof r === 'string' ? r : JSON.stringify(r));
} catch (e) { errs.push('EVAL ' + e.message.slice(0, 1500)); }
console.log(errs.length ? errs.slice(0, 12).join('\n') : 'NO CONSOLE ERRORS');
await browser.close();
