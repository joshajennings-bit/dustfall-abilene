// Headless verification for index.html (Playwright + WebGL on SwiftShader).
//   node test/verify.mjs            -> shots/*.png + shots/report.json, exit code 1 on any failure
// Three passes:
//   1. embedded fallback layout  (Overpass blocked)      -> required screenshots a/b/c + gameplay assertions
//   2. Overpass answered by a synthetic OSM payload      -> exercises the real fetch + OSM parsing + extrusion path
//   3. real requestAnimationFrame loop with click-to-deploy (no test hooks driving the frame)
import { createRequire } from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const require = createRequire('/opt/node-tools/node_modules/');
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const shots = process.env.SHOTS_DIR || path.join(root, 'shots');
fs.mkdirSync(shots, { recursive: true });
const URL0 = 'file://' + root + '/index.html';
const report = { passes: {}, failures: [], shots: [] };
const fail = (m) => { report.failures.push(m); console.log('  FAIL', m); };
const ok = (c, m) => { if (!c) fail(m); else console.log('  ok  ', m); };

// ---- synthetic Overpass payload: skewed grid, irregular footprints, tags as OSM would deliver them ----
function mockOSM() {
  const LAT = 32.4487, LON = -99.7331, MX = 111320 * Math.cos((LAT * Math.PI) / 180), MZ = 110574;
  const rot = 0.035, c = Math.cos(rot), s = Math.sin(rot);
  const ll = (x, z) => ({ lat: LAT - (x * s + z * c) / MZ, lon: LON + (x * c - z * s) / MX });
  const els = [];
  let id = 1000;
  const way = (pts, tags) => els.push({ type: 'way', id: id++, tags, geometry: pts.map((p) => ll(p[0], p[1])) });
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const NS = [['Hickory Street', -272], ['Cedar Street', -156], ['Cypress Street', -40], ['Pine Street', 76], ['Walnut Street', 192], ['Mesquite Street', 308]];
  const EW = [['North 6th Street', -488], ['North 5th Street', -398], ['North 4th Street', -308], ['North 3rd Street', -216], ['North 2nd Street', -124], ['North 1st Street', -34], ['South 1st Street', 58], ['South 2nd Street', 150], ['South 3rd Street', 242]];
  for (const [name, x] of NS) way([[x, -640], [x, -300], [x, 0], [x, 400]], { highway: name.startsWith('Pine') ? 'secondary' : 'residential', name, lanes: '2' });
  for (const [name, z] of EW) way([[-640, z], [-200, z], [200, z], [640, z]], { highway: /1st/.test(name) ? 'primary' : 'tertiary', name });
  way([[-680, 6], [-200, 7], [300, 6], [680, 5]], { railway: 'rail', name: 'Union Pacific Railroad', operator: 'Union Pacific Railroad' });
  way([[-680, 11], [-200, 12], [300, 11], [680, 10]], { railway: 'rail', name: 'Union Pacific Railroad' });
  way([[-300, 19], [0, 19.5], [260, 19]], { railway: 'rail', service: 'siding' });
  const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
  const ell = (x0, z0, x1, z1, cx, cz) => [[x0, z0], [x1, z0], [x1, cz], [cx, cz], [cx, z1], [x0, z1], [x0, z0]];
  for (let bi = 0; bi < NS.length - 1; bi++) for (let bj = 0; bj < EW.length - 1; bj++) {
    const x0 = NS[bi][1] + 11, x1 = NS[bi + 1][1] - 11, z0 = EW[bj][1] + 10, z1 = EW[bj + 1][1] - 10;
    if (z0 < 30 && z1 > -20) continue; // rail corridor
    const midx = (x0 + x1) / 2;
    for (const side of [0, 1]) {
      let z = z0;
      while (z < z1 - 9) {
        const d = Math.min(8 + rnd() * 22, z1 - z);
        if (rnd() < 0.22) { z += d; continue; }
        const depth = 16 + rnd() * 22;
        const a = side ? x1 - depth : x0, b = side ? x1 : x0 + depth;
        const tags = { building: rnd() < 0.5 ? 'commercial' : 'yes' };
        const r = rnd();
        if (r < 0.3) tags['building:levels'] = String(1 + ((rnd() * 4) | 0));
        else if (r < 0.4) tags.height = (6 + rnd() * 30).toFixed(1) + ' m';
        const centre = Math.hypot(midx, (z0 + z1) / 2 + 200) < 170;
        if (centre && rnd() < 0.2) { tags['building:levels'] = String(8 + ((rnd() * 9) | 0)); tags.building = 'office'; }
        const pts = d > 16 && rnd() < 0.4 ? ell(a, z, b, z + d - 0.4, a + (b - a) * 0.55, z + d * 0.55) : rect(a, z, b, z + d - 0.4);
        way(rnd() < 0.5 ? pts : pts.slice().reverse(), tags);
        z += d;
      }
    }
  }
  // landmarks, tagged the way mappers tag them
  way(rect(-29, -352, 12, -327), { building: 'yes', amenity: 'theatre', name: 'Paramount Theatre', 'building:levels': '3' });
  way(rect(-132, -21, -62, -9.5), { building: 'train_station', name: 'Abilene Texas & Pacific Railway Depot', historic: 'yes' });
  // a multipolygon building with a courtyard
  els.push({ type: 'relation', id: 9001, tags: { type: 'multipolygon', building: 'hotel', name: 'Hotel Wooten', 'building:levels': '16' }, members: [
    { type: 'way', role: 'outer', geometry: rect(-29, -302, 0, -276).map((p) => ll(p[0], p[1])) },
    { type: 'way', role: 'inner', geometry: rect(-20, -295, -10, -285).map((p) => ll(p[0], p[1])) },
  ] });
  way(rect(90, -100, 150, -60), { amenity: 'parking', parking: 'surface' });
  for (let i = 0; i < 40; i++) els.push({ type: 'node', id: id++, lat: ll(-300 + rnd() * 600, -400 + rnd() * 600).lat, lon: ll(-300 + rnd() * 600, 0).lon, tags: { natural: 'tree' } });
  return { version: 0.6, generator: 'verify.mjs synthetic payload', elements: els };
}

async function open(browser, query, { mock } = {}) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const log = { errors: [], warnings: [], requests: 0 };
  page.on('console', (m) => {
    const t = m.text();
    if (m.type() === 'error') log.errors.push(t.slice(0, 600));
    else if (m.type() === 'warning' && !/GPU stall due to ReadPixels/.test(t)) log.warnings.push(t.slice(0, 300));
  });
  page.on('pageerror', (e) => log.errors.push('uncaught: ' + (e.stack || e.message).slice(0, 600)));
  await page.route('**/api/interpreter**', (r) => {
    log.requests++;
    if (mock) return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(mock) });
    return r.abort('internetdisconnected');
  });
  await page.goto(URL0 + query);
  return { page, log };
}
const ready = (page) => page.waitForFunction(() => (window.__game && window.__game.ready) || document.getElementById('err').textContent.length > 0, null, { timeout: 240000 });
async function shot(page, name) {
  const f = path.join(shots, name + '.png');
  await page.screenshot({ path: f });
  report.shots.push(f);
  console.log('  shot', name);
}
// fraction of near-black pixels + mean luma, from the WebGL canvas (catches black materials / dead frames)
const frameStats = (page) => page.evaluate(() => {
  const c = document.getElementById('c'), t = document.createElement('canvas');
  t.width = 480; t.height = 270;
  const x = t.getContext('2d'); x.drawImage(c, 0, 0, 480, 270);
  const d = x.getImageData(0, 0, 480, 270).data;
  let black = 0, sum = 0;
  for (let i = 0; i < d.length; i += 4) { const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; if (l < 6) black++; }
  return { black: +(black / (d.length / 4)).toFixed(4), luma: +(sum / (d.length / 4)).toFixed(1) };
});

// ONLY=3 node test/verify.mjs runs a single pass while debugging
const RUN = (n) => !process.env.ONLY || process.env.ONLY.split(',').includes(String(n));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });

// ================= pass 1: fallback layout =================
if (RUN(1)) {
  console.log('PASS 1  fallback layout (Overpass unreachable)');
  const { page, log } = await open(browser, '?test');
  await ready(page);
  ok(!(await page.evaluate(() => document.getElementById('err').textContent)), 'boot finished without error banner');
  const info = await page.evaluate(() => __game.info());
  report.passes.fallback = { info };
  ok(log.requests >= 1, `Overpass was queried on startup (${log.requests} request(s)) before falling back`);
  ok(info.source === 'fallback', 'fell back to the embedded Abilene grid');
  ok(info.buildings > 150 && info.segs > 30000, `city built: ${info.buildings} buildings, ${info.segs} destructible segments`);
  const lm = await page.evaluate(() => ({ t: !!__game.landmarks.theater, d: !!__game.landmarks.depot, tall: __game.landmarks.tallest && __game.landmarks.tallest.h }));
  ok(lm.t && lm.d, 'theatre marquee and T&P depot landmarks placed');
  ok(lm.tall > 28, `mid-century high-rise present (tallest ${lm.tall && lm.tall.toFixed(0)} m)`);
  // nothing is broken before the player has done anything
  const fresh = await page.evaluate(() => { __game.step(120); const i = __game.info(); return { destroyed: i.stats.segsDestroyed, glass: i.stats.glass | 0, dyn: i.dyn, lost: __game.buildings().filter((b) => b.lost > 0 || b.collapsing).length }; });
  ok(fresh.destroyed === 0 && fresh.glass === 0 && fresh.dyn === 0 && fresh.lost === 0, `the town is whole at the start: nothing destroyed, no pane broken, nothing loose (${JSON.stringify(fresh)})`);
  // downtown Abilene's own places and signs
  const ab = await page.evaluate(() => { const L = __game.landmarks; return { places: (L.places || []).map((p) => p.id), roof: (L.roofSigns || []).map((r) => r.name), lettered: (L.lettered || []).map((r) => r.name), dino: L.dino ? __game.buildings().find((b) => b.i === L.dino.bld).name : '', signs: L.signs, th: L.theater && { x: L.theater.x, z: L.theater.z, nx: L.theater.nx } }; });
  report.passes.fallback.abilene = ab;
  ok(['paramount', 'wooten', 'grace', 'depot', 'nccil', 'mims', 'alexander', 'federal', 'cypress', 'elks', 'vletas', 'cockerell', 'sevenone', 'vagabond', 'fulwiler', 'superior', 'sipco', 'lodge'].every((id) => ab.places.includes(id)) && ab.places.length >= 50, `Abilene's own buildings stand at their addresses (${ab.places.length}: ${ab.places.join(', ')})`);
  ok(ab.th && ab.th.x < -40 && ab.th.nx > 0.9 && ab.th.z < -320 && ab.th.z > -360, `the Paramount is on the west side of Cypress in the 300 block, facing east (${JSON.stringify(ab.th)})`);
  ok(ab.roof.some((n) => /Wooten/.test(n)) && ab.roof.some((n) => /Grace/.test(n)), `rooftop neon signs on the Hotel Wooten and the Grace (${ab.roof.join(', ')})`);
  ok(ab.lettered.length >= 7 && /Garage/.test(ab.dino), `names lettered on ${ab.lettered.length} buildings; the dinosaur stands on the ${ab.dino}`);
  // shops with North 2nd addresses face North 2nd, on the side their number puts them; the two painted wall signs
  // that are really there are on their own buildings
  const n2 = await page.evaluate(() => { const B = __game.buildings(), at = (re) => { const b = B.find((q) => re.test(q.name || '')); return b ? { z: Math.round(b.z), ghost: (b.ghost || []).length } : null; }; return { cockerell: at(/Cockerell/), sevenone: at(/Seven and One/), vagabond: at(/Vagabond/), fulwiler: at(/Fulwiler/) }; });
  ok(n2.cockerell && n2.sevenone && n2.vagabond && n2.cockerell.z > -150 && n2.sevenone.z < -150 && n2.vagabond.z < -150, `odd numbers south of North 2nd, even numbers north (${JSON.stringify(n2)})`);
  ok(n2.fulwiler && n2.fulwiler.ghost === 1 && n2.sevenone.ghost === 1, 'the Fulwiler and Roberts Studio wall signs are painted on their own buildings');
  ok(ab.signs.board >= 10 && ab.signs.letters >= 5 && ab.signs.hang >= 5 && ab.signs.blade >= 2 && ab.signs.awning >= 10 && ab.signs.real >= 10, `shop signs come in every manner (${JSON.stringify(ab.signs)})`);
  await page.evaluate(() => __game.G.audio.start());
  for (const [name, fn] of [
    ['k1_paramount', () => { const t = __game.landmarks.theater; __game.setView(t.x + t.nx * 13, 5, t.z + 20, 0, 0); __game.lookAt(t.x, 9, t.z); }],
    ['k2_wooten_sign', () => { const r = __game.landmarks.roofSigns.find((q) => /Wooten/.test(q.name)); __game.setView(r.x + r.nx * 30 + 14, r.y + 4, r.z + r.nz * 30 + 16, 0, 0); __game.lookAt(r.x, r.y + 1, r.z); }],
    ['k3_cypress_shops', () => { __game.setView(-44, 1.7, -165, 0, 0); __game.lookAt(-26, 4, -195); }],
    ['k5_north_2nd', () => { __game.setView(-112, 6, -152, 0, 0); __game.lookAt(-94, 6.5, -166); }],
    ['k6_north_2nd_south_side', () => { __game.setView(-110, 9, -160, 0, 0); __game.lookAt(-100, 4, -134); }],
    ['k7_fulwiler_wall', () => { __game.setView(196, 7, -62, 0, 0); __game.lookAt(215, 6.5, -92); }],
    ['k4_dino_bob', () => { const d = __game.landmarks.dino; __game.setView(d.x + d.nx * 15 + 5, d.y + 6, d.z + d.nz * 15 + 2, 0, 0); __game.lookAt(d.x, d.y, d.z); }],
  ]) { await page.evaluate((f) => { __game.photo(true); (0, eval)('(' + f + ')')(); __game.step(2); __game.render(); }, fn.toString()); await shot(page, name); }
  await page.evaluate(() => { __game.photo(false); });

  // (a) elevated skyline + railroad corridor
  await page.evaluate(() => { __game.photo(true); __game.setView(-150, 55, 95, 0, 0); __game.lookAt(-20, 18, -120); __game.step(3); __game.render(); });
  await shot(page, 'a_skyline_rail');
  let fsA = await frameStats(page);
  ok(fsA.black < 0.02 && fsA.luma > 60, `skyline frame is lit (black ${fsA.black}, luma ${fsA.luma})`);
  await page.evaluate(() => { __game.setView(-52, 6.5, 16, 0, 0); __game.lookAt(-104, 3.5, -16); __game.step(3); __game.render(); });
  await shot(page, 'a2_depot_tracks');
  await page.evaluate(() => { __game.photo(false); });

  // (b) street level: brick storefronts + rocket launcher viewmodel
  await page.evaluate(() => { __game.walkTo(-47.5, -300); __game.step(30); __game.lookAt(-29, 6, -316); __game.step(3); __game.render(); });
  await shot(page, 'b_street_storefronts');
  const fsB = await frameStats(page);
  ok(fsB.black < 0.03 && fsB.luma > 50, `street frame is lit (black ${fsB.black}, luma ${fsB.luma})`);
  const grounded = await page.evaluate(() => ({ y: __game.player.pos.y, g: __game.player.grounded }));
  ok(grounded.y > 0.5 && grounded.y < 1.6, `player stands on the street (y=${grounded.y.toFixed(2)})`);
  // walking works (W for 1 s moves the player ~5 m)
  const moved = await page.evaluate(() => { const p = __game.player, x0 = p.pos.x, z0 = p.pos.z; __game.input.keys.KeyW = true; __game.step(60); __game.input.keys.KeyW = false; __game.step(5); const d = Math.hypot(p.pos.x - x0, p.pos.z - z0); __game.walkTo(-47.5, -300); __game.step(5); return d; });
  ok(moved > 3 && moved < 8, `WASD walk moves the player (${moved.toFixed(1)} m in 1 s)`);
  const moves = await page.evaluate(() => {
    const p = __game.player, k = __game.input.keys, r = {};
    let x0 = p.pos.x, z0 = p.pos.z;
    k.KeyW = k.ShiftLeft = true; __game.step(60); k.KeyW = k.ShiftLeft = false; __game.step(5);
    r.sprint = Math.hypot(p.pos.x - x0, p.pos.z - z0);
    __game.walkTo(-47.5, -300); __game.step(10);
    const y0 = p.pos.y; let top = y0;
    k.Space = true; __game.step(2); k.Space = false;
    for (let i = 0; i < 50; i++) { __game.step(1); top = Math.max(top, p.pos.y); }
    r.jump = top - y0; r.landed = Math.abs(p.pos.y - y0) < 0.15;
    x0 = p.pos.x;
    k.KeyD = true; __game.step(30); k.KeyD = false; __game.step(5);
    r.strafe = Math.hypot(p.pos.x - x0, p.pos.z + 300);
    __game.G.onWheel(1); __game.step(40); r.wheel1 = __game.W.cur;
    __game.G.onWheel(-1); __game.step(40); r.wheel0 = __game.W.cur;
    __game.G.onKey('Digit3'); __game.step(40); r.key3 = __game.W.cur;
    __game.G.onKey('Digit5'); __game.step(40); r.key5 = __game.W.cur;
    __game.G.onKey('Digit6'); __game.step(40); r.key6 = __game.W.cur;
    __game.G.onKey('Digit8'); __game.step(40); r.key8 = __game.W.cur;
    __game.G.onKey('Digit0'); __game.step(40); r.key0 = __game.W.cur;
    __game.G.onWheel(1); __game.step(40); r.wrap = __game.W.cur;
    __game.G.onKey('Digit4'); __game.step(40); r.key4 = __game.W.cur;
    __game.G.onKey('Digit1'); __game.step(40); r.key1 = __game.W.cur;
    __game.walkTo(-47.5, -300); __game.step(5);
    return r;
  });
  ok(moves.sprint > moved * 1.4, `Shift sprints (${moves.sprint.toFixed(1)} m in 1 s vs ${moved.toFixed(1)} m walking)`);
  ok(moves.jump > 0.8 && moves.landed, `Space jumps ${moves.jump.toFixed(2)} m and lands again`);
  ok(moves.strafe > 1.5, `strafing works (${moves.strafe.toFixed(1)} m)`);
  ok(moves.wheel1 === 1 && moves.wheel0 === 0 && moves.key3 === 2 && moves.key4 === 3 && moves.key5 === 4 && moves.key6 === 5 && moves.key8 === 7 && moves.key0 === 9 && moves.wrap === 0 && moves.key1 === 0, `weapon and tool switching via scroll wheel and keys 1-0 (${JSON.stringify(moves)})`);

  // (b2) the brick storefront row that is about to be demolished
  // (a two- or three-storey brick front on the east side of Cypress wide enough to take three rockets side by side)
  const target = await page.evaluate(() => __game.buildings().filter((b) => Math.abs(b.box[0] + 29.4) < 1.5 && b.type === 0 && b.F >= 2 && b.F <= 3 && b.box[3] - b.box[2] >= 16 && b.z < -150 && b.z > -260).sort((a, c) => Math.abs(a.z + 196) - Math.abs(c.z + 196))[0]);
  await page.evaluate((z) => { __game.walkTo(-47.5, z); __game.step(30); __game.lookAt(-29, 6, z + 1); __game.step(3); __game.render(); }, target.z);
  await shot(page, 'b2_storefront_row');

  // (c) rockets into the upper facade: each one punches a ragged hole, none of them brings the building down
  let maxDyn = 0;
  const run = (n) => page.evaluate((n) => { let m = 0; for (let i = 0; i < n; i += 5) { __game.step(5); m = Math.max(m, __game.info().dyn); } return m; }, n);
  console.log(`  target: building #${target.i}, ${target.F} storeys, ${target.segs} segments`);
  const tz = target.z;
  const state = () => page.evaluate((i) => ({ ...__game.buildings().find((b) => b.i === i), stats: { ...__game.info().stats }, cap: __game.struct(i).cap }), target.i);
  const s0 = await state();
  for (const a of [[-21, 5.6, tz - 6], [-21, 5.6, tz + 5], [-21, 9.5, tz - 1]]) {
    await page.evaluate((a) => { __game.lookAt(a[0], a[1], a[2]); __game.fire(); }, a);
    maxDyn = Math.max(maxDyn, await run(45));
  }
  maxDyn = Math.max(maxDyn, await run(60));
  await page.evaluate((z) => { __game.lookAt(-21, 6, z); __game.step(4); __game.render(); }, tz);
  await shot(page, 'c1_facade_blown_open');
  const s1 = await state();
  const holes = (s1.stats.breaches | 0) - (s0.stats.breaches | 0);
  ok(holes >= 3 && !s1.collapsing && s1.lost - s0.lost < Math.max(12, 0.09 * target.segs),   // holes, not walls: under a tenth of its pieces
     `three rockets blew ${holes} holes in the facade and the building stands (${s1.lost - s0.lost} whole segments lost, storey capacity ${JSON.stringify(s1.cap)})`);
  // (c') satchel charges along the ground-floor front: the storefronts go, and the wall they carried comes down
  await page.evaluate((z) => { __game.walkTo(-33.5, z); __game.select(2); __game.step(40); }, tz);
  for (const dz of [-8, -4, 0, 4, 8]) { await page.evaluate((a) => { __game.lookAt(a[0], a[1], a[2]); __game.fire(); }, [-29, 1.2, tz + dz]); await run(30); }
  await page.evaluate((z) => { __game.walkTo(-45, z); __game.step(10); __game.lookAt(-21, 5, z); __game.step(2); __game.alt(); }, tz);
  maxDyn = Math.max(maxDyn, await run(150));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'c1b_front_blown_out');
  const s2 = await state();
  ok(s2.lost - s1.lost >= 10 && s2.cap[0] < 0.92, `five satchel charges took out the ground-floor front: ${s2.lost - s1.lost} more segments gone, storey capacity ${JSON.stringify(s2.cap)}${s2.collapsing ? ' (and the building is already going)' : ''}`);
  // (c'') rockets through the breach at the posts inside until the structural solver gives up -> capture mid-collapse
  await page.evaluate(() => { __game.select(0); __game.step(40); });
  let rockets = 0, collapsing = s2.collapsing;
  const inside = [[-21, 1.6, tz - 8], [-21, 1.6, tz + 7], [-12, 2, tz - 5], [-12, 2, tz + 5], [-8, 2, tz], [-5, 2, tz - 7], [-5, 2, tz + 6], [-2, 2, tz]];
  for (let i = 0; i < 14 && !collapsing; i++) {
    const cols = await page.evaluate((i) => __game.struct(i).cols, target.i);
    const a = cols.length ? [cols[0][0], 1.6, cols[0][2]] : inside[i % inside.length];
    // shoot like a player would: if a wreck or a heap of rubble is in the way, step aside until the line is clear
    await page.evaluate(({ a, tz }) => {
      const R = __game.G.RAPIER, cam = __game.G.camera;
      const clear = () => { cam.updateMatrixWorld(); const e = cam.matrixWorld.elements; const h = __game.G.world.castRay(new R.Ray(cam.position, { x: -e[8], y: -e[9], z: -e[10] }), 14, true, undefined, __game.GRP_RAY); return !h; };
      __game.lookAt(a[0], a[1], a[2]); __game.step(1);
      for (const s of [[-44, tz + 4], [-44, tz - 4], [-41, tz + 7], [-41, tz - 7], [-38, tz + 2], [-38, tz - 2], [-45, tz]]) {
        if (clear()) break;
        __game.walkTo(s[0], s[1]); __game.step(4); __game.lookAt(a[0], a[1], a[2]); __game.step(1);
      }
      __game.fire();
    }, { a, tz });
    rockets++;
    for (let k = 0; k < 8 && !collapsing; k++) { maxDyn = Math.max(maxDyn, await run(5)); collapsing = await page.evaluate((i) => __game.buildings().find((b) => b.i === i).collapsing, target.i); }
  }
  ok(collapsing, `structural integrity check failed the building after ${rockets} more rocket(s) at its inner supports (lower supports gone -> collapse)`);
  await page.evaluate((z) => { __game.lookAt(-20, 7, z); }, tz);
  maxDyn = Math.max(maxDyn, await run(15));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'c_mid_collapse');
  const mid = await page.evaluate(() => __game.info());
  ok(mid.dyn + mid.ghosts > 150, `debris is in flight during the capture (${mid.dyn} rigid bodies + ${mid.ghosts} kinematic fragments, ${mid.pending} releases queued)`);
  ok(mid.stats.segsDestroyed > 150, `structural segments destroyed: ${mid.stats.segsDestroyed}`);
  ok(mid.stats.glass > 20, `window panes shattered: ${mid.stats.glass}`);
  // CPU cost of a tick while the collapse is at its busiest
  const busy = await page.evaluate(() => { const d0 = __game.info(); const ms = __game.simMs(25); const d1 = __game.info(); return { ms, dyn: Math.max(d0.dyn, d1.dyn), ghosts: Math.max(d0.ghosts, d1.ghosts) }; });
  maxDyn = Math.max(maxDyn, busy.dyn);
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'c2_collapse_later');
  maxDyn = Math.max(maxDyn, await run(260));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'c3_aftermath');
  // debris: a collapse must leave rubble of every size, not one size of block
  const rub = await page.evaluate(() => __game.rubble());
  report.passes.fallback.rubble = rub;
  const share = (n) => n / Math.max(rub.pieces, 1);
  ok(rub.pieces > 300 && share(rub.under25cm) > 0.08 && share(rub.to60cm) > 0.15 && share(rub.to120cm) > 0.05 && rub.over120cm >= 5 && rub.largest / rub.smallest > 15,
    `rubble comes in every size: ${rub.pieces} pieces at rest, ${rub.under25cm} under 25 cm, ${rub.to60cm} up to 60 cm, ${rub.to120cm} up to 1.2 m, ${rub.over120cm} larger (${rub.smallest} m to ${rub.largest} m)`);
  const aft = await page.evaluate(() => __game.info());
  ok(aft.stats.collapsed >= 1, `building counted as collapsed (collapsed=${aft.stats.collapsed})`);

  // grenade launcher
  await page.evaluate(() => { __game.walkTo(-44, -262); __game.select(1); __game.step(40); __game.lookAt(-70, 9, -300); __game.step(2); });
  const tally = () => page.evaluate(() => { const s = __game.info().stats; return s.segsDestroyed + (s.breaches | 0) + s.glass; });
  const before = await tally();
  for (let i = 0; i < 6; i++) { await page.evaluate(() => __game.fire()); maxDyn = Math.max(maxDyn, await run(12)); }
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'd_grenade_launcher');
  maxDyn = Math.max(maxDyn, await run(120));
  const afterG = await tally();
  ok(afterG > before, `grenades detonate on their fuse and do damage (+${afterG - before} segments, holes and panes)`);

  // satchel charges: throw onto the high-rise's ground-floor piers, back off, remote detonate
  await page.evaluate(() => { __game.walkTo(-33.5, -289); __game.select(2); __game.step(40); });
  const piers = await page.evaluate(() => { const T = __game.buildings().sort((a, b) => Math.hypot(a.x + 14, a.z + 289) - Math.hypot(b.x + 14, b.z + 289))[0]; return { i: T.i, p: __game.struct(T.i).piers.filter((p) => p[0] < -27).sort((a, b) => Math.abs(a[2] + 289) - Math.abs(b[2] + 289)).slice(0, 3) }; });
  for (const a of piers.p) { await page.evaluate((a) => { __game.walkTo(-33.5, a[2]); __game.step(6); __game.lookAt(a[0], 1.5, a[2]); __game.fire(); }, a); await run(40); }
  const c4 = await page.evaluate(() => ({ n: __game.W.charges.length, stuck: __game.W.charges.filter((c) => c.stuck && c.p.y > 0.4).length }));
  ok(c4.n === 3 && c4.stuck === 3, `satchel charges thrown and stuck to the facade (${c4.stuck}/${c4.n})`);
  await page.evaluate(() => { __game.lookAt(-29, 2.2, -290); __game.step(2); __game.render(); });
  await shot(page, 'e_c4_placed');
  const b2 = await page.evaluate(() => { const s = __game.info().stats; return s.segsDestroyed + (s.breaches | 0); });
  await page.evaluate(() => { __game.walkTo(-44, -243); __game.step(5); __game.lookAt(-14, 22, -289); __game.step(2); __game.alt(); });
  maxDyn = Math.max(maxDyn, await run(70));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'e2_c4_tower_facade_falling');
  const c4b = await page.evaluate(() => { const s = __game.info().stats; return { n: __game.W.charges.length, d: s.segsDestroyed + (s.breaches | 0) }; });
  const piersLeft = await page.evaluate((i) => __game.struct(i).piers.filter((p) => p[0] < -27).length, piers.i);
  ok(c4b.n === 0 && c4b.d >= b2 + 3, `right-click detonates every charge at once (+${c4b.d - b2} breaches and segments in the tower's base, ${piersLeft} street-front piers left standing)`);
  maxDyn = Math.max(maxDyn, await run(400));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'e3_tower_after_c4');

  // vehicles: a rocket into a parked car deforms it, sets it alight and the blast throws it
  const car = await page.evaluate(() => { const L = __game.G.vehicles.list; let b = -1, bd = 1e9; for (let i = 0; i < L.length; i++) { const v = L[i], d = Math.hypot(v.x - 76, v.z + 170); if (!v.exploded && v.dmg === 0 && d < bd) { bd = d; b = i; } } const v = L[b]; return { i: b, x: v.x, y: v.y, z: v.z }; });
  await page.evaluate((c) => { __game.select(0); __game.walkTo(c.x + (c.x > 76 ? -13 : 13), c.z + 9); __game.step(40); __game.lookAt(c.x, 0.7, c.z); __game.step(2); __game.render(); }, car);
  await shot(page, 'h_vehicle_before');
  await page.evaluate((c) => { __game.lookAt(c.x, 0.5, c.z); __game.fire(); }, car);
  await run(45);
  await page.evaluate((c) => { const v = __game.G.vehicles.list[c.i]; __game.lookAt(v.x, v.y + 1, v.z); __game.step(1); __game.render(); }, car);
  await shot(page, 'h2_vehicle_hit');
  let carState = null;
  for (let k = 0; k < 40; k++) { await run(15); carState = await page.evaluate((c) => { const v = __game.G.vehicles.list[c.i]; return { dmg: +v.dmg.toFixed(2), burn: +v.burn.toFixed(2), exploded: !!v.exploded, moved: +Math.hypot(v.x - c.x, v.z - c.z).toFixed(1), y: +v.y.toFixed(2) }; }, car); if (carState.exploded) break; }
  // let the wreck come back down and settle
  for (let k = 0; k < 30; k++) { await run(12); const st = await page.evaluate((c) => { const v = __game.G.vehicles.list[c.i]; const lv = v.body ? v.body.linvel() : { x: 0, y: 0, z: 0 }; return Math.hypot(lv.x, lv.y, lv.z); }, car); if (st < 0.6) break; }
  // walk up to wherever the wreck came to rest so the burnt-out shell is readable in the frame
  await page.evaluate((c) => { const v = __game.G.vehicles.list[c.i]; const p = __game.player.pos; const d = Math.hypot(p.x - v.x, p.z - v.z) || 1; __game.walkTo(v.x + (p.x - v.x) / d * 7, v.z + (p.z - v.z) / d * 7); __game.step(6); __game.lookAt(v.x, v.y + 0.6, v.z); __game.step(1); __game.render(); }, car);
  await shot(page, 'h3_vehicle_exploded');
  const veh = await page.evaluate(() => { const v = __game.G.vehicles.list; return { n: v.length, hit: v.filter((x) => x.dmg > 0).length, burnt: v.filter((x) => x.exploded || x.fuse >= 0).length }; });
  ok(veh.n > 40, `${veh.n} instanced vehicles parked`);
  ok(carState.dmg > 0.3 && carState.exploded, `rocketed car deforms, burns and explodes (${JSON.stringify(carState)}); ${veh.hit} vehicles damaged overall`);
  ok(carState.moved > 0.25 && carState.moved < 12, `the hit shoved the car ${carState.moved} m (shoved, not launched)`);
  // the burnt-out car is not the end of it: more rockets tear it down stage by stage until only scrap is left
  const wreck = [];
  for (let k = 0; k < 6; k++) {
    const st = await page.evaluate((c) => { const g = __game, v = g.G.vehicles.list[c.i]; if (!v.gone) g.explode(v.x + 0.3, v.y, v.z + 0.2, 10.5, 265, 1.05); g.step(90); return { wreck: +v.wreck.toFixed(2), gone: !!v.gone }; }, car);
    wreck.push(st);
    if (k === 0) { await page.evaluate((c) => { const g = __game, v = g.G.vehicles.list[c.i]; g.lookAt(v.x, v.y + 0.3, v.z); g.step(1); g.render(); }, car); await shot(page, 'h4_vehicle_wreck'); }
    if (st.gone) break;
  }
  await page.evaluate((c) => { const g = __game, v = g.G.vehicles.list[c.i]; g.step(60); g.lookAt(v.x, 0.3, v.z); g.step(1); g.render(); }, car);
  await shot(page, 'h5_vehicle_scrap');
  ok(wreck[0].wreck > 0.25 && !wreck[0].gone, `a second rocket tears parts off the burnt shell without finishing it (${JSON.stringify(wreck[0])})`);
  ok(wreck.length >= 2 && wreck.length <= 5 && wreck[wreck.length - 1].gone, `after ${wreck.length} more rockets nothing is left of the car but scrap`);
  // ---- machine gun, bunker buster and fire mission, on a block nothing has touched yet ----
  const nw = await page.evaluate(() => {
    const g = __game, R = g.G.RAPIER, cam = g.G.camera, r = {};
    const ray = (n) => { cam.updateMatrixWorld(); const e = cam.matrixWorld.elements; const h = g.G.world.castRay(new R.Ray(cam.position, { x: -e[8], y: -e[9], z: -e[10] }), n, true, undefined, g.GRP_RAY); return h ? { t: h.timeOfImpact, code: g.G.collMap.get(h.collider.handle) } : null; };
    g.walkTo(-47.5, -90); g.step(20);
    const T = g.buildings().filter((b) => b.x > g.player.pos.x && Math.abs(b.z + 90) < 6).sort((a, c) => a.x - c.x)[0];
    r.i = T.i; r.h = T.h;
    // a place to stand with nothing between the gun and the facade, and a few aim points on its wall panels
    let sz = T.z; const spots = [];
    scan: for (const dz of [0, 2, -2, 4, -4, 6, -6]) {
      g.walkTo(-41, T.z + dz); g.step(8);
      for (const dy of [0, 1.2, -1.2, 2.6]) for (const da of [0, 1.4, -1.4, 2.8, -2.8]) {
        g.lookAt(-21, 6.2 + dy, T.z + dz + da); g.step(1);
        const h = ray(40);
        if (h && h.t > 8 && h.code >= 0 && h.code < 2000000 && g.seg(h.code).type === 0) { sz = T.z + dz; spots.push([-21, 6.2 + dy, T.z + dz + da]); r.facade = cam.position.x - cam.matrixWorld.elements[8] * h.t; if (spots.length >= 5) break scan; }
      }
      if (spots.length) break;
    }
    r.sz = sz; r.spots = spots;
    return r;
  });
  const nwState = () => page.evaluate((i) => { const b = __game.buildings().find((b) => b.i === i), s = __game.info().stats; return { lost: b.lost, collapsing: b.collapsing, breaches: s.breaches | 0, glass: s.glass | 0 }; }, nw.i);
  const h0 = await nwState();
  await page.evaluate((a) => { __game.select(3); __game.step(40); __game.lookAt(a[0], a[1], a[2]); for (let i = 0; i < 4; i++) { __game.fire(); __game.step(6); } __game.step(20); }, nw.spots[0]);
  const h1 = await nwState();
  // keep the gun on one spot; a window opening gives nothing to cut, so move along the wall until it is on brick
  let h2 = h1, rounds = 4, tried = 0;
  for (const a of nw.spots) {
    tried++;
    rounds += await page.evaluate((a) => { const g = __game, b0 = g.info().stats.breaches | 0; g.lookAt(a[0], a[1], a[2]); let n = 0; for (; n < 16 && (g.info().stats.breaches | 0) === b0; n++) { g.fire(); g.step(6); } g.step(30); g.render(); return n; }, a);
    h2 = await nwState();
    if (h2.breaches > h1.breaches) break;
  }
  await shot(page, 'i1_machine_gun_wall');
  ok(nw.spots.length > 0 && h1.breaches === h0.breaches && h1.lost - h0.lost <= 2, `a short .50 burst only chips the brickwork (${h1.breaches - h0.breaches} holes, ${h1.lost - h0.lost} segments, ${h1.glass - h0.glass} panes)`);
  ok(h2.breaches > h1.breaches && h2.lost - h0.lost < 10 && !h2.collapsing, `a long burst on one spot saws a hole through the wall (${h2.breaches - h1.breaches} breach after ${rounds} rounds at ${tried} aim point(s), ${h2.lost - h0.lost} whole segments lost)`);
  // machine gun on a parked car
  const mgCar = await page.evaluate(() => {
    const g = __game, L = g.G.vehicles.list; let ci = -1, bd = 1e9;
    for (let i = 0; i < L.length; i++) { const v = L[i], d = Math.hypot(v.x + 38.5, v.z + 60); if (!v.exploded && v.dmg === 0 && Math.abs(v.x + 38.5) < 9 && d < bd) { bd = d; ci = i; } }
    const v = L[ci]; g.walkTo(-38.5, v.z + 8); g.step(20); g.lookAt(v.x, v.y, v.z); g.step(2);
    for (let i = 0; i < 4; i++) { g.fire(); g.step(6); }
    const few = v.dmg, fuseFew = v.fuse;
    for (let i = 0; i < 10; i++) { g.fire(); g.step(6); }
    g.render();
    return { i: ci, few: +few.toFixed(2), fuseFew, dmg: +v.dmg.toFixed(2), fuse: +v.fuse.toFixed(1) };
  });
  await shot(page, 'i2_machine_gun_car');
  let mgBoom = false;
  for (let k = 0; k < 40 && !mgBoom; k++) { await run(15); mgBoom = await page.evaluate((i) => __game.G.vehicles.list[i].exploded, mgCar.i); }
  ok(mgCar.few > 0.05 && mgCar.few < 0.42 && mgCar.fuseFew < 0 && mgCar.dmg > 0.42 && mgBoom, `a few rounds only hole a car, a long burst sets it alight and it blows (${JSON.stringify(mgCar)})`);
  // bunker buster: holes the wall, bursts inside
  const bb0 = await nwState();
  const bb = await page.evaluate((n) => {
    const g = __game, orig = g.G.explode, bangs = [];
    g.G.explode = (x, y, z, R, P, o) => { bangs.push([+x.toFixed(1), +y.toFixed(1), +z.toFixed(1), R]); return orig(x, y, z, R, P, o); };
    g.__bangs = bangs;
    g.walkTo(-41, n.sz); g.step(20); g.select(4); g.step(40); g.lookAt(-21, 8.2, n.sz + 5); g.step(2); g.fire(); g.step(20); g.render();
    return bangs.slice();
  }, nw);
  await shot(page, 'i3_bunker_buster_inside');
  maxDyn = Math.max(maxDyn, await run(70));
  const bb1 = await nwState();
  const burst = (await page.evaluate(() => __game.__bangs.slice())).find((b) => b[3] === 12);
  ok(burst && burst[0] - nw.facade > 1.2 && bb1.lost > bb0.lost && !bb1.collapsing, `bunker buster went through the wall and burst ${burst ? (burst[0] - nw.facade).toFixed(1) : '?'} m inside (${bb1.lost - bb0.lost} segments, ${bb1.glass - bb0.glass} panes blown out)`);
  // fire mission: mark the top of the facade, four shells arrive after a delay
  const fm = await page.evaluate((n) => {
    const g = __game; g.__bangs.length = 0;
    g.walkTo(-41, n.sz + 3); g.step(20); g.select(5); g.step(40); g.lookAt(-21, Math.min(11, n.h - 1.5), n.sz - 4); g.step(2); g.fire();
    const r = { missions: g.W.missions.length, early: 0 };
    g.step(150); r.early = g.__bangs.filter((b) => b[3] === 15).length;
    return r;
  }, nw);
  let fmDyn = 0;
  for (let k = 0; k < 6; k++) { fmDyn = Math.max(fmDyn, await run(15)); if ((await page.evaluate(() => __game.__bangs.filter((b) => b[3] === 15).length)) >= 2) break; }
  await page.evaluate(() => { __game.step(4); __game.render(); });
  await shot(page, 'i4_fire_mission');
  fmDyn = Math.max(fmDyn, await run(330));
  maxDyn = Math.max(maxDyn, fmDyn);
  const fm1 = await nwState();
  const shells = await page.evaluate(() => ({ n: __game.__bangs.filter((b) => b[3] === 15).length, left: __game.W.shells.length + __game.W.missions.length, ms: __game.simMs(30) }));
  await page.evaluate(() => { __game.render(); });
  await shot(page, 'i5_after_fire_mission');
  ok(fm.missions === 1 && fm.early === 0 && shells.n === 4 && shells.left === 0, `fire mission: nothing lands for the first 2.5 s, then ${shells.n} shells, and the mission ends`);
  ok(fm1.lost - bb1.lost > 15, `the shelling tore ${fm1.lost - bb1.lost} more segments out of the block (${fm1.breaches - bb1.breaches} wall breaches; peak ${fmDyn} live bodies, tick ${shells.ms.toFixed(2)} ms afterwards)`);
  // ---- the six tools, on a building nothing has touched ----
  try { await page.exposeFunction('shot', (name) => shot(page, name)); } catch (e) { /* already there */ }
  const tl = await page.evaluate(async () => {
    const g = __game, R = g.G.RAPIER, cam = g.G.camera, P = g.player, r = {}, TS = g.tools.stats;
    const ray = (n) => { cam.updateMatrixWorld(); const e = cam.matrixWorld.elements; const h = g.G.world.castRay(new R.Ray(cam.position, { x: -e[8], y: -e[9], z: -e[10] }), n, true, undefined, g.GRP_RAY); return h ? { t: h.timeOfImpact, code: g.G.collMap.get(h.collider.handle) } : null; };
    const isWall = (h) => h && h.code >= 0 && h.code < 2000000 && g.seg(h.code).type === 0 && g.seg(h.code).state === 0;
    const open = () => !g.G.world.castRay(new R.Ray({ x: P.pos.x, y: P.pos.y + 1, z: P.pos.z }, { x: 0, y: 1, z: 0 }), 60, true, undefined, g.GRP_RAY);
    g.G.testFire = true; g.input.fire = false;
    // a low building with a clear run at one of its walls
    let T = null, D = null, dist = 0;
    for (const b of g.buildings().filter((b) => !b.lost && !b.collapsing && b.F >= 2 && b.F <= 4 && b.rad > 9 && Math.hypot(b.x, b.z) < 260).sort((a, c) => Math.hypot(a.x - 150, a.z - 120) - Math.hypot(c.x - 150, c.z - 120))) {
      for (const d of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        g.walkTo(b.x + d[0] * (b.rad + 9), b.z + d[1] * (b.rad + 9)); g.step(6);
        if (Math.abs(P.pos.y - 0.95) > 0.4 || !open()) continue;
        g.lookAt(b.x, 1.5, b.z); g.step(1);
        const h = ray(40);
        if (isWall(h) && h.t > 5 && h.t < 22) { T = b; D = d; dist = h.t; break; }
      }
      if (T) break;
    }
    if (!T) return { err: 'no building with a clear wall found' };
    r.target = T.name || ('#' + T.i); r.dist = +dist.toFixed(1);
    const home = [P.pos.x, P.pos.z], lostOf = () => g.buildings().find((b) => b.i === T.i).lost;
    const stats = () => ({ ...g.info().stats }), dyn = () => g.info().dyn;
    // 1. structural cutter, from across the street: draw a closed rectangle on the wall with the beam held on. The
    //    lines are clean saw cuts; when the shape closes, the piece inside drops out and nothing else moves.
    g.select(6); g.step(30);
    let s0 = stats();
    g.lookAt(T.x, 1.5, T.z); g.step(1);
    const hwG = ray(40), wp = [P.pos.x - D[0] * hwG.t, P.pos.z - D[1] * hwG.t];
    const cy0 = T.h / T.F + 0.9, cy1 = cy0 + 1.9;   // on the storey above the shop fronts
    g.lookAt(wp[0], (cy0 + cy1) / 2, wp[1]); g.step(1);
    const hw0 = ray(60);
    let ap = null;
    const drawTo = (x, y, z, n = 14) => { if (!ap) ap = [x, y, z]; for (let k = 1; k <= n; k++) { g.lookAt(ap[0] + (x - ap[0]) * k / n, ap[1] + (y - ap[1]) * k / n, ap[2] + (z - ap[2]) * k / n); g.step(1); } ap = [x, y, z]; };
    const onWall = (a, y) => [wp[0] + D[1] * a, y, wp[1] + D[0] * a];
    g.lookAt(...onWall(-1.6, cy0)); g.step(1); ap = onWall(-1.6, cy0);
    g.input.fire = true; g.step(2);
    drawTo(...onWall(1.6, cy0));
    g.render(); await shot('j1_cutter');
    r.cutLine = { kerf: TS.kerf, freed: TS.freed, lost: lostOf(), dyn: dyn(), breaches: (stats().breaches | 0) - (s0.breaches | 0) };   // one line: nothing has come loose yet
    drawTo(...onWall(1.6, cy1)); drawTo(...onWall(-1.6, cy1)); drawTo(...onWall(-1.6, cy0)); drawTo(...onWall(-1.1, cy0), 6);
    g.input.fire = false; g.step(6);
    g.render(); await shot('j1b_cutter_piece');
    g.step(60);
    g.lookAt(wp[0], (cy0 + cy1) / 2, wp[1]); g.step(1);
    const hw1 = ray(60);
    r.cut = { kerf: TS.kerf, freed: TS.freed, lost: lostOf(), collapsed: stats().collapsed - s0.collapsed, breaches: (stats().breaches | 0) - (s0.breaches | 0), wall: +hw0.t.toFixed(1), through: hw1 ? +hw1.t.toFixed(1) : 99 };
    g.render(); await shot('j1c_cutter_opening');
    // ...and from above, a square in the roof: the piece drops to the floor below, the roof round it stays
    let slab = null, sy = 0;
    for (const o of [[0, 0], [2, 1], [-2, 1], [1, -2], [-1, 2], [3, 3], [-3, -3]]) {
      g.setView(T.x + o[0], T.h + 6, T.z + o[1], 0, -1.5); g.lookAt(T.x + o[0], 0, T.z + o[1] + 0.02); g.step(3);
      const h = ray(12);
      if (h && h.code >= 0 && h.code < 2000000 && g.seg(h.code).type === 2 && g.seg(h.code).state === 0 && g.segx.cutKind(h.code) === 2 && Math.min(g.seg(h.code).size[0], g.seg(h.code).size[2]) >= 3.4) { const sp = g.seg(h.code).pos; slab = [sp[0], sp[2]]; sy = P.pos.y + P.eye - h.t; g.setView(slab[0], T.h + 6, slab[1], 0, -1.5); g.lookAt(slab[0], 0, slab[1] + 0.02); g.step(3); r.roofT = ray(12).t; break; }   // the middle of a roof panel: a column stands under each corner
    }
    if (slab !== null) {
      const l0 = lostOf(), c0 = stats().collapsed, f0 = TS.freed, k0 = TS.kerf;
      const q = (a, b) => [slab[0] + a, sy, slab[1] + b];
      g.lookAt(...q(-1.1, -1.1)); g.step(1); ap = q(-1.1, -1.1);
      g.input.fire = true; g.step(2);
      drawTo(...q(1.1, -1.1)); drawTo(...q(1.1, 1.1)); drawTo(...q(-1.1, 1.1)); drawTo(...q(-1.1, -1.1)); drawTo(...q(-0.6, -1.1), 6);
      g.input.fire = false; g.step(8);
      g.render(); await shot('j2_cutter_floor');
      g.step(60);
      g.lookAt(slab[0] + 0.3, 0, slab[1] + 0.3); g.step(1);
      const h2 = ray(30);
      r.floor = { kerf: TS.kerf - k0, freed: TS.freed - f0, lost: lostOf() - l0, collapsed: stats().collapsed - c0, before: +r.roofT.toFixed(1), through: h2 ? +h2.t.toFixed(1) : 99 };
    }
    // 2. torch: close up, on a fresh stretch of the wall
    g.select(7); g.step(30);
    let near = null;
    for (const off of [5, -5, 8, -8, 3, -3]) {
      g.walkTo(home[0] + D[1] * off, home[1] + D[0] * off); g.step(4);
      g.lookAt(P.pos.x - D[0] * 30, 1.5, P.pos.z - D[1] * 30); g.step(1);
      const h = ray(40);
      if (!isWall(h)) continue;
      g.walkTo(P.pos.x - D[0] * (h.t - 2.3), P.pos.z - D[1] * (h.t - 2.3)); g.step(6);
      g.lookAt(P.pos.x - D[0] * 30, 1.5, P.pos.z - D[1] * 30); g.step(1);
      const h2 = ray(5);
      if (isWall(h2) && h2.t < 3.4) { near = h2; break; }
    }
    if (near) {
      const b0 = stats().breaches | 0, d0 = dyn(), gh0 = g.rubble().flying | 0;
      g.input.fire = true; g.step(30); g.render(); await shot('j3_torch'); g.step(120); g.input.fire = false; g.step(10);
      r.torch = { melts: TS.melts, breaches: (stats().breaches | 0) - b0, dyn: dyn() - d0 };
      g.render(); await shot('j3b_torch_hole');
    }
    // 3. gravity gun: pick up a parked car out in the open and throw it at the nearest wall
    g.select(8); g.step(30);
    let car = null, aim = null;
    const cars = g.G.vehicles.list.filter((v) => !v.gone && !v.exploded && v.dmg < 0.2 && Math.hypot(v.x - home[0], v.z - home[1]) < 110).sort((a, c) => Math.hypot(a.x - home[0], a.z - home[1]) - Math.hypot(c.x - home[0], c.z - home[1]));
    find: for (const v of cars) {
      for (let q = 0; q < 8; q++) {
        const a = q * Math.PI / 4;
        g.walkTo(v.x + Math.cos(a) * 8, v.z + Math.sin(a) * 8); g.step(4);
        if (Math.abs(P.pos.y - 0.95) > 0.4 || !open()) continue;
        g.lookAt(v.x, v.y, v.z); g.step(1);
        const h = ray(20);
        if (!h || h.code !== 2000000 + v.i) continue;
        for (let w = 0; w < 12; w++) {
          const wa = w * Math.PI / 6, tx = P.pos.x + Math.cos(wa) * 30, tz = P.pos.z + Math.sin(wa) * 30;
          g.lookAt(tx, 3.2, tz); g.step(1);
          const hw = ray(46);
          if (isWall(hw) && hw.t > 14 && hw.t < 40) { car = v; aim = [tx, tz]; break find; }
        }
      }
    }
    if (car) {
      g.lookAt(car.x, car.y, car.z); g.step(1); g.fire();
      r.grab = g.tools.held ? g.tools.held.kind : 'nothing';
      g.lookAt(P.pos.x + 0.5, 30, P.pos.z + 0.5); g.step(30);
      r.lift = +car.y.toFixed(1);
      g.lookAt(aim[0], 3.2, aim[1]); g.step(50);
      r.carried = +Math.hypot(car.x - P.pos.x, car.z - P.pos.z).toFixed(1); r.held = !!g.tools.held;
      g.render(); await shot('j4_gravity_car');
      const s1 = stats(); g.fire(); g.step(120);
      r.thrown = { hits: TS.hits, B: +(TS.bestB || 0).toFixed(2), damage: (stats().breaches | 0) - (s1.breaches | 0) + stats().segsDestroyed - s1.segsDestroyed, carDmg: +car.dmg.toFixed(2) };
      g.lookAt(aim[0], 2.5, aim[1]); g.step(1); g.render(); await shot('j4b_car_thrown');
    }
    // ...and street furniture: the nearest lamp post comes off its footing and is slung away
    {
      const lamps = g.G.props.list.map((q, i) => ({ i, q })).filter((o) => o.q.st === 0 && o.q.kind === 0).sort((a, c) => Math.hypot(a.q.x - P.pos.x, a.q.z - P.pos.z) - Math.hypot(c.q.x - P.pos.x, c.q.z - P.pos.z));
      let L = null, kind = 'nothing', t0 = TS.throws;
      g.select(8); g.step(20);
      find2: for (const C of lamps.slice(0, 8)) for (const d of [[6, 0.5], [-6, 0.5], [0.5, 6], [0.5, -6]]) {   // stand in the open beside it
        g.walkTo(C.q.x + d[0], C.q.z + d[1]); g.step(6);
        if (Math.abs(P.pos.y - 0.95) > 0.4 || !open()) continue;
        g.lookAt(C.q.x + 0.4, 2.2, C.q.z + 0.3); g.step(1);   // a little off it: the gun takes what lies nearest the line of aim
        t0 = TS.throws; g.fire(); g.step(25);
        kind = g.tools.held ? g.tools.held.kind : 'nothing';
        if (kind !== 'nothing') { L = C; break find2; }
      }
      if (L) {
        let way = [1, 0], room = 0;   // sling it the way there is most room
        for (let q = 0; q < 8; q++) { const c = Math.cos(q * Math.PI / 4), s2 = Math.sin(q * Math.PI / 4); g.lookAt(P.pos.x + c * 20, 5, P.pos.z + s2 * 20); g.step(1); const hh = ray(45), t = hh ? hh.t : 45; if (t > room) { room = t; way = [c, s2]; } }
        g.lookAt(P.pos.x + way[0] * 20, 6, P.pos.z + way[1] * 20); g.step(15); g.fire(); g.step(30);
        r.lamp = { kind, st: L.q.st, thrown: TS.throws - t0, far: +Math.hypot(L.q.x - P.pos.x, L.q.z - P.pos.z).toFixed(1) };
      }
    }
    // 4. portal gun: gate A on the wall, gate B on the ground a long way off; walk in, come out there
    g.select(9); g.step(30);
    let h = null;
    for (const off of [11, -11, 7, -7, 14, -14, 4, -4]) {   // a stretch of standing wall, clear of the earlier holes
      g.walkTo(home[0] + D[1] * off, home[1] + D[0] * off); g.step(6);
      g.lookAt(P.pos.x - D[0] * 30, 1.4, P.pos.z - D[1] * 30); g.step(1);
      h = ray(40);
      if (isWall(h)) break;
    }
    if (h) { g.walkTo(P.pos.x - D[0] * (h.t - 4), P.pos.z - D[1] * (h.t - 4)); g.step(6); g.lookAt(P.pos.x - D[0] * 30, 1.4, P.pos.z - D[1] * 30); g.step(1); }
    g.G.gateView = true;
    g.fire();
    const from = [P.pos.x, P.pos.z];
    let far = null;
    const clear = (x, z) => {   // bare ground under it and nothing within 14 m to be thrown against
      const dn = g.G.world.castRay(new R.Ray({ x, y: 14, z }, { x: 0, y: -1, z: 0 }), 20, true, undefined, g.GRP_RAY);
      if (!dn || dn.timeOfImpact < 13.6) return false;
      for (let q = 0; q < 12; q++) if (g.G.world.castRay(new R.Ray({ x, y: 1.6, z }, { x: Math.cos(q * Math.PI / 6), y: 0, z: Math.sin(q * Math.PI / 6) }), 14, true, undefined, g.GRP_RAY)) return false;
      return true;
    };
    spot: for (const m of [60, 50, 70, 40, 80, 90]) for (const sd of [0, 12, -12, 24, -24, 36, -36]) { const c = [home[0] + D[0] * m + D[1] * sd, home[1] + D[1] * m + D[0] * sd]; if (clear(c[0], c[1])) { far = c; break spot; } }
    if (!far) far = [home[0] + D[0] * 60, home[1] + D[1] * 60];
    r.gateFar = +Math.hypot(far[0] - from[0], far[1] - from[1]).toFixed(0);
    g.setView(far[0], 14, far[1], 0, -1.5); g.lookAt(far[0] + 0.3, 0, far[1] + 0.3); g.step(3); g.fire();   // the second shot opens the second gate
    const gs = g.tools.gates; r.gates = [!!gs[0], !!gs[1]];
    if (gs[0] && gs[1]) {
      g.walkTo(from[0], from[1]); g.step(6); g.lookAt(gs[0].p.x, 1.4, gs[0].p.z); g.step(2); g.render(); r.seen = g.tools.seen; await shot('j5_gate');
      g.input.keys.KeyW = true; let k = 0; for (; k < 240 && !TS.jumps; k++) g.step(1);
      g.input.keys.KeyW = false;
      r.jump = { ticks: k, jumps: TS.jumps, toB: +Math.hypot(P.pos.x - gs[1].p.x, P.pos.z - gs[1].p.z).toFixed(1), speed: +Math.hypot(P.vel.x, P.vel.y, P.vel.z).toFixed(1) };
      g.step(90); r.jump.after = TS.jumps;
      // a rocket fired into B comes out of A
      g.select(0); g.step(30);
      g.setView(gs[1].p.x + 0.2, 10, gs[1].p.z + 0.2, 0, -1.5); g.lookAt(gs[1].p.x, 0, gs[1].p.z); g.step(1); g.fire();
      let out = null; for (let q = 0; q < 30 && !out; q++) { g.step(1); const rk = g.W.rockets[0]; if (rk && Math.hypot(rk.p.x - gs[0].p.x, rk.p.z - gs[0].p.z) < 6) out = +(rk.d.x * gs[0].n.x + rk.d.z * gs[0].n.z).toFixed(2); }
      r.rocketOut = out; g.step(90);
      // a car on the move goes through too: one rolled at gate A comes up out of gate B
      const cv = g.G.vehicles.list.filter((v) => !v.gone && !v.body).sort((a, c) => Math.hypot(a.x - gs[0].p.x, a.z - gs[0].p.z) - Math.hypot(c.x - gs[0].p.x, c.z - gs[0].p.z))[0];
      if (cv) {
        const body = g.G.vehicles.take(cv.i), A = gs[0];
        body.setTranslation({ x: A.p.x + A.n.x * 4.5, y: 1.0, z: A.p.z + A.n.z * 4.5 }, true);
        body.setLinvel({ x: -A.n.x * 14, y: 0, z: -A.n.z * 14 }, true);
        let best = 1e9; for (let q = 0; q < 40; q++) { g.step(1); const t = body.translation(); best = Math.min(best, Math.hypot(t.x - gs[1].p.x, t.z - gs[1].p.z)); }
        r.carGate = { cars: TS.cars, nearB: +best.toFixed(1) };
        g.render(); await shot('j5b_car_through');
      }
      g.G.tools.closeGate(0); g.G.tools.closeGate(1);
    }
    // 5. grapple hook: up the wall on the rope, then let go
    g.walkTo(home[0], home[1]); g.step(6); g.lookAt(P.pos.x - D[0] * (dist + 0.5), Math.min(T.h - 1.2, 11), P.pos.z - D[1] * (dist + 0.5)); g.step(1);
    g.tools.hookKey = true; g.step(1); r.hook = !!g.tools.hook;
    let top = 0; for (let k = 0; k < 120; k++) { g.step(1); top = Math.max(top, P.pos.y); if (k === 25) { g.render(); await shot('j6_grapple'); } }
    r.reel = { top: +top.toFixed(1), on: !!g.tools.hook, L: g.tools.hook ? +g.tools.hook.L.toFixed(1) : -1 };
    g.tools.hookKey = false; g.step(4); r.released = !g.tools.hook; g.step(90);
    // 6. slow motion: game time runs at under a third of real time, the charge runs out, and it recharges
    const t0 = g.G.time; g.slow(true);
    for (let k = 0; k < 60; k++) { const ts = g.timeScale(1 / 60); g.step(1, ts / 60); }
    r.slow = { ratio: +(g.G.time - t0).toFixed(2), energy: +g.tools.energy.toFixed(2) };
    g.render(); await shot('j7_slow_motion');
    for (let k = 0; k < 60 * 8; k++) g.timeScale(1 / 60);
    r.slowOff = { on: g.tools.slow, ts: +g.tools.ts.toFixed(2) };
    for (let k = 0; k < 60 * 16; k++) g.timeScale(1 / 60);
    r.recharged = +g.tools.energy.toFixed(2);
    g.G.testFire = false;
    return r;
  });
  report.passes.fallback.tools = tl;
  ok(!tl.err, `tools test found a building to work on (${tl.err || tl.target + ', ' + tl.dist + ' m away'})`);
  ok(tl.cutLine && tl.cutLine.kerf >= 10 && tl.cutLine.freed === 0 && tl.cutLine.lost === 0 && tl.cutLine.breaches === 0, `structural cutter: one line across a wall is a clean saw cut and nothing falls (${JSON.stringify(tl.cutLine)})`);
  ok(tl.cut && tl.cut.freed >= 1 && tl.cut.collapsed === 0 && tl.cut.breaches === 0 && tl.cut.through > tl.cut.wall + 0.4, `closing the rectangle drops the piece out and leaves an opening, nothing else moves (${JSON.stringify(tl.cut)})`);
  ok(tl.floor && tl.floor.freed >= 1 && tl.floor.collapsed === 0 && tl.floor.lost <= 2 && tl.floor.through > tl.floor.before + 0.15, `a square sawn in the roof drops to the floor below: a clean shaft, no collapse (${JSON.stringify(tl.floor)})`);
  ok(tl.torch && tl.torch.melts >= 1 && tl.torch.breaches >= 1 && tl.torch.dyn <= 2, `torch melts a doorway through the wall at arm's length and leaves no rubble (${JSON.stringify(tl.torch)})`);
  ok(tl.grab === 'veh' && tl.held && tl.carried < 12 && tl.lift > 3, `gravity gun lifts a parked car overhead and carries it round (${tl.grab}, ${tl.lift} m up, then ${tl.carried} m ahead)`);
  ok(tl.lamp && tl.lamp.kind === 'prop' && tl.lamp.thrown === 1 && tl.lamp.far > 10, `gravity gun pulls up a lamp post it was only roughly aimed at and slings it down the street (${JSON.stringify(tl.lamp)})`);
  ok(tl.thrown && tl.thrown.hits >= 1 && tl.thrown.B >= 0.5 && tl.thrown.damage >= 1 && tl.thrown.carDmg >= 0.3,   // a single glancing blow costs the car 0.3, a square one more
     `the thrown car smashes into the wall and breaks it (${JSON.stringify(tl.thrown)})`);
  ok(tl.seen >= 1, `with both gates open, the one in view shows what is beyond the other (${tl.seen} view drawn)`);
  ok(tl.carGate && tl.carGate.cars >= 1 && tl.carGate.nearB < 8, `a car rolled into gate A comes out of gate B (${JSON.stringify(tl.carGate)})`);
  ok(tl.gates && tl.gates[0] && tl.gates[1] && tl.jump && tl.jump.jumps === 1 && tl.jump.toB < 6 && tl.jump.after === 1, `walking into gate A comes out of gate B ${tl.gateFar} m away, once (${JSON.stringify(tl.jump)})`);
  ok(tl.rocketOut !== null && tl.rocketOut > 0.8, `a rocket fired into gate B flies out of gate A (heading ${tl.rocketOut} along its normal)`);
  ok(tl.hook && tl.reel.top > 4 && tl.released, `grapple hook reels the player up the wall and lets go (${JSON.stringify(tl.reel)})`);
  ok(tl.slow.ratio < 0.45 && tl.slow.ratio > 0.2 && tl.slowOff.on === false && tl.slowOff.ts === 1 && tl.recharged > 0.9, `slow motion: 1 s of play is ${tl.slow.ratio} s of game time; it runs out and recharges (${JSON.stringify(tl.slowOff)}, ${tl.recharged})`);
  ok(maxDyn <= 800, `active dynamic fragments stayed within the 800 cap (peak ${maxDyn})`);
  // simulation cost (CPU side only; SwiftShader render time is not representative of a GPU)
  await page.evaluate(() => { __game.walkTo(190, 150); __game.step(400); });
  const idle = await page.evaluate(() => ({ idle: __game.simMs(120), fixed: __game.info().fixed, audio: __game.G.audio.state() }));
  report.passes.fallback.perf = { simMsMidCollapse: +busy.ms.toFixed(2), liveBodiesMidCollapse: busy.dyn, simMsIdle: +idle.idle.toFixed(2), activeColliders: idle.fixed, peakLiveBodies: maxDyn };
  ok(busy.ms < 12, `sim+physics tick mid-collapse with ${busy.dyn} live rigid bodies: ${busy.ms.toFixed(2)} ms (frame budget 16.6 ms at 60 FPS)`);
  ok(idle.idle < 3, `idle sim tick: ${idle.idle.toFixed(2)} ms with ${idle.fixed} awake colliders of ${info.segs} segments`);
  report.passes.fallback.audio = idle.audio;
  ok(idle.audio && idle.audio !== 'none', `Web Audio graph running (${JSON.stringify(idle.audio)})`);
  // ---- frustum culling: per-building batches must change what is submitted, never what is drawn ----
  const cull = await page.evaluate(() => {
    const g = __game, cv = document.getElementById('c'), sp = g.info().spawn;
    const wrecked = g.buildings().filter((b) => b.lost > 0.2).sort((a, b) => b.lost - a.lost).slice(0, 3);
    const views = [['street', sp[0], 1.7, sp[1], sp[0], 1.7, sp[1] - 60], ['up', sp[0], 1.7, sp[1], sp[0] + 6, 70, sp[1] - 12], ['skyline', -150, 160, -420, 0, 20, -150]];
    wrecked.forEach((b, k) => {
      views.push(['wreck' + k, b.x + b.rad + 14, 6, b.z + b.rad + 14, b.x, 3, b.z]);
      views.push(['away' + k, b.x, 14, b.z, b.x + b.rad + 60, 0, b.z + b.rad + 60]);     // from the footprint, looking out over the rubble field
    });
    const out = { batches: g.info().batches, views: [] };
    for (const [name, x, y, z, tx, ty, tz] of views) {
      g.setView(x, y, z, 0, 0); g.lookAt(tx, ty, tz); g.step(1);
      g.culling(false); g.render(); const off = cv.toDataURL(); const dOff = { ...g.info().draw };
      g.culling(true); g.render(); const on = cv.toDataURL(); const dOn = { ...g.info().draw };
      out.views.push({ name, same: on === off, on: dOn, off: dOff });
    }
    return out;
  });
  report.passes.fallback.culling = cull;
  const diff = cull.views.filter((v) => !v.same).map((v) => v.name);
  ok(diff.length === 0, `culling on/off renders pixel-identical frames in ${cull.views.length} views incl. wrecked buildings (${diff.length ? 'DIFFERENT: ' + diff.join(', ') : 'all equal'})`);
  const sv = cull.views[0];
  ok(cull.batches > 60 && sv.on.calls < sv.off.calls * 0.6 && sv.on.tris < sv.off.tris * 0.75, `street view submits ${sv.on.calls} draw calls / ${(sv.on.tris / 1e6).toFixed(2)} M triangles with culling vs ${sv.off.calls} / ${(sv.off.tris / 1e6).toFixed(2)} M without (${cull.batches} batches)`);
  report.passes.fallback.final = await page.evaluate(() => __game.info());
  // The only console line allowed here is Chromium's own report of the request this pass blocks on purpose.
  const net = log.errors.filter((e) => /^Failed to load resource: net::ERR_INTERNET_DISCONNECTED/.test(e));
  log.expectedNetworkErrors = net.length;
  log.errors = log.errors.filter((e) => !net.includes(e));
  report.passes.fallback.log = log;
  ok(net.length === log.requests, `only console output: ${net.length} browser network-failure line(s) for the ${log.requests} blocked Overpass request(s)`);
  ok(log.errors.length === 0, `zero script console errors / uncaught exceptions (${log.errors.length})`);
  if (log.errors.length) console.log(log.errors.slice(0, 5).join('\n'));
  await page.close();
}

