// DUSTFALL — Downtown Abilene demolition sandbox. Entry point.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { G, GRP_RAY, CODE_VEH } from './ctx.js';
import { clamp } from './util.js';
import { loadMap } from './map.js';
import { buildCity, city, makeSignTexture, makeGhostTexture } from './city.js';
import { cutKind, segSevered, segKind, finalize, setCulling, blast, spoil, update as segUpdate, counts, rubbleStats, buildings, sState, sPos, sType, sSize, segGlass, ST, demolish, activate } from './segs.js';
import { makeSegMaterial, makeSky, shared, SUN_DIR, HAZE, FOG_DENSITY } from './materials.js';
import { buildVehicles, buildProps, vehicles, propsApi, cullVehicles, setVehicleCulling } from './things.js';
import { initFX, fx } from './fx.js';
import { audio } from './audio.js';
import { player, input, initPlayer, updatePlayer, applyCamera, bindInput, knock, teleport } from './player.js';
import { initWeapons, updateWeapons, selectWeapon, fireOnce, altOnce, W, WEAPONS, resizeVM } from './weapons.js';
import { initHUD, setStatus, showReady, setOverlay, updateHUD, hudFlash, setScaleHUD } from './hud.js';
import { makeDRS } from './drs.js';
import { makePost } from './post.js';
import { initTools, updateTools, timeScale, TOOL, renderGates } from './tools.js';

const params = new URLSearchParams(location.search);
const TEST = params.has('test');
let renderer, scene, camera, sun, sunTarget, world;
let started = false, running = false;
const pending = [];
const perf = { sim: 0, render: 0 };

function showError(e) {
  const el = document.getElementById('err');
  if (el) el.textContent = 'Error: ' + (e && e.stack ? e.stack : e);
  console.error(e);
}

function updateSun() {
  // shadow frustum follows the camera and widens with altitude so the skyline shot is still shadowed
  const c = camera.position;
  const half = clamp(95 + c.y * 2.6, 95, 560);
  const cam = sun.shadow.camera;
  if (Math.abs(cam.right - half) > 1) {
    cam.left = -half; cam.right = half; cam.top = half; cam.bottom = -half;
    cam.updateProjectionMatrix();
  }
  const texel = (half * 2) / sun.shadow.mapSize.x;
  const fx2 = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const lead = half * 0.45;
  const tx = Math.round((c.x + fx2 * lead) / (texel * 8)) * texel * 8, tz = Math.round((c.z + fz * lead) / (texel * 8)) * texel * 8;
  sunTarget.position.set(tx, 0, tz);
  sun.position.set(tx + SUN_DIR.x * 900, SUN_DIR.y * 900, tz + SUN_DIR.z * 900);
  sun.shadow.bias = -0.00012 - half * 0.0000012;
  sun.shadow.normalBias = 0.02 + half * 0.0006;
}

// One explosion: visuals, sound, and blast damage to structure, vehicles, props, charges and the player.
G.explode = (x, y, z, R, P, opts) => { pending.push([x, y, z, R, P, opts || {}]); };
// a strike with no fireball: a bullet, or the precursor charge of a tandem warhead. Masonry only; the caller deals with whatever else it hit.
G.hit = (x, y, z, R, P, B) => { blast(x, y, z, R, P, B); };
function doExplode(x, y, z, R, P, opts) {
  fx.explosion(x, y, z, R);
  audio.explosion(x, y, z, clamp(R / 9, 0.5, 1.4));
  const B = opts.B || R * 0.1;
  // a charge of any size going off on or just above the ground digs into it
  if (y < 1.3 && B >= 0.9) { const cr = B * 0.5 * (1 - y * 0.35); fx.crater(x, z, cr); spoil(x, z, cr); }
  blast(x, y, z, R, P, B);
  vehicles.blast(x, y, z, R, P, B, opts.noVeh);
  propsApi.blast(x, y, z, R, P, B);
  // sympathetic detonation of nearby satchel charges
  for (let i = W.charges.length - 1; i >= 0; i--) {
    const c = W.charges[i];
    if (Math.hypot(c.p.x - x, c.p.y - y, c.p.z - z) < R * 0.45) {
      c.mesh.visible = false; W.charges.splice(i, 1);
      pending.push([c.p.x, c.p.y, c.p.z, WEAPONS[2].R, WEAPONS[2].P, { B: WEAPONS[2].B }]);
    }
  }
  const ex = camera.position.x - x, ey = camera.position.y - y, ez = camera.position.z - z;
  const d = Math.hypot(ex, ey, ez);
  G.shake = Math.min(1.6, G.shake + clamp((R * 3.2) / (d + 2), 0, 1.3));
  if (d < R * 1.5 && !player.fly) {
    const f = 1 - d / (R * 1.5), l = d || 1;
    knock((ex / l) * 13 * f, 5.5 * f + 1.5, (ez / l) * 13 * f);
    hudFlash(f * 1.2);
  }
}

