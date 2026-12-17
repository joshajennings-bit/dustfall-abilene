// DUSTFALL — Downtown Abilene demolition sandbox. Entry point.
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { G } from './ctx.js';
import { clamp } from './util.js';
import { loadMap } from './map.js';
import { buildCity, city, makeSignTexture } from './city.js';
import { finalize, blast, update as segUpdate, counts, buildings, sState, ST, demolish, activate } from './segs.js';
import { makeSegMaterial, makeSky, shared, SUN_DIR, HAZE, FOG_DENSITY } from './materials.js';
import { buildVehicles, buildProps, vehicles, propsApi } from './things.js';
import { initFX, fx } from './fx.js';
import { audio } from './audio.js';
import { player, input, initPlayer, updatePlayer, applyCamera, bindInput, knock, teleport } from './player.js';
import { initWeapons, updateWeapons, selectWeapon, fireOnce, altOnce, W, WEAPONS, resizeVM } from './weapons.js';
import { initHUD, setStatus, showReady, setOverlay, updateHUD, hudFlash, hudFps } from './hud.js';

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
function doExplode(x, y, z, R, P, opts) {
  fx.explosion(x, y, z, R);
  audio.explosion(x, y, z, clamp(R / 9, 0.5, 1.4));
  blast(x, y, z, R, P);
  vehicles.blast(x, y, z, R, P);
  propsApi.blast(x, y, z, R, P);
  // sympathetic detonation of nearby satchel charges
  for (let i = W.charges.length - 1; i >= 0; i--) {
    const c = W.charges[i];
    if (Math.hypot(c.p.x - x, c.p.y - y, c.p.z - z) < R * 0.45) {
      c.mesh.visible = false; W.charges.splice(i, 1);
      pending.push([c.p.x, c.p.y, c.p.z, WEAPONS[2].R, WEAPONS[2].P, {}]);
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

function tick(dt) {
  G.time += dt;
  shared.uTime.value = G.time;
  const py = player.yaw, pp = player.pitch;
  updatePlayer(dt);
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
  propsApi.update();
  G.glass.flush();
  fx.update(dt);
  G.shake = Math.max(0, G.shake - dt * 2.4);
  const th = city.landmarks.theater;
  if (th) th.light.intensity = sState[th.marqueeSeg] === ST.STATIC ? 260 + Math.sin(G.time * 7) * 25 : 0;
  updateSun();
}
function render() {
  renderer.render(scene, camera);
  if (photo) return;
  renderer.autoClear = false;
  renderer.clearDepth();
  renderer.render(G.vm.scene, G.vm.camera);
  renderer.autoClear = true;
}

let last = 0, slow = 0, quality = 2;
function frame(t) {
  requestAnimationFrame(frame);
  const raw = Math.min((t - last) / 1000, 0.25);
  last = t;
  if (!running) return;
  // below 30 FPS take up to three sub-steps so the game keeps real-time speed instead of going slow-motion
  const n = Math.min(3, Math.max(1, Math.ceil(raw * 30 - 0.01)));
  const dt = clamp(Math.min(raw, 0.1) / n, 1 / 240, 1 / 30);
  const t0 = performance.now();
  for (let i = 0; i < n; i++) tick(dt);
  const t1 = performance.now();
  render();
  const t2 = performance.now();
  perf.sim += (t1 - t0 - perf.sim) * 0.05; perf.render += (t2 - t1 - perf.render) * 0.05;
  updateHUD(dt, raw);
  // adaptive quality: shed pixel ratio, then shadow resolution, if the frame rate sags
  if (G.time > 4 && started) {
    slow = hudFps() < 48 ? slow + dt : Math.max(0, slow - dt * 0.5);
    if (slow > 3 && quality > 0) {
      quality--; slow = 0;
      if (quality === 1) renderer.setPixelRatio(1);
      else { sun.shadow.mapSize.set(2048, 2048); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; } }
    }
  }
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
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, parseFloat(params.get('dpr')) || 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(HAZE, FOG_DENSITY);
  camera = new THREE.PerspectiveCamera(74, innerWidth / innerHeight, 0.12, 5000);
  G.camera = camera; G.scene = scene; G.renderer = renderer;
  scene.add(makeSky());
  // golden-hour key light + sky/ground bounce
  sun = new THREE.DirectionalLight(new THREE.Color().setRGB(1.0, 0.80, 0.58, THREE.SRGBColorSpace), 5.2);
  sun.castShadow = true;
  const sm = parseInt(params.get('shadow')) || 4096;
  sun.shadow.mapSize.set(sm, sm);
  sun.shadow.camera.near = 50; sun.shadow.camera.far = 2200;
  sunTarget = new THREE.Object3D();
  scene.add(sunTarget); sun.target = sunTarget; scene.add(sun);
  scene.add(new THREE.HemisphereLight(new THREE.Color().setRGB(0.74, 0.82, 0.98, THREE.SRGBColorSpace), new THREE.Color().setRGB(0.86, 0.66, 0.46, THREE.SRGBColorSpace), 2.3));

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
  finalize(scene, makeSegMaterial(makeSignTexture()));
  buildVehicles(scene);
  const pinfo = buildProps(scene);
  initFX(scene);
  initWeapons(scene);
  const sp = findSpawn();
  initPlayer(sp.x, sp.z, sp.yaw);
  activate(sp.x, sp.z, 40, true);
  world.step();

  document.getElementById('source').textContent = map.source === 'osm' ? 'LIVE OPENSTREETMAP' : 'FALLBACK STREET GRID';
  const c = counts();
  const info = `${map.source === 'osm' ? 'OpenStreetMap live data' : 'Embedded fallback grid'} · ${city.blds.length} buildings · ${c.segs.toLocaleString('en-US')} structural segments · ${vehicles.list.length} vehicles`;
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
    else if (code === 'KeyF') { player.fly = !player.fly; if (player.fly) player.pos.y += 2; }
    else if (code === 'KeyH') setPhoto(!photo);
    else if (code === 'KeyR') { teleport(player.spawn[0], 1.5, player.spawn[1]); player.fly = false; }
  };
  G.onWheel = (d) => selectWeapon((((W.next >= 0 ? W.next : W.cur) + d) % 3 + 3) % 3);
  addEventListener('resize', () => {
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    resizeVM();
  });

  tick(1 / 60);
  render();
  running = !TEST;
  if (TEST) setOverlay(false);
  requestAnimationFrame(frame);

  // ---- automation / debug hooks (used by the headless verification script) ----
  window.__game = {
    ready: true,
    source: map.source,
    landmarks: city.landmarks,
    props: pinfo,
    info: () => ({ source: map.source, buildings: city.blds.length, structures: buildings.length, vehicles: vehicles.list.length, context: city.contextCount, ties: city.tieCount, glass: G.glass.count, ...counts(), stats: G.stats, perf, spawn: player.spawn }),
    buildings: () => buildings.filter((b) => !b.parent).map((b) => ({ i: b.idx, name: b.name, x: b.cx, z: b.cz, h: b.totalHeight, F: b.F, rad: b.rad, type: b.style.type, lost: b.lost, segs: b.segs.length, collapsing: b.collapsing })),
    setView(x, y, z, yaw, pitch) { player.fly = true; teleport(x, y - player.eye, z); player.yaw = yaw; player.pitch = pitch; },
    activate,
    lookAt(x, y, z) { const dx = x - player.pos.x, dy = y - (player.pos.y + player.eye), dz = z - player.pos.z; player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2(dy, Math.hypot(dx, dz)); applyCamera(camera, 0); camera.updateMatrixWorld(); },
    walkTo(x, z) { player.fly = false; activate(x, z, 40, true); world.step(); teleport(x, 0.95, z); },
    select(i) { selectWeapon(i); },
    photo(on) { setPhoto(on); },
    fire() { fireOnce(); },
    alt() { altOnce(); },
    explode(x, y, z, R, P) { G.explode(x, y, z, R || 10, P || 260, {}); },
    demolish,
    step(n, dt) { for (let i = 0; i < (n || 1); i++) tick(dt || 1 / 60); },
    render() { updateHUD(0.25, 1 / 60); render(); },
    simMs(n) { const t0 = performance.now(); for (let i = 0; i < n; i++) tick(1 / 60); return (performance.now() - t0) / n; },
    resume() { started = true; setOverlay(false); },
    player, input, W, G,
  };
}

boot().catch(showError);
addEventListener('error', (e) => showError(e.error || e.message));
addEventListener('unhandledrejection', (e) => showError(e.reason));
