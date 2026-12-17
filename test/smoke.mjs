// Quick smoke run: load, report console errors + scene stats, one screenshot.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const errs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(`[${m.type()}] ${m.text().slice(0, 1500)}`); });
page.on('pageerror', (e) => errs.push('[pageerror] ' + (e.stack || e.message).slice(0, 1500)));
await page.route('**/api/interpreter**', (r) => r.abort());
const t0 = Date.now();
await page.goto('file://' + root + '/index.html?test&offline');
try { await page.waitForFunction(() => window.__game && window.__game.ready, null, { timeout: 180000 }); } catch (e) { errs.push('TIMEOUT waiting for ready: ' + (await page.evaluate(() => document.getElementById('status').textContent + ' | ' + document.getElementById('err').textContent))); }
console.log('load ms', Date.now() - t0);
if (await page.evaluate(() => !!window.__game)) {
  console.log(JSON.stringify(await page.evaluate(() => window.__game.info())));
  console.log(JSON.stringify(await page.evaluate(() => window.__game.landmarks, null), (k, v) => (k === 'light' ? undefined : v)));
  await page.evaluate(() => { __game.step(3); __game.render(); });
  await page.screenshot({ path: root + '/shots/smoke.png' });
}
console.log(errs.length ? errs.join('\n') : 'NO CONSOLE ERRORS');
await browser.close();