let photo = false;
function setPhoto(on) { photo = on; document.getElementById('hud').style.visibility = on ? 'hidden' : 'visible'; }

function tick(dt, real) {
  G.time += dt;
  G.realDt = real || dt;
  shared.uTime.value = G.time;
  const py = player.yaw, pp = player.pitch;
  updatePlayer(dt * (G.pScale || 1));
  player.yawRate = (player.yaw - py) / dt; player.pitchRate = (player.pitch - pp) / dt;
  applyCamera(camera, G.shake);
  camera.updateMatrixWorld();
  if (pending.length) {
    const list = pending.splice(0);
    for (const e of list) doExplode(e[0], e[1], e[2], e[3], e[4], e[5]);
  }
  updateWeapons(dt);
  world.timestep = dt;
  world.step();
  segUpdate(dt);
  vehicles.update(dt);
  propsApi.update(dt);
  G.glass.flush();
  fx.update(dt);
  G.shake = Math.max(0, G.shake - dt * 2.4);
  const th = city.landmarks.theater;
  if (th) th.light.intensity = sState[th.marqueeSeg] === ST.STATIC ? 46 + Math.sin(G.time * 7) * 5 : 0;
  updateSun();
}
const draw = { calls: 0, tris: 0 };
let post = null;
const drawStats = () => { draw.calls = renderer.info.render.calls; draw.tris = renderer.info.render.triangles; };
function render() {
  // on the leanest tiers the shadow map is only redrawn every few frames (the sun does not move)
  frameNo++;
  if (shadowEvery > 1) { renderer.shadowMap.autoUpdate = false; if (frameNo % shadowEvery === 0 || !sun.shadow.map) renderer.shadowMap.needsUpdate = true; }
  else renderer.shadowMap.autoUpdate = true;
  renderGates(renderer, scene, camera, cullVehicles);
  cullVehicles(camera);
  if (post) post.render(scene, camera, drawStats);
  else { renderer.render(scene, camera); drawStats(); }
  if (photo) return;
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(G.vm.scene, G.vm.camera);
  renderer.autoClear = true;
}

