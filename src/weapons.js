// Weapons: rocket launcher, automatic grenade launcher, remote satchel charges; procedural viewmodels.
import * as THREE from 'three';
import { G, GRP_RAY, GRP_GREN, CODE_VEH, CODE_PROP } from './ctx.js';
import { qRot, clamp } from './util.js';
import { player, input } from './player.js';
import { segPose } from './segs.js';
import { SUN_DIR } from './materials.js';

export const WEAPONS = [
  { name: 'HEAVY ROCKET LAUNCHER', short: 'RPG', cd: 0.85, R: 10.5, P: 265 },
  { name: 'AUTO GRENADE LAUNCHER', short: 'MGL', cd: 0.2, R: 6.5, P: 170 },
  { name: 'REMOTE SATCHEL CHARGE', short: 'C4', cd: 0.42, R: 7.5, P: 430 },
];
export const W = { cur: 0, next: -1, sw: 0, cd: 0, recoil: 0, charges: [], rockets: [], grenades: [], shots: 0, swayX: 0, swayY: 0, flash: 0, drum: 0, press: 0 };

let vmScene, vmCam, vmGroups = [], vmLight, flashMesh, ledMat;
const mats = {};
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), muz = new THREE.Vector3(), dir = new THREE.Vector3(), tmp = new THREE.Vector3();
const rnd = Math.random;

function M(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}
const cyl = (r1, r2, h, n = 18) => new THREE.CylinderGeometry(r1, r2, h, n);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const H = Math.PI / 2;