// ================= pass 2: Overpass answered (synthetic OSM payload) =================
if (RUN(2)) {
  console.log('PASS 2  Overpass path with a synthetic OSM payload');
  const { page, log } = await open(browser, '?test', { mock: mockOSM() });
  await ready(page);
  const info = await page.evaluate(() => __game.info());
  report.passes.osm = { info };
  ok(info.source === 'osm', 'map source is the Overpass response');
  ok(info.buildings > 60, `OSM footprints extruded: ${info.buildings} buildings, ${info.segs} segments`);
  const lm = await page.evaluate(() => ({ t: __game.landmarks.theater && __game.landmarks.theater.name, d: __game.landmarks.depot && __game.landmarks.depot.name, tall: __game.landmarks.tallest && __game.landmarks.tallest.h }));
  ok(/Paramount/.test(lm.t || '') && /Depot/.test(lm.d || ''), `landmarks recognised from OSM tags (${lm.t} / ${lm.d})`);
  const abO = await page.evaluate(() => { const i = __game.info(); return { places: (__game.landmarks.places || []).map((p) => p.id), signs: __game.landmarks.signs, destroyed: i.stats.segsDestroyed, dyn: i.dyn }; });
  ok(abO.places.includes('paramount') && abO.signs.board + abO.signs.letters + abO.signs.hang + abO.signs.blade > 10 && abO.destroyed === 0 && abO.dyn === 0, `OSM footprints get their places and shop signs too, and start whole (${JSON.stringify(abO)})`);
  await page.evaluate(() => { __game.photo(true); __game.setView(-150, 55, 95, 0, 0); __game.lookAt(-20, 18, -120); __game.step(3); __game.render(); });
  await shot(page, 'f_osm_skyline');
  const sp = await page.evaluate(() => { __game.photo(false); const s = __game.info().spawn; __game.walkTo(s[0], s[1]); __game.step(30); __game.player.yaw = s[2]; __game.step(2); __game.render(); return s; });
  await shot(page, 'f2_osm_street');
  const fsO = await frameStats(page);
  ok(fsO.black < 0.03 && fsO.luma > 50, `OSM street frame is lit (black ${fsO.black}, luma ${fsO.luma})`);
  const r = await page.evaluate(() => { const b = __game.buildings().filter((b) => b.F >= 2 && b.F <= 4).sort((a, c) => Math.hypot(a.x - __game.player.pos.x, a.z - __game.player.pos.z) - Math.hypot(c.x - __game.player.pos.x, c.z - __game.player.pos.z))[0]; __game.demolish(b.i); __game.step(120); return { ...__game.info().stats, dyn: __game.info().dyn }; });
  ok(r.collapsed >= 1 && r.segsDestroyed > 30, `OSM-derived building collapses (${JSON.stringify(r)})`);
  report.passes.osm.log = log;
  ok(log.errors.length === 0, `zero console errors / uncaught exceptions (${log.errors.length})`);
  if (log.errors.length) console.log(log.errors.slice(0, 5).join('\n'));
  await page.close();
}