// ---- automatic resolution scaling ---------------------------------------------------------------
// The canvas is rendered at `scale` pixels per CSS pixel and stretched by the browser. src/drs.js decides the scale.
const SHADOW_TIERS = [4096, 2048, 1024];
const SCALE_KEY = 'dustfall.render.v1';
let drs = null, gpuTimer = null, shadowBase = 4096, appliedTier = 0, saveT = 0, hiddenSkip = 0;
// Quality tiers, each cheaper than the last: shadow map 4096, 2048, 1024; then ambient occlusion goes; then bloom
// goes, shadows are redrawn every other frame and the views through the gates shrink; and last, shadows at 512
// redrawn every fourth frame and the gates show light only.
const LEAN_TIERS = 3;
let shadowEvery = 1, frameNo = 0;
function setShadowTier(t) {
  appliedTier = t;
  const lean = t - (SHADOW_TIERS.length - 1);       // 1: no ambient occlusion, 2: no bloom either, 3: the least
  if (post) { post.ao = lean < 1; post.bloom = lean < 2; }
  shadowEvery = lean >= 3 ? 4 : lean >= 2 ? 2 : 1;
  G.gateScale = lean >= 2 ? 0.33 : 0.5; G.gateView = lean < 3;
  const size = Math.min(shadowBase, lean >= 3 ? 512 : SHADOW_TIERS[Math.min(t, SHADOW_TIERS.length - 1)]);
  if (sun.shadow.mapSize.x === size) return;
  sun.shadow.mapSize.set(size, size);
  if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
}
function applyScale(scale, tier) {
  if (Math.abs(renderer.getPixelRatio() - scale) > 1e-3) renderer.setPixelRatio(scale);
  if (tier !== appliedTier) setShadowTier(tier);
  setScaleHUD(scale * 100 / (window.devicePixelRatio || 1), tier);
}
// GPU time per frame where the browser exposes it (Chrome and Edge on desktop); null elsewhere.
function makeGpuTimer(gl) {
  const ext = gl.getExtension && gl.getExtension('EXT_disjoint_timer_query_webgl2');
  if (!ext) return null;
  const pending = [];
  let active = null, last = null;
  return {
    begin() { if (pending.length < 4) { active = gl.createQuery(); gl.beginQuery(ext.TIME_ELAPSED_EXT, active); } },
    end() { if (active) { gl.endQuery(ext.TIME_ELAPSED_EXT); pending.push(active); active = null; } },
    // newest finished measurement in ms, or null if none arrived since the last call
    read() {
      last = null;
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
        const q = pending.shift();
        if (!disjoint) last = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        gl.deleteQuery(q);
      }
      return last;
    },
  };
}
function initScaling(refreshMs) {
  const dpr = window.devicePixelRatio || 1;
  const cap = Math.min(dpr, parseFloat(params.get('dpr')) || 2);
  const pin = parseFloat(params.get('scale'));
  if (pin > 0) { applyScale(clamp(pin, 0.25, 3), appliedTier); return; }      // ?scale=0.7 pins it
  let mem = null;
  try { mem = JSON.parse(localStorage.getItem(SCALE_KEY) || 'null'); } catch (e) { /* private mode */ }
  const fresh = mem && mem.w === innerWidth && mem.h === innerHeight && mem.dpr === dpr;
  drs = makeDRS({
    maxScale: cap, minScale: Math.min(0.33, cap), softFloor: Math.min(0.8, cap), refreshMs,
    startScale: fresh ? mem.scale : Math.min(1, cap), startTier: fresh ? mem.tier : 0,
    shadowTiers: SHADOW_TIERS.length - 1 + LEAN_TIERS,
  });
  gpuTimer = makeGpuTimer(renderer.getContext());
  document.addEventListener('visibilitychange', () => { hiddenSkip = 3; });
  applyScale(drs.scale, drs.tier);
}
function scaleFrame(frameMs, simMs, dt) {
  if (!drs) return;
  const g = gpuTimer ? gpuTimer.read() : null;
  if (G.time < 2) return;                       // shaders are still compiling
  if (document.hidden) hiddenSkip = 3;          // the first frames after the tab comes back are not a measurement
  const r = drs.sample(hiddenSkip > 0 ? (hiddenSkip--, 0) : frameMs, simMs, g);
  if (r) { applyScale(r.scale, r.tier); saveT = 5; }
  else if (saveT > 0 && (saveT -= dt) <= 0) {
    try { localStorage.setItem(SCALE_KEY, JSON.stringify({ scale: drs.scale, tier: drs.tier, w: innerWidth, h: innerHeight, dpr: window.devicePixelRatio || 1 })); } catch (e) { /* ignore */ }
  }
}
// Display refresh interval, measured on empty frames while the title screen is up.
function measureRefresh() {
  return new Promise((res) => {
    const d = []; let p = 0, n = 0;
    const f = (t) => {
      if (p) d.push(t - p);
      p = t;
      if (++n < 24) requestAnimationFrame(f);
      else { d.sort((a, b) => a - b); res(d[Math.floor(d.length / 2)] || 16.7); }
    };
    requestAnimationFrame(f);
    setTimeout(() => res(16.7), 1500);   // hidden tab: frames never come
  });
}