function buildViewmodels() {
  vmScene = new THREE.Scene();
  vmCam = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.02, 10);
  vmScene.add(new THREE.HemisphereLight(0xbfd4ff, 0x8a6a48, 1.5));
  vmLight = new THREE.DirectionalLight(0xffd3a0, 3.6);
  vmScene.add(vmLight);
  mats.olive = new THREE.MeshStandardMaterial({ color: 0x4d5433, roughness: 0.68, metalness: 0.15 });
  mats.oliveD = new THREE.MeshStandardMaterial({ color: 0x343a25, roughness: 0.75, metalness: 0.1 });
  mats.black = new THREE.MeshStandardMaterial({ color: 0x17171a, roughness: 0.6, metalness: 0.3 });
  mats.steel = new THREE.MeshStandardMaterial({ color: 0x7c8086, roughness: 0.32, metalness: 0.85 });
  mats.wood = new THREE.MeshStandardMaterial({ color: 0x6b4426, roughness: 0.7 });
  mats.tan = new THREE.MeshStandardMaterial({ color: 0xa08a5e, roughness: 0.85 });
  mats.red = new THREE.MeshStandardMaterial({ color: 0x9b1c14, roughness: 0.5 });
  mats.glove = new THREE.MeshStandardMaterial({ color: 0x2a2722, roughness: 0.9 });
  mats.sleeve = new THREE.MeshStandardMaterial({ color: 0x5b5136, roughness: 0.95 });
  mats.brass = new THREE.MeshStandardMaterial({ color: 0xb08d3c, roughness: 0.35, metalness: 0.9 });
  ledMat = new THREE.MeshBasicMaterial({ color: 0xff2010 });

  // ---- 1: heavy rocket launcher (shoulder tube) ----
  const rl = new THREE.Group();
  M(rl, cyl(0.058, 0.058, 1.05, 22), mats.olive, 0, 0, 0, H);
  M(rl, cyl(0.078, 0.060, 0.09, 22), mats.oliveD, 0, 0, -0.55, H);
  M(rl, cyl(0.062, 0.062, 0.05, 22), mats.black, 0, 0, -0.33, H);
  M(rl, cyl(0.062, 0.062, 0.05, 22), mats.black, 0, 0, 0.12, H);
  M(rl, cyl(0.060, 0.098, 0.16, 22), mats.oliveD, 0, 0, 0.58, H);
  M(rl, cyl(0.066, 0.066, 0.26, 22), mats.wood, 0, 0, -0.1, H);
  const head = new THREE.Group(); rl.add(head); head.position.set(0, 0, -0.6);
  M(head, cyl(0.046, 0.046, 0.1, 16), mats.oliveD, 0, 0, 0.02, H);
  M(head, new THREE.ConeGeometry(0.046, 0.17, 16), mats.olive, 0, 0, -0.115, -H);
  M(head, cyl(0.047, 0.047, 0.018, 16), mats.red, 0, 0, -0.03, H);
  rl.userData.head = head;
  M(rl, box(0.034, 0.13, 0.05), mats.black, 0, -0.115, -0.02, 0.25);
  M(rl, box(0.03, 0.11, 0.045), mats.wood, 0, -0.105, -0.27, -0.1);
  M(rl, box(0.012, 0.03, 0.13), mats.steel, 0, -0.068, -0.1);
  M(rl, box(0.03, 0.05, 0.1), mats.black, -0.062, 0.062, -0.12);
  M(rl, cyl(0.02, 0.02, 0.14, 12), mats.black, -0.062, 0.1, -0.12, H);
  M(rl, cyl(0.022, 0.022, 0.006, 12), mats.steel, -0.062, 0.1, -0.192, H);
  M(rl, box(0.008, 0.05, 0.012), mats.steel, 0, 0.082, -0.5);
  M(rl, box(0.07, 0.07, 0.3), mats.sleeve, 0.01, -0.2, 0.16, -0.5);
  M(rl, box(0.075, 0.085, 0.09), mats.glove, 0, -0.13, 0.0, 0.2);
  rl.userData.base = new THREE.Vector3(0.29, -0.235, -0.66);
  rl.userData.muzzle = new THREE.Vector3(0, 0, -0.7);

  // ---- 2: six-shot revolving grenade launcher ----
  const gl = new THREE.Group();
  M(gl, cyl(0.045, 0.045, 0.34, 18), mats.black, 0, 0.02, -0.34, H);
  M(gl, cyl(0.052, 0.052, 0.03, 18), mats.steel, 0, 0.02, -0.5, H);
  const drum = new THREE.Group(); gl.add(drum); drum.position.set(0, -0.012, -0.08);
  M(drum, cyl(0.092, 0.092, 0.17, 24), mats.steel, 0, 0, 0, H);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    M(drum, cyl(0.026, 0.026, 0.175, 12), mats.black, Math.cos(a) * 0.056, Math.sin(a) * 0.056, 0, H);
    M(drum, cyl(0.022, 0.022, 0.012, 12), mats.brass, Math.cos(a) * 0.056, Math.sin(a) * 0.056, 0.086, H);
    M(drum, box(0.012, 0.03, 0.15), mats.black, Math.cos(a + 0.52) * 0.09, Math.sin(a + 0.52) * 0.09, 0, 0, 0, a + 0.52 + H);
  }
  gl.userData.drum = drum;
  M(gl, box(0.05, 0.1, 0.24), mats.black, 0, -0.01, 0.12);
  M(gl, box(0.04, 0.035, 0.5), mats.black, 0, 0.085, -0.05);
  M(gl, box(0.03, 0.04, 0.06), mats.steel, 0, 0.12, 0.02);
  M(gl, cyl(0.02, 0.02, 0.05, 12), mats.black, 0, 0.12, -0.2, H);
  M(gl, cyl(0.018, 0.018, 0.34, 12), mats.black, 0, 0.0, 0.38, H);
  M(gl, box(0.04, 0.1, 0.03), mats.black, 0, -0.02, 0.55);
  M(gl, box(0.036, 0.12, 0.05), mats.black, 0, -0.11, 0.14, 0.3);
  M(gl, box(0.034, 0.11, 0.045), mats.black, 0, -0.07, -0.28, -0.15);
  M(gl, box(0.07, 0.07, 0.3), mats.sleeve, 0.01, -0.2, 0.3, -0.5);
  M(gl, box(0.075, 0.085, 0.09), mats.glove, 0, -0.13, 0.15, 0.25);
  gl.userData.base = new THREE.Vector3(0.24, -0.2, -0.46);
  gl.userData.muzzle = new THREE.Vector3(0, 0.02, -0.55);

  // ---- 3: satchel charge + detonator ----
  const c4 = new THREE.Group();
  const sat = new THREE.Group(); c4.add(sat); sat.rotation.set(-0.5, 0.35, 0.1);
  M(sat, box(0.2, 0.13, 0.07), mats.tan, 0, 0, 0);
  M(sat, box(0.205, 0.02, 0.075), mats.oliveD, 0, 0.035, 0);
  M(sat, box(0.205, 0.02, 0.075), mats.oliveD, 0, -0.035, 0);
  M(sat, box(0.02, 0.135, 0.075), mats.oliveD, -0.06, 0, 0);
  M(sat, box(0.07, 0.045, 0.03), mats.black, 0.04, 0.0, 0.045);
  M(sat, cyl(0.004, 0.004, 0.12, 6), mats.steel, 0.07, 0.07, 0.045);
  M(sat, new THREE.SphereGeometry(0.011, 10, 8), ledMat, 0.022, 0.006, 0.062);
  M(sat, cyl(0.003, 0.003, 0.09, 6), mats.red, 0.0, -0.01, 0.04, 0, 0, 1.1);
  M(sat, box(0.075, 0.09, 0.09), mats.glove, 0.02, -0.1, -0.02);
  M(sat, box(0.07, 0.07, 0.3), mats.sleeve, 0.03, -0.22, 0.1, -0.9);
  const det = new THREE.Group(); c4.add(det); det.position.set(-0.36, -0.03, 0.02); det.rotation.set(-0.3, -0.3, 0.15);
  M(det, box(0.05, 0.12, 0.035), mats.oliveD, 0, 0, 0);
  M(det, box(0.03, 0.05, 0.012), mats.red, 0, 0.03, 0.022);
  M(det, cyl(0.003, 0.003, 0.14, 6), mats.steel, 0.018, 0.13, 0);
  M(det, box(0.07, 0.09, 0.08), mats.glove, 0, -0.07, 0);
  M(det, box(0.07, 0.07, 0.3), mats.sleeve, -0.01, -0.2, 0.1, -0.9);
  c4.userData.det = det; c4.userData.sat = sat;
  c4.userData.base = new THREE.Vector3(0.23, -0.2, -0.42);
  c4.userData.muzzle = new THREE.Vector3(0, 0, -0.1);

  vmGroups = [rl, gl, c4];
  for (const g of vmGroups) { g.visible = false; vmScene.add(g); }
  // muzzle flash sprite
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(64, 64, 2, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(0.25, 'rgba(255,190,80,0.85)'); gr.addColorStop(1, 'rgba(255,90,10,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) { c.save(); c.translate(64, 64); c.rotate((i / 9) * 6.283 + 0.2); c.fillStyle = 'rgba(255,200,120,0.5)'; c.beginPath(); c.moveTo(0, -5); c.lineTo(62, 0); c.lineTo(0, 5); c.fill(); c.restore(); }
  flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, color: new THREE.Color(3, 2.4, 1.6) }));
  flashMesh.visible = false;
  vmScene.add(flashMesh);
}