// ================= pass 3: the real frame loop =================
if (RUN(3)) {
  console.log('PASS 3  real requestAnimationFrame loop + click to deploy');
  const { page, log } = await open(browser, '?offline');
  await ready(page);
  await page.waitForSelector('#deploy', { state: 'visible', timeout: 20000 });
  await shot(page, 'g_title_overlay');
  page.on('console', (m) => { if (/^EV /.test(m.text())) console.log('   ', m.text()); });
  await page.evaluate(() => { for (const ev of ['blur', 'focus', 'pointerlockchange', 'keyup', 'keydown']) (ev === 'pointerlockchange' ? document : window).addEventListener(ev, (e) => console.log('EV ' + ev + ' ' + (e.code || '') + ' t=' + __game.G.time.toFixed(2) + ' lock=' + !!document.pointerLockElement)); });
  await page.mouse.click(960, 600);
  // software rendering runs this pass at a few frames per second, so wait on state rather than wall-clock time
  await page.waitForFunction(() => !!document.pointerLockElement, null, { timeout: 20000 }).catch(() => {});
  const locked = await page.evaluate(() => !!document.pointerLockElement);
  // headless Chromium may refuse pointer lock; drive the loop directly in that case
  if (!locked) await page.evaluate(() => { __game.resume(); });
  await page.waitForTimeout(600);
  const p0 = await page.evaluate(() => [__game.player.pos.x, __game.player.pos.z, __game.G.time]);
  await page.keyboard.down('KeyW');
  await page.waitForFunction((t0) => __game.G.time > t0 + 1.0, p0[2], { timeout: 60000 });
  const dbg = await page.evaluate(() => ({ W: !!__game.input.keys.KeyW, keys: Object.keys(__game.input.keys).filter((k) => __game.input.keys[k]), vel: [__game.player.vel.x, __game.player.vel.y, __game.player.vel.z].map((v) => +v.toFixed(2)), pos: [__game.player.pos.x, __game.player.pos.y, __game.player.pos.z].map((v) => +v.toFixed(2)), yaw: __game.player.yaw, pitch: __game.player.pitch, fly: __game.player.fly, g: __game.player.grounded, locked: __game.input.locked, t: __game.G.time }));
  await page.keyboard.up('KeyW');
  const p1 = await page.evaluate(() => [__game.player.pos.x, __game.player.pos.z]);
  if (Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) <= 2.5) console.log('   walk diagnostics', JSON.stringify({ p0, p1, dbg }));
  ok(Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 2.5, `W key walks in the live loop (${Math.hypot(p1[0] - p0[0], p1[1] - p0[1]).toFixed(1)} m in 1 s of game time)`);
  // mouse look (dispatched with explicit deltas: headless pointer lock reports absolute coordinates as movement)
  const look0 = await page.evaluate(() => { const r = [__game.player.yaw, __game.player.pitch]; document.dispatchEvent(new MouseEvent('mousemove', { movementX: 140, movementY: -30 })); return r; });
  await page.waitForFunction((y0) => __game.player.yaw !== y0, look0[0], { timeout: 20000 }).catch(() => {});
  const look1 = await page.evaluate(() => [__game.player.yaw, __game.player.pitch]);
  ok(look1[0] < look0[0] - 0.2 && look1[1] > look0[1] + 0.03, `mouse look turns the view (yaw ${look0[0].toFixed(2)} -> ${look1[0].toFixed(2)}, pitch ${look0[1].toFixed(2)} -> ${look1[1].toFixed(2)})`);
  await page.mouse.down(); await page.waitForFunction(() => __game.W.shots > 0, null, { timeout: 20000 }).catch(() => {}); await page.mouse.up();
  await page.keyboard.press('Digit2');
  await page.waitForFunction(() => __game.W.cur === 1, null, { timeout: 30000 }).catch(() => {});
  const sw2 = await page.evaluate(() => __game.W.cur);
  await page.keyboard.press('Digit3'); await page.waitForTimeout(300);
  await page.keyboard.press('Digit1');
  await page.waitForFunction(() => __game.W.cur === 0 && __game.W.next < 0, null, { timeout: 30000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const live = await page.evaluate(() => ({ pitch: +__game.player.pitch.toFixed(2), t: __game.G.time, fps: +document.getElementById('fps').textContent, w: __game.W.cur, shots: __game.W.shots, perf: __game.info().perf, hud: getComputedStyle(document.getElementById('hud')).opacity }));
  report.passes.live = { pointerLock: locked, ...live };
  ok(live.t > 0.8, `frame loop advanced game time (${live.t.toFixed(1)} s), pointer lock ${locked ? 'granted' : 'not available headless'}`);
  ok(Math.abs(live.pitch) < 0.6, `view stays level through clicks and key presses (pitch ${live.pitch})`);
  ok(sw2 === 1 && live.w === 0, 'number keys switch weapons in the live loop (2, then 3 cancelled by 1)');
  ok(!locked || live.shots >= 1, `left click fires in the live loop (${live.shots} shot(s))`);
  // automatic resolution scaling: the software renderer is far below 60 FPS, so the scale must come down by itself
  const sc0 = await page.evaluate(() => ({ ...__game.scaling(), fps: +document.getElementById('fps').textContent }));
  await page.waitForFunction(() => __game.scaling().scale <= 0.6, null, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(6000);
  const sc1 = await page.evaluate(() => ({ ...__game.scaling(), fps: +document.getElementById('fps').textContent, label: document.getElementById('rscale').textContent, cw: document.getElementById('c').width, ch: document.getElementById('c').height }));
  report.passes.live.scaling = { before: sc0, after: sc1, fpsAt100: live.fps };
  ok(sc1.scale <= 0.6 && sc1.cw <= 1920 * 0.6 + 2, `render scale adapts by itself when frames are slow: ${sc1.label} (canvas ${sc1.cw}x${sc1.ch}, shadow map ${sc1.shadow}) on the software renderer`);
  ok(sc1.ms < sc1.firstMs * 0.7 || sc1.firstMs < 18, `lower render scale shortened the frame: ${sc1.firstMs.toFixed(0)} ms at 100% -> ${sc1.ms.toFixed(0)} ms at ${sc1.label}`);
  await shot(page, 'g2_live_loop');
  console.log(`  note: software-rendered FPS here = ${live.fps} (SwiftShader, not a GPU); CPU sim ${live.perf.sim.toFixed(2)} ms, render submit ${live.perf.render.toFixed(1)} ms`);
  report.passes.live.log = log;
  ok(log.errors.length === 0, `zero console errors / uncaught exceptions (${log.errors.length})`);
  if (log.errors.length) console.log(log.errors.slice(0, 5).join('\n'));
  await page.close();
}

await browser.close();
fs.writeFileSync(path.join(shots, 'report.json'), JSON.stringify(report, null, 2));
console.log(report.failures.length ? `\n${report.failures.length} FAILURE(S)` : '\nALL CHECKS PASSED');
process.exit(report.failures.length ? 1 : 0);