let last = 0;
function frame(t) {
  requestAnimationFrame(frame);
  const rawMs = t - last;
  const raw = Math.min(rawMs / 1000, 0.25);
  last = t;
  if (!running) return;
  // below 30 FPS take up to three sub-steps so the game keeps real-time speed instead of going slow-motion
  // ...but only while a tick is cheap: when the simulation itself is what is slow, more of it per frame would only
  // dig the hole deeper, so the game runs a little slow for a moment instead
  const n = (G.simLoad || 0) > 8 ? 1 : Math.min(3, Math.max(1, Math.ceil(raw * 30 - 0.01)));
  const dt = clamp(Math.min(raw, 0.1) / n, 1 / 240, n > 1 ? 1 / 30 : 1 / 24);
  const t0 = performance.now();
  const ts = timeScale(raw);      // slow motion
  for (let i = 0; i < n; i++) tick(dt * ts, dt);
  const t1 = performance.now();
  G.simLoad = (G.simLoad || 0) + ((t1 - t0) / n - (G.simLoad || 0)) * 0.15;
  if (gpuTimer) gpuTimer.begin();
  render();
  if (gpuTimer) gpuTimer.end();
  const t2 = performance.now();
  perf.sim += (t1 - t0 - perf.sim) * 0.05; perf.render += (t2 - t1 - perf.render) * 0.05;
  updateHUD(dt, raw);
  scaleFrame(rawMs, (t1 - t0) / n, raw);    // cost of one tick: what the simulation would take at the target rate
}

function findSpawn() {
  let best = null, bd = 1e9;
  for (const r of city.streets) {
    const bonus = /cypress/i.test(r.name) ? -160 : 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      for (let t = 0; t <= L; t += 8) {
        const x = a[0] + ((b[0] - a[0]) * t) / L, z = a[1] + ((b[1] - a[1]) * t) / L;
        const d = Math.hypot(x + 30, z + 120) + bonus;
        if (d < bd) { bd = d; let ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L; if (ez > 0) { ex = -ex; ez = -ez; } best = { x: x + ez * 2.5, z: z - ex * 2.5, yaw: Math.atan2(-ex, -ez) }; }
      }
    }
  }
  return best || { x: 0, z: -60, yaw: 0 };
}