// ---- world-space projectile meshes -------------------------------------------------------------
let rocketPool = [], grenPool = [], chargePool = [];
function buildProjectiles(scene) {
  const rm = new THREE.MeshStandardMaterial({ color: 0x4d5433, roughness: 0.6 });
  const rk = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5, metalness: 0.4 });
  const gm = new THREE.MeshStandardMaterial({ color: 0xb08d3c, roughness: 0.35, metalness: 0.8 });
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    M(g, cyl(0.045, 0.045, 0.5, 10), rk, 0, 0, 0.1, H);
    M(g, new THREE.ConeGeometry(0.06, 0.26, 10), rm, 0, 0, -0.27, -H);
    for (let k = 0; k < 4; k++) M(g, box(0.004, 0.12, 0.12), rk, 0, 0, 0.32, 0, 0, (k / 4) * Math.PI);
    M(g, new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.5, 1.2) }), 0, 0, 0.42);
    g.visible = false; scene.add(g); rocketPool.push(g);
  }
  const gg = new THREE.CapsuleGeometry(0.05, 0.08, 4, 8);
  for (let i = 0; i < 28; i++) { const m = new THREE.Mesh(gg, gm); m.visible = false; m.castShadow = true; scene.add(m); grenPool.push(m); }
  const cm = new THREE.MeshStandardMaterial({ color: 0xa08a5e, roughness: 0.85 }), cs = new THREE.MeshStandardMaterial({ color: 0x343a25, roughness: 0.8 });
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    M(g, box(0.36, 0.24, 0.12), cm); M(g, box(0.37, 0.04, 0.13), cs, 0, 0.06, 0); M(g, box(0.37, 0.04, 0.13), cs, 0, -0.06, 0);
    M(g, box(0.12, 0.08, 0.05), rk, 0.07, 0, 0.08);
    const led = M(g, new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.3, 0.2) }), 0.03, 0.01, 0.12);
    g.userData.led = led;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    g.visible = false; scene.add(g); chargePool.push(g);
  }
}

export function initWeapons(scene) {
  buildViewmodels();
  buildProjectiles(scene);
  vmGroups[0].visible = true;
  G.vm = { scene: vmScene, camera: vmCam };
  G.weapons = W;
}

