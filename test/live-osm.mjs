// Live OpenStreetMap check: lets the game issue its real Overpass query and builds the city from the real answer.
//   node test/live-osm.mjs   -> shots/l_live_osm_skyline.png, shots/l2_live_osm_street.png, shots/live-osm.json
// The headless browser has no route to the internet in a proxied sandbox, so the exact URL the game requests is
// relayed with curl (which honours the machine's proxy settings) and the untouched response is handed back.
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS_DIR || path.join(root, 'shots');
fs.mkdirSync(shots, { recursive: true });

const relay = (url) => new Promise((res) => {
  const t0 = Date.now();
  execFile('curl', ['-sS', '--max-time', '25', '-w', '\n%{http_code}', url], { maxBuffer: 64 << 20 }, (err, out, stderr) => {
    if (err) return res({ ok: false, ms: Date.now() - t0, why: (stderr || err.message).trim().slice(0, 300) });
    const cut = out.lastIndexOf('\n');
    res({ ok: true, ms: Date.now() - t0, status: +out.slice(cut + 1), body: out.slice(0, cut) });
  });
});

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const errors = [], calls = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 600)); });
page.on('pageerror', (e) => errors.push('uncaught: ' + (e.stack || e.message).slice(0, 600)));
await page.route('**/api/interpreter**', async (r) => {
  const url = r.request().url();
  const a = await relay(url);
  calls.push({ host: new URL(url).host, ok: a.ok, status: a.status, ms: a.ms, bytes: a.body ? a.body.length : 0, why: a.why });
  if (!a.ok) return r.abort('failed').catch(() => {});
  return r.fulfill({ status: a.status, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: a.body }).catch(() => {});
});
await page.goto('file://' + root + '/index.html?test');
await page.waitForFunction(() => (window.__game && window.__game.ready) || document.getElementById('err').textContent.length > 0, null, { timeout: 240000 });
const info = await page.evaluate(() => __game.info());
const lm = await page.evaluate(() => { const L = __game.landmarks; return { theater: L.theater && L.theater.name, depot: L.depot && L.depot.name, tallest: L.tallest && { name: L.tallest.name, h: L.tallest.h } }; });
const heights = await page.evaluate(() => { const F = __game.buildings().map((b) => b.F); const n = (a, b) => F.filter((f) => f >= a && f <= b).length; return { total: F.length, '1': n(1, 1), '2-4': n(2, 4), '5-7': n(5, 7), '8-16': n(8, 16), '17+': n(17, 99) }; });
await page.evaluate(() => { __game.photo(true); __game.setView(-150, 55, 95, 0, 0); __game.lookAt(-20, 18, -120); __game.step(3); __game.render(); });
await page.screenshot({ path: path.join(shots, 'l_live_osm_skyline.png') });
await page.evaluate(() => { __game.photo(false); const s = __game.info().spawn; __game.walkTo(s[0], s[1]); __game.step(30); __game.player.yaw = s[2]; __game.step(2); __game.render(); });
await page.screenshot({ path: path.join(shots, 'l2_live_osm_street.png') });
const fall = await page.evaluate(() => { const p = __game.player.pos; const b = __game.buildings().filter((b) => b.F >= 2 && b.F <= 4).sort((a, c) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(c.x - p.x, c.z - p.z))[0]; __game.demolish(b.i); __game.step(120); const i = __game.info(); return { collapsed: i.stats.collapsed, segsDestroyed: i.stats.segsDestroyed, dyn: i.dyn, simMs: __game.simMs(20) }; });
await browser.close();

const out = { when: new Date().toISOString(), calls, source: info.source, buildings: info.buildings, segs: info.segs, landmarks: lm, storeys: heights, collapse: fall, errors };
fs.writeFileSync(path.join(shots, 'live-osm.json'), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
const pass = info.source === 'osm' && info.buildings > 20 && fall.collapsed >= 1 && errors.length === 0;
console.log(pass ? '\nLIVE OVERPASS CHECK PASSED' : '\nLIVE OVERPASS CHECK FAILED');
process.exit(pass ? 0 : 1);