async function boot() {
  initHUD();
  const canvas = document.getElementById('c');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: TEST });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, parseFloat(params.get('dpr')) || 1.5, parseFloat(params.get('scale')) || 9));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  if (params.get('post') !== '0') post = makePost(renderer);
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HAZE, FOG_DENSITY);
  camera = new THREE.PerspectiveCamera(64, innerWidth / innerHeight, 0.12, 5000);
  G.camera = camera; G.scene = scene; G.renderer = renderer;
  scene.add(makeSky());
  // golden-hour key light + sky/ground bounce
  sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1.0, 0.80, 0.58, THREE.SRGBColorSpace), 5.2);
  sun.castShadow = true;
  shadowBase = parseInt(params.get('shadow')) || 4096;
  sun.shadow.mapSize.set(shadowBase, shadowBase);
  sun.shadow.camera.near = 50; sun.shadow.camera.far = 2200;
  sun.shadow.radius = 2.2;   // wider filter: softer shadow edges
  sunTarget = new THREE.Object3D();
  scene.add(sunTarget); sun.target = sunTarget; scene.add(sun);
  // cool sky fill from the side away from the sun: gives shaded walls some form and lets their relief read
  const fill = new THREE.DirectionalLight(new THREE.Color().setRGB(0.90, 0.89, 0.94, THREE.SRGBColorSpace), 0.5);
  fill.position.set(0.62, 0.50, -0.60); scene.add(fill);
  scene.add(new THREE.HemisphereLight(new THREE.Color().setRGB(0.85, 0.86, 0.92, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.66, 0.54, 0.42, THREE.SRGBColorSpace), 2.5));

  setStatus('Loading physics engine…');
  await RAPIER.init();
  G.RAPIER = RAPIER;
  world = new RAPIER.World({ x: 0, y: -12, z: 0 });
  G.world = world;
  world.integrationParameters.numSolverIterations = 2; // rubble doesn't need stiff stacking

  const map = await loadMap(setStatus, { offline: params.has('offline') });
  await new Promise((r) => setTimeout(r, 0));
  buildCity(scene, map, renderer, setStatus);
  setStatus('Assembling structural segments…');
  await new Promise((r) => setTimeout(r, 0));
  finalize(scene, makeSegMaterial(makeSignTexture(renderer.capabilities.maxTextureSize), makeGhostTexture()));
  const sp = findSpawn();
  buildVehicles(scene, sp);
  const pinfo = buildProps(scene);
  initFX(scene);
  initWeapons(scene);
  initTools(scene);
  G.toolsUpdate = (dt) => updateTools(dt, G.realDt || dt);
  G.hudFlash = hudFlash;
  initPlayer(sp.x, sp.z, sp.yaw);
  activate(sp.x, sp.z, 40, true);
  world.step();

  document.getElementById('source').textContent = map.source === 'osm' ? 'LIVE OPENSTREETMAP' : 'BUILT-IN STREET MAP';
  const c = counts();
  const info = `${map.source === 'osm' ? 'OpenStreetMap live data' : 'Built-in street map'} · ${city.blds.length} buildings · ${c.segs.toLocaleString('en-US')} structural segments · ${vehicles.list.length} vehicles`;
  showReady(info);

  bindInput(canvas, (locked) => {
    if (locked) { setOverlay(false); started = true; audio.start(); }
    else if (started) setOverlay(true, true);
  });
  document.getElementById('overlay').addEventListener('click', () => {
    audio.start();
    const p = canvas.requestPointerLock && canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  });
  G.onKey = (code) => {
    if (code === 'Digit1') selectWeapon(0);
    else if (code === 'Digit2') selectWeapon(1);
    else if (code === 'Digit3') selectWeapon(2);
    else if (code === 'Digit4') selectWeapon(3);
    else if (code === 'Digit5') selectWeapon(4);
    else if (code === 'Digit6') selectWeapon(5);
    else if (code === 'Digit7') selectWeapon(6);
    else if (code === 'Digit8') selectWeapon(7);
    else if (code === 'Digit9') selectWeapon(8);
    else if (code === 'Digit0') selectWeapon(9);
    else if (code === 'KeyQ' || code === 'KeyX') G.tools.key(code);
    else if (code === 'KeyF') { player.fly = !player.fly; if (player.fly) player.pos.y += 2; }
    else if (code === 'KeyH') setPhoto(!photo);
    else if (code === 'KeyR') { teleport(player.spawn[0], 1.5, player.spawn[1]); player.fly = false; }
  };
  G.onWheel = (d) => selectWeapon((((W.next >= 0 ? W.next : W.cur) + d) % WEAPONS.length + WEAPONS.length) % WEAPONS.length);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    resizeVM();
  });

  tick(1 / 60);
  render();
  const refreshMs = TEST ? 16.7 : await measureRefresh();
  running = !TEST;
  if (TEST) setOverlay(false);
  else initScaling(refreshMs);
  requestAnimationFrame(frame);

  // ---- automation / debug hooks (used by the headless verification script) ----
  window.__game = {
    ready: true,
    source: map.source,
    landmarks: city.landmarks,
    props: pinfo,
    info: () => ({ source: map.source, buildings: city.blds.length, structures: buildings.length, vehicles: vehicles.list.length, context: city.contextCount, ties: city.tieCount, glass: G.glass.count, ...counts(), stats: G.stats, perf, draw, spawn: player.spawn }),
    buildings: () => buildings.filter((b) => !b.parent).map((b) => ({ i: b.idx, name: b.name, x: b.cx, z: b.cz, h: b.totalHeight, F: b.F, rad: b.rad, type: b.style.type, lost: b.lost, segs: b.segs.length, collapsing: b.collapsing, ghost: b.ghostAt, box: [Math.min(...b.poly.map((q) => q[0])), Math.max(...b.poly.map((q) => q[0])), Math.min(...b.poly.map((q) => q[1])), Math.max(...b.poly.map((q) => q[1]))] })),
    setView(x, y, z, yaw, pitch) { player.fly = true; teleport(x, y - player.eye, z); player.yaw = yaw; player.pitch = pitch; },
    activate,
    culling(on) { setCulling(on); setVehicleCulling(on); },
    post: () => post,
    rubble: rubbleStats,
    scaling: () => (drs ? { scale: drs.scale, tier: drs.tier, pixelRatio: renderer.getPixelRatio(), shadow: sun.shadow.mapSize.x, gpuTimer: !!gpuTimer, ...drs.stats } : { scale: renderer.getPixelRatio(), pixelRatio: renderer.getPixelRatio(), off: true }),
    lookAt(x, y, z) { const dx = x - player.pos.x, dy = y - (player.pos.y + player.eye), dz = z - player.pos.z; player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2(dy, Math.hypot(dx, dz)); applyCamera(camera, 0); camera.updateMatrixWorld(); },
    walkTo(x, z) { player.fly = false; activate(x, z, 40, true); world.step(); teleport(x, 0.95, z); },
    select(i) { selectWeapon(i); },
    photo(on) { setPhoto(on); },
    fire() { fireOnce(); },
    seg(id) { return id >= 0 && id < CODE_VEH ? { glass: segGlass(id), type: sType[id], state: sState[id], pos: [sPos[id * 3], sPos[id * 3 + 1], sPos[id * 3 + 2]], size: [sSize[id * 3], sSize[id * 3 + 1], sSize[id * 3 + 2]] } : { code: id }; },
    GRP_RAY,
    alt() { altOnce(); },
    explode(x, y, z, R, P, B) { G.explode(x, y, z, R || 10, P || 260, { B }); },
    demolish,
    struct(i) { const b = buildings[i]; return b ? { cap: Array.from(b.capNow || []).map((v, f) => +(v / b.origCap[f]).toFixed(2)), slots: b.ringW.length, cols: (b.icol[0] ? Array.from(b.icol[0]) : []).filter((id) => sState[id] === ST.STATIC).map((id) => [sPos[id * 3], sPos[id * 3 + 1], sPos[id * 3 + 2]]), piers: Array.from(b.ring[0]).filter((id, j) => b.ringW[j] > 1 && sState[id] === ST.STATIC).map((id) => [sPos[id * 3], sPos[id * 3 + 1], sPos[id * 3 + 2]]) } : null; },
    step(n, dt) { for (let i = 0; i < (n || 1); i++) tick(dt || 1 / 60); },
    render() { updateHUD(0.25, 1 / 60); render(); },
    simMs(n) { const t0 = performance.now(); for (let i = 0; i < n; i++) tick(1 / 60); return (performance.now() - t0) / n; },
    resume() { started = true; setOverlay(false); },
    player, input, W, G, tools: TOOL, segx: { cutKind, severed: segSevered, kind: segKind },
    slow(on) { G.tools.setSlow(on); }, timeScale,
  };
}

boot().catch(showError);
addEventListener('error', (e) => showError(e.error || e.message));
addEventListener('unhandledrejection', (e) => showError(e.reason));