// camera basis + muzzle position in world space
function aim(spread) {
  const cam = G.camera;
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  right.set(e[0], e[1], e[2]); up.set(e[4], e[5], e[6]); fwd.set(-e[8], -e[9], -e[10]);
  muz.copy(cam.position).addScaledVector(right, 0.24).addScaledVector(up, -0.16).addScaledVector(fwd, 0.75);
  const R = G.RAPIER;
  const hit = G.world.castRay(new R.Ray(cam.position, fwd), 600, true, undefined, GRP_RAY);
  const dist = hit ? hit.timeOfImpact : 600;
  if (dist > 4) dir.copy(cam.position).addScaledVector(fwd, dist).sub(muz).normalize();
  else { dir.copy(fwd); muz.copy(cam.position).addScaledVector(fwd, 0.3); }
  if (spread) { dir.x += (rnd() - 0.5) * spread; dir.y += (rnd() - 0.5) * spread; dir.z += (rnd() - 0.5) * spread; dir.normalize(); }
}

function fireRocket() {
  aim(0);
  const mesh = rocketPool.find((m) => !m.visible);
  if (!mesh) return;
  mesh.visible = true;
  W.rockets.push({ p: muz.clone(), d: dir.clone(), life: 6, mesh, acc: 0 });
  mesh.position.copy(muz); mesh.lookAt(tmp.copy(muz).add(dir)); mesh.rotateY(Math.PI);
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, true);
  G.audio.rocket();
  W.recoil = 1; W.flash = 0.07; G.shake += 0.35;
}
function fireGrenade() {
  aim(0.018);
  if (W.grenades.length >= 26) return;
  const mesh = grenPool.find((m) => !m.visible);
  if (!mesh) return;
  const R = G.RAPIER, sp = 36;
  dir.y += 0.07; dir.normalize();
  const body = G.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(muz.x, muz.y, muz.z).setLinvel(dir.x * sp + player.vel.x * 0.5, dir.y * sp, dir.z * sp + player.vel.z * 0.5).setAngvel({ x: rnd() * 20, y: rnd() * 20, z: rnd() * 20 }).setCcdEnabled(true).setLinearDamping(0.02));
  G.world.createCollider(R.ColliderDesc.ball(0.07).setDensity(2).setRestitution(0.42).setFriction(0.7).setCollisionGroups(GRP_GREN), body);
  mesh.visible = true;
  W.grenades.push({ body, mesh, fuse: 1.25, acc: 0 });
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, false);
  G.audio.grenade();
  W.recoil = 0.55; W.flash = 0.045; W.drum += Math.PI / 3; G.shake += 0.12;
}
function throwCharge() {
  if (W.charges.length >= 12) { G.audio.beep(300, 0.12, 0.06); return; }
  aim(0);
  const mesh = chargePool.find((m) => !m.visible);
  if (!mesh) return;
  mesh.visible = true;
  dir.y += 0.12; dir.normalize();
  W.charges.push({ mesh, stuck: false, p: muz.clone(), v: dir.clone().multiplyScalar(17).add(tmp.set(player.vel.x * 0.5, 0, player.vel.z * 0.5)), host: null, lp: [0, 0, 0], ln: [0, 0, 1], spin: rnd() * 6 });
  G.audio.toss();
  W.recoil = 0.5;
}
function detonate() {
  W.press = 1;
  if (!W.charges.length) { G.audio.beep(420, 0.05, 0.05); return; }
  G.audio.beep(2400, 0.05, 0.1);
  const cs = W.charges.splice(0);
  const wp = WEAPONS[2];
  // all placed charges go in the same frame
  for (const c of cs) { c.mesh.visible = false; G.explode(c.p.x, c.p.y, c.p.z, wp.R, wp.P, { c4: true }); }
}

export function selectWeapon(i) {
  if (i < 0 || i > 2 || i === (W.next >= 0 ? W.next : W.cur)) return;
  if (i === W.cur) { W.next = -1; W.sw = 2 - W.sw; } // changed their mind mid-swap: raise the current weapon again
  else { W.next = i; W.sw = W.sw >= 1 ? 2 - W.sw : Math.max(W.sw, 0.0001); }
  G.audio.click();
}
export function fireOnce() {
  if (W.cur === 0) fireRocket(); else if (W.cur === 1) fireGrenade(); else throwCharge();
  W.shots++;
}
export function altOnce() { if (W.cur === 2) detonate(); }

const cp = [0, 0, 0], cq = [0, 0, 0, 1], cv3 = [0, 0, 0];
export function updateWeapons(dt) {
  const R = G.RAPIER, world = G.world;
  W.cd -= dt;
  if (W.sw > 0) {
    W.sw += dt / 0.17;
    if (W.sw >= 1 && W.next >= 0) { vmGroups[W.cur].visible = false; W.cur = W.next; W.next = -1; vmGroups[W.cur].visible = true; }
    if (W.sw >= 2) W.sw = 0;
  } else if (input.locked || G.testFire) {
    const w = WEAPONS[W.cur];
    if (W.cur === 2) {
      if (input.firePressed && W.cd <= 0) { fireOnce(); W.cd = w.cd; }
      if (input.altPressed) detonate();
    } else if (input.fire && W.cd <= 0) { fireOnce(); W.cd = w.cd; }
  }
  input.firePressed = input.altPressed = false;

  // rockets: swept ray per frame
  for (let i = W.rockets.length - 1; i >= 0; i--) {
    const r = W.rockets[i];
    const sp = 88, step = sp * dt;
    G.activate(r.p.x + r.d.x * 10, r.p.z + r.d.z * 10, 14, true); // wake colliders ahead of the rocket
    const hit = world.castRay(new R.Ray(r.p, r.d), step, true, undefined, GRP_RAY);
    r.life -= dt;
    if (hit || r.life <= 0 || r.p.y < 0.05) {
      const t = hit ? Math.max(hit.timeOfImpact - 0.2, 0) : 0;
      r.p.addScaledVector(r.d, t);
      r.mesh.visible = false; W.rockets.splice(i, 1);
      G.explode(r.p.x, Math.max(r.p.y, 0.3), r.p.z, WEAPONS[0].R, WEAPONS[0].P, {});
      continue;
    }
    r.acc += step;
    while (r.acc > 0.7) { r.acc -= 0.7; G.fx.trail(r.p.x - r.d.x * r.acc, r.p.y - r.d.y * r.acc, r.p.z - r.d.z * r.acc); }
    r.p.addScaledVector(r.d, step);
    r.mesh.position.copy(r.p);
  }
  // grenades: rigid bodies on a short fuse
  for (let i = W.grenades.length - 1; i >= 0; i--) {
    const g = W.grenades[i];
    const t = g.body.translation(), q = g.body.rotation();
    g.mesh.position.set(t.x, t.y, t.z); g.mesh.quaternion.set(q.x, q.y, q.z, q.w);
    g.fuse -= dt; g.acc += dt;
    G.activate(t.x, t.z, 10, true);
    if (g.acc > 0.035) { g.acc = 0; G.fx.dust(t.x, t.y, t.z, 0.22, 0.5); }
    if (g.fuse <= 0 || t.y < -5) {
      world.removeRigidBody(g.body);
      g.mesh.visible = false; W.grenades.splice(i, 1);
      G.explode(t.x, Math.max(t.y, 0.25), t.z, WEAPONS[1].R, WEAPONS[1].P, {});
    }
  }
  // satchel charges: fly, stick, follow their host
  const blink = Math.sin(G.time * 9) > 0.2;
  for (const c of W.charges) {
    if (!c.stuck) {
      G.activate(c.p.x, c.p.z, 8, true);
      c.v.y -= 13 * dt;
      const sp = c.v.length(), step = sp * dt;
      tmp.copy(c.v).multiplyScalar(1 / (sp || 1));
      const hit = sp > 0.01 ? world.castRayAndGetNormal(new R.Ray(c.p, tmp), step + 0.08, true, undefined, GRP_RAY) : null;
      if (hit) {
        c.p.addScaledVector(tmp, Math.max(hit.timeOfImpact - 0.07, 0));
        c.stuck = true;
        const n = hit.normal;
        c.mesh.position.copy(c.p);
        c.mesh.lookAt(c.p.x + n.x, c.p.y + n.y, c.p.z + n.z);
        const code = G.collMap.get(hit.collider.handle);
        c.host = null;
        let ok = false;
        if (code !== undefined && code >= 0 && code < CODE_VEH) { ok = segPose(code, cp, cq); if (ok) c.host = { seg: code }; }
        else if (code >= CODE_VEH && code < CODE_PROP) { ok = G.vehicles.pose(code - CODE_VEH, cp, cq); if (ok) c.host = { veh: code - CODE_VEH }; }
        if (ok) {
          cq[0] = -cq[0]; cq[1] = -cq[1]; cq[2] = -cq[2];
          qRot(cq, c.p.x - cp[0], c.p.y - cp[1], c.p.z - cp[2], c.lp);
          const mq = c.mesh.quaternion;
          // local orientation = conj(hostQ) * meshQ
          const ax = cq[0], ay = cq[1], az = cq[2], aw = cq[3];
          c.lq = [aw * mq.x + ax * mq.w + ay * mq.z - az * mq.y, aw * mq.y - ax * mq.z + ay * mq.w + az * mq.x, aw * mq.z + ax * mq.y - ay * mq.x + az * mq.w, aw * mq.w - ax * mq.x - ay * mq.y - az * mq.z];
        }
        G.audio.beep(1700, 0.04, 0.05);
      } else {
        c.p.addScaledVector(c.v, dt);
        c.spin += dt * 9;
        c.mesh.position.copy(c.p); c.mesh.rotation.set(c.spin, c.spin * 0.7, 0);
        if (c.p.y < -10) c.p.y = 0.2;
      }
    } else if (c.host) {
      const ok = c.host.seg !== undefined ? segPose(c.host.seg, cp, cq) : G.vehicles.pose(c.host.veh, cp, cq);
      if (!ok) { c.stuck = false; c.host = null; c.v.set(0, 0, 0); }
      else {
        qRot(cq, c.lp[0], c.lp[1], c.lp[2], cv3);
        c.p.set(cp[0] + cv3[0], cp[1] + cv3[1], cp[2] + cv3[2]);
        c.mesh.position.copy(c.p);
        const l = c.lq, ax = cq[0], ay = cq[1], az = cq[2], aw = cq[3];
        c.mesh.quaternion.set(aw * l[0] + ax * l[3] + ay * l[2] - az * l[1], aw * l[1] - ax * l[2] + ay * l[3] + az * l[0], aw * l[2] + ax * l[1] - ay * l[0] + az * l[3], aw * l[3] - ax * l[0] - ay * l[1] - az * l[2]);
      }
    }
    c.mesh.userData.led.visible = blink;
  }

  // ---- viewmodel animation ----
  W.recoil = Math.max(0, W.recoil - dt * 4.5);
  W.press = Math.max(0, W.press - dt * 5);
  W.flash -= dt;
  const g = vmGroups[W.cur], b = g.userData.base;
  const sw = W.sw > 0 ? (W.sw < 1 ? W.sw : 2 - W.sw) : 0;
  const tx = clamp(-(player.yawRate || 0) * 0.02, -0.05, 0.05), ty = clamp((player.pitchRate || 0) * 0.02, -0.05, 0.05);
  W.swayX += (tx - W.swayX) * Math.min(dt * 9, 1); W.swayY += (ty - W.swayY) * Math.min(dt * 9, 1);
  const bob = player.bobAmp, ph = player.bob;
  const rc = W.recoil * W.recoil;
  g.position.set(b.x + W.swayX + Math.cos(ph) * 0.008 * bob, b.y + W.swayY - sw * 0.42 + Math.sin(ph * 2) * 0.007 * bob - rc * 0.015, b.z + rc * 0.13);
  g.rotation.set(rc * 0.16 - sw * 0.7 + W.swayY * 0.8, 0.045 + W.swayX * 1.2, sw * 0.25 - W.swayX * 0.6);
  if (W.cur === 0) g.userData.head.visible = W.cd < 0.3;
  if (W.cur === 1) { const d = g.userData.drum; d.rotation.z += (W.drum - d.rotation.z) * Math.min(dt * 18, 1); }
  if (W.cur === 2) { g.userData.det.position.y = -0.03 - W.press * 0.02; g.userData.det.rotation.x = -0.3 + W.press * 0.25; ledMat.color.setRGB(blink || W.press > 0 ? 4 : 0.25, 0.1, 0.06); }
  if (W.flash > 0 && W.cur < 2) {
    flashMesh.visible = true;
    tmp.copy(g.userData.muzzle).applyEuler(g.rotation).add(g.position);
    flashMesh.position.copy(tmp);
    flashMesh.rotation.z = rnd() * 6.283;
    flashMesh.scale.setScalar(W.cur === 0 ? 1.5 : 0.8);
  } else flashMesh.visible = false;
  // light the viewmodel with the world sun, expressed in camera space
  tmp.copy(SUN_DIR).applyQuaternion(G.camera.quaternion.clone().invert());
  vmLight.position.copy(tmp);
}
export function resizeVM() { if (vmCam) { vmCam.aspect = innerWidth / innerHeight; vmCam.updateProjectionMatrix(); } }
