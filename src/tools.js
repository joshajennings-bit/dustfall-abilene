// Tools: structural cutter, breaching torch, gravity gun, portal gun (slots 7-0), a grapple hook (E) and
// slow motion (Q). None of them is a blast: they cut, carry, link and move.
import * as THREE from 'three';
import { G, GRP_RAY, CODE_VEH, CODE_PROP } from './ctx.js';
import { clamp } from './util.js';
import { player, input, teleport } from './player.js';
import { W, vmKit, addVM } from './weapons.js';
import { pierce, cutLoose, grabSeg, setHeld, segBody, segKind, segRoot, nearestLoose, throughGates, sState, sPos, sSize, ST, T } from './segs.js';
import { vehicles, propsApi } from './things.js';

const rnd = Math.random;
export const CUT = 6, TORCH = 7, GRAV = 8, GATE = 9;
export const TOOL = {
  beam: 0,            // cutter beam on (0..1, fades)
  flame: 0,           // torch lit
  held: null,         // { kind: 'seg' | 'veh', id, body, size }
  thrown: [],
  gates: [null, null],
  hook: null,         // { a: Vector3, L, t, fly, host, on }
  slow: false, energy: 1, ts: 1,
  stats: { cuts: 0, dropped: 0, melts: 0, grabs: 0, throws: 0, hits: 0, jumps: 0, debris: 0, hooks: 0 },
};

const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), muz = new THREE.Vector3(), end = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let scene, beamMesh, beamCore, tetherMesh, ropeMesh, hookMesh, flameVM, gateMeshes = [], gateMat = [], cutGlow, lensMat, coilMat, gLed = [];
let rayObj = null;

function basis() {
  const cam = G.camera; cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  right.set(e[0], e[1], e[2]); up.set(e[4], e[5], e[6]); fwd.set(-e[8], -e[9], -e[10]);
  muz.copy(cam.position).addScaledVector(right, 0.22).addScaledVector(up, -0.17).addScaledVector(fwd, 0.7);
}
// what the crosshair is on: { t, x, y, z, n, code } or null
function look(max) {
  basis();
  const R = G.RAPIER, cam = G.camera;
  if (!rayObj) rayObj = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  rayObj.origin.x = cam.position.x; rayObj.origin.y = cam.position.y; rayObj.origin.z = cam.position.z;
  rayObj.dir.x = fwd.x; rayObj.dir.y = fwd.y; rayObj.dir.z = fwd.z;
  G.activate(cam.position.x + fwd.x * Math.min(max, 30), cam.position.z + fwd.z * Math.min(max, 30), 14, true);
  const h = G.world.castRayAndGetNormal(rayObj, max, true, undefined, GRP_RAY);
  if (!h) return null;
  const t = h.timeOfImpact;
  return { t, x: cam.position.x + fwd.x * t, y: cam.position.y + fwd.y * t, z: cam.position.z + fwd.z * t, n: h.normal, code: G.collMap.get(h.collider.handle) };
}
const isSeg = (c) => c !== undefined && c >= 0 && c < CODE_VEH;
// a thin bar from a to b
function stretch(m, a, b, r) {
  v1.subVectors(b, a); const L = v1.length();
  if (L < 1e-3) { m.visible = false; return; }
  m.visible = true;
  m.position.copy(a).addScaledVector(v1, 0.5);
  m.quaternion.setFromUnitVectors(UP, v1.multiplyScalar(1 / L));
  m.scale.set(r, L, r);
}

// ---- structural cutter and torch -----------------------------------------------------------------
// Both take a member apart without any blast. The cutter reaches across the street and works fast: a kerf through
// a wall, a floor bay or a column cut free to drop as it is. The torch is slow, close work that leaves a neat
// man-sized hole in anything, reinforced or not, and no rubble.
const heat = new Map();   // member -> { h, t }
let cutT = 0, lastHit = null, dwell = 0, dwellAt = new THREE.Vector3(), torchT = 0;
function warm(id, dh, need) {
  let e = heat.get(id);
  if (!e || G.time - e.t > 1.5) { e = { h: 0, t: G.time }; heat.set(id, e); }
  e.h += dh; e.t = G.time;
  if (heat.size > 60) for (const [k, o] of heat) if (G.time - o.t > 2) heat.delete(k);
  if (e.h < need) return false;
  heat.delete(id);
  return true;
}
const needOf = (id, k) => { const p = id * 3; return clamp(sSize[p] * sSize[p + 1] * sSize[p + 2] * 0.15 * k, 0.45 * k, 1.6 * k); };
function cutAt(h, quiet, B, dt, slowK) {
  const c = h.code;
  if (isSeg(c)) {
    const kind = segKind(c);
    if (kind === T.WALL) {
      if (sState[c] === ST.STATIC && pierce(c, h.x - h.n.x * 0.05, h.y - h.n.y * 0.05, h.z - h.n.z * 0.05, B, true)) { TOOL.stats[quiet ? 'melts' : 'cuts']++; return 2; }
      return 1;
    }
    if (kind >= 0 && sState[c] === ST.STATIC) {
      if (warm(c, dt, needOf(c, slowK)) && cutLoose(c)) { TOOL.stats.dropped++; if (G.audio) G.audio.masonry(h.x, h.y, h.z, 0.5); return 2; }
      return 1;
    }
    return 0;
  }
  if (c !== undefined && c >= CODE_VEH && c < CODE_PROP) { vehicles.shoot(c - CODE_VEH, h.x, h.y, h.z, fwd, quiet ? 0.5 : 0.8); return 1; }
  if (c !== undefined && c >= CODE_PROP) { if (rnd() < 0.5) propsApi.shoot(c - CODE_PROP, h.x, h.y, h.z); return 1; }
  return 0;
}
function useCutter(dt, pulse) {
  const h = look(70);
  TOOL.beam = 1;
  end.copy(G.camera.position).addScaledVector(fwd, h ? h.t : 70);
  lastHit = h;
  cutT -= dt;
  if (h && (cutT <= 0 || pulse)) {
    const step = pulse ? 0.22 : 0.22 + cutT; cutT = 0.22;
    const r = cutAt(h, false, 0.42, Math.max(step, 0.05), 1);
    if (G.fx) { G.fx.sparks(h.x + h.n.x * 0.05, h.y + h.n.y * 0.05, h.z + h.n.z * 0.05, r ? 9 : 3, h.n.x, h.n.y, h.n.z); if (r) G.fx.light(h.x + h.n.x * 0.3, h.y + h.n.y * 0.3, h.z + h.n.z * 0.3, 9, 0.2); }
    if (r === 2 && G.fx) G.fx.dust(h.x, h.y, h.z, 0.9, 0.5);
  }
  if (G.audio) G.audio.cutter();
}
function useTorch(dt, pulse) {
  const h = look(3.6);
  TOOL.flame = 1;
  basis();
  if (G.fx) for (let i = 0; i < 2; i++) G.fx.jet(muz.x + fwd.x * 0.25, muz.y + fwd.y * 0.25, muz.z + fwd.z * 0.25, fwd.x, fwd.y, fwd.z, h ? h.t : 3.6);
  if (G.audio) G.audio.torch();
  if (!h) { dwell = 0; return; }
  v1.set(h.x, h.y, h.z);
  if (dwell > 0 && v1.distanceTo(dwellAt) > 0.45) dwell = 0;
  if (dwell === 0) dwellAt.copy(v1);
  dwell += pulse ? 0.8 : dt;
  torchT -= dt;
  if (G.fx && (torchT <= 0 || pulse)) {
    torchT = 0.06;
    G.fx.sparks(h.x + h.n.x * 0.04, h.y + h.n.y * 0.04, h.z + h.n.z * 0.04, 3, h.n.x, h.n.y, h.n.z);
    G.fx.light(h.x + h.n.x * 0.25, h.y + h.n.y * 0.25, h.z + h.n.z * 0.25, 7, 0.14);
  }
  // the metal has to come up to heat before anything gives
  if (dwell >= 0.75) {
    const r = cutAt(h, true, 0.64, dwell, 2.2);
    if (r === 2) { if (G.fx) { G.fx.sparks(h.x, h.y, h.z, 26, h.n.x, h.n.y, h.n.z); G.fx.smoke(h.x, h.y, h.z, 0.7, false); } if (G.audio) G.audio.beep(240, 0.12, 0.05); }
    if (r !== 1 || !isSeg(h.code) || segKind(h.code) === T.WALL) dwell = 0; else dwell = 0.6;
  }
}

// ---- gravity gun --------------------------------------------------------------------------------
function release(throwIt) {
  const hd = TOOL.held;
  if (!hd) return;
  TOOL.held = null; setHeld(-1);
  const alive = hd.kind === 'seg' ? segBody(hd.id) === hd.body : !!vehicles.list[hd.id].body;
  if (!alive) return;
  if (throwIt) {
    basis();
    const m = hd.body.mass(), sp = hd.kind === 'veh' ? 32 : clamp(46 - m * 9, 30, 46);
    hd.body.setLinvel({ x: fwd.x * sp, y: fwd.y * sp + 1.2, z: fwd.z * sp }, true);
    hd.body.setAngvel({ x: (rnd() - 0.5) * 3, y: (rnd() - 0.5) * 3, z: (rnd() - 0.5) * 3 }, true);
    TOOL.thrown.push({ kind: hd.kind, id: hd.id, body: hd.body, prev: sp, t: 4, size: hd.size, mass: m });
    TOOL.stats.throws++;
    W.recoil = 1; G.shake = Math.min(0.8, G.shake + 0.2);
    if (G.audio) G.audio.thump();
  } else {
    const v = hd.body.linvel();
    hd.body.setLinvel({ x: v.x * 0.3, y: v.y * 0.3, z: v.z * 0.3 }, true);
  }
}
function tryGrab() {
  const h = look(22);
  let got = null;
  if (h) {
    const c = h.code;
    if (c !== undefined && c >= CODE_VEH && c < CODE_PROP) {
      const body = vehicles.take(c - CODE_VEH);
      if (body) { const v = vehicles.list[c - CODE_VEH]; got = { kind: 'veh', id: c - CODE_VEH, body, size: 3.2, pos: v }; }
    } else {
      let id = isSeg(c) && sState[c] !== ST.STATIC ? c : -1;
      if (id < 0) id = nearestLoose(h.x, h.y, h.z, 2.2);
      if (id >= 0) {
        const p = id * 3, big = Math.max(sSize[p], sSize[p + 1], sSize[p + 2]);
        if (big <= 5) { const body = grabSeg(id); if (body) got = { kind: 'seg', id, body, size: big }; }
      }
    }
  }
  if (!got) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  TOOL.held = got; if (got.kind === 'seg') setHeld(got.id);
  TOOL.stats.grabs++;
  if (G.audio) G.audio.beep(520, 0.1, 0.05);
  return true;
}
function carry(dt) {
  const hd = TOOL.held;
  if (!hd) return;
  const alive = hd.kind === 'seg' ? segBody(hd.id) === hd.body : !!vehicles.list[hd.id].body && !vehicles.list[hd.id].gone;
  if (!alive || W.cur !== GRAV) { if (alive) release(false); else { TOOL.held = null; setHeld(-1); } return; }
  basis();
  const cam = G.camera.position, d = hd.kind === 'veh' ? 7 : 2.3 + hd.size * 0.75;
  const t = hd.body.translation();
  let tx = cam.x + fwd.x * d, ty = Math.max(cam.y + fwd.y * d - 0.15, hd.size * 0.3 + 0.3), tz = cam.z + fwd.z * d;
  let vx = (tx - t.x) * 11, vy = (ty - t.y) * 11, vz = (tz - t.z) * 11;
  const l = Math.hypot(vx, vy, vz), cap = 34;
  if (l > cap) { vx *= cap / l; vy *= cap / l; vz *= cap / l; }
  hd.body.setLinvel({ x: vx, y: vy, z: vz }, true);
  if (hd.kind === 'veh' && G.props && Math.hypot(vx, vy, vz) > 3) G.props.knock(t.x, t.y, t.z, 2.6, vx, vy, vz);
  const a = hd.body.angvel();
  hd.body.setAngvel({ x: a.x * 0.9, y: a.y * 0.9 + 0.02, z: a.z * 0.9 }, true);
  if (Math.hypot(tx - t.x, ty - t.y, tz - t.z) > 14) release(false);   // it got stuck behind something
}
function thrownUpdate(dt) {
  for (let i = TOOL.thrown.length - 1; i >= 0; i--) {
    const o = TOOL.thrown[i];
    o.t -= dt;
    const alive = o.kind === 'seg' ? segBody(o.id) === o.body : !!vehicles.list[o.id].body && !vehicles.list[o.id].gone;
    let hit = false, x = 0, y = 0, z = 0, dx = 0, dy = 0, dz = 0, k = 1, go = false;
    if (alive) {
      const v = o.body.linvel(), sp = Math.hypot(v.x, v.y, v.z), t = o.body.translation();
      if (sp > 9 && (o.kind === 'veh' || o.size > 1.4) && G.props) G.props.knock(t.x + v.x * 0.03, t.y, t.z + v.z * 0.03, o.kind === 'veh' ? 3.0 : o.size * 0.7 + 0.4, v.x, v.y, v.z);
      // an impact is a sudden change of velocity, head-on or glancing: what it does goes by how much was lost
      const ax = v.x - (o.vx || 0), ay = v.y - (o.vy || 0), az = v.z - (o.vz || 0), dv = o.vx === undefined ? 0 : Math.hypot(ax, ay, az);
      if (o.prev > 11 && dv > Math.max(5, o.prev * 0.2)) {
        hit = true; x = t.x; y = t.y; z = t.z; dx = -ax / dv; dy = -ay / dv; dz = -az / dv;
        k = clamp((dv / o.prev) * 1.3, 0.3, 1);
        go = sp > 11 && (o.hits = (o.hits | 0) + 1) < 3;
      }
      if (!hit || go) { if (!hit) o.prev = sp; o.vx = v.x; o.vy = v.y; o.vz = v.z; o.x = t.x; o.y = t.y; o.z = t.z; }
    } else if (o.x !== undefined && o.prev > 11) {
      // it broke up on what it hit before we saw it slow down
      hit = true; x = o.x; y = o.y; z = o.z; const l = Math.hypot(o.vx, o.vy, o.vz) || 1; dx = o.vx / l; dy = o.vy / l; dz = o.vz / l;
    }
    if (hit) {
      // what a thrown mass does to a wall goes by its weight and speed: a brick chips it, a slab holes it, a car
      // goes through it
      const B = Math.max(clamp(0.85 * Math.cbrt(o.mass) * (o.prev / 35), 0.12, 1.4), o.kind === 'veh' ? 0.95 : 0) * k, r = o.size * 0.5;
      let hx = x + dx * r, hy = Math.max(y + dy * r, 0.2), hz = z + dz * r;
      // where it actually touched: the first thing along the line of the blow, past its own shell
      if (alive && rayObj) {
        rayObj.origin.x = x; rayObj.origin.y = y; rayObj.origin.z = z; rayObj.dir.x = dx; rayObj.dir.y = dy; rayObj.dir.z = dz;
        const rh = G.world.castRay(rayObj, o.kind === 'veh' ? 4.5 : o.size + 0.8, true, undefined, GRP_RAY, undefined, o.body);
        if (rh) { const tt = rh.timeOfImpact; hx = x + dx * tt; hy = Math.max(y + dy * tt, 0.2); hz = z + dz * tt; }
      }
      G.hit(hx, hy, hz, 2 + B * 5, 90 + B * 160, B);
      if (o.kind === 'veh') vehicles.bump(o.id, 0.5 * k);
      if (G.fx) { G.fx.dust(hx, hy, hz, 1.5 + B * 3, 0.9); G.fx.pebbles(hx, hy, hz, 10, 7, [0.55, 0.48, 0.4]); }
      if (G.audio) G.audio.masonry(hx, hy, hz, 0.7 + B * 0.6);
      G.shake = Math.min(1, G.shake + B * 0.25);
      TOOL.stats.hits++; TOOL.stats.bestB = Math.max(TOOL.stats.bestB || 0, B); TOOL.lastHit = { B, x: hx, y: hy, z: hz };
      if (go) o.prev = Math.hypot(o.vx, o.vy, o.vz);
    }
    if ((hit && !go) || !alive || o.t <= 0) TOOL.thrown.splice(i, 1);
  }
}

// ---- linked gates -------------------------------------------------------------------------------
// Two doorways of light: whatever goes into one comes out of the other at the same speed, turned to face out of it.
const GATE_COL = [[0.25, 1.0, 0.72], [1.0, 0.32, 0.86]];
function placeGate(k) {
  const h = look(260);
  if (!h) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  const c = h.code;
  if ((c !== undefined && c >= CODE_VEH) || (isSeg(c) && sState[c] !== ST.STATIC)) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  const n = new THREE.Vector3(h.n.x, h.n.y, h.n.z).normalize();
  const flat = Math.abs(n.y) > 0.7;
  let u, v;
  if (flat) { u = new THREE.Vector3(right.x, 0, right.z).normalize(); v = new THREE.Vector3().crossVectors(n, u).normalize(); u.crossVectors(v, n).normalize(); }
  else { n.y = 0; n.normalize(); v = new THREE.Vector3(0, 1, 0); u = new THREE.Vector3().crossVectors(v, n).normalize(); }
  const hw = flat ? 1.05 : 0.8, hh = flat ? 1.05 : 1.25;
  const p = new THREE.Vector3(h.x, h.y, h.z).addScaledVector(n, 0.07);
  if (!flat) {
    // stand it on the floor if there is one close below
    const R = G.RAPIER, o = { x: p.x + n.x * 0.45, y: p.y, z: p.z + n.z * 0.45 };
    const f = G.world.castRay(new R.Ray(o, { x: 0, y: -1, z: 0 }), hh + 1.2, true, undefined, GRP_RAY);
    if (f) p.y += Math.max(0, hh + 0.04 - f.timeOfImpact);
  }
  const g = { p, n, u, v, hw, hh, flat, host: isSeg(c) ? segRoot(c) : -1, born: G.time };
  TOOL.gates[k] = g;
  const m = gateMeshes[k];
  m.visible = true; m.position.copy(p);
  m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(u, v, n));
  m.scale.set(hw, hh, 1);
  if (G.fx) { G.fx.sparks(p.x, p.y, p.z, 14, n.x, n.y, n.z); G.fx.light(p.x + n.x, p.y + n.y, p.z + n.z, 12, 0.25); }
  if (G.audio) G.audio.gate(k);
  return true;
}
function closeGate(k) {
  const g = TOOL.gates[k];
  if (!g) return;
  TOOL.gates[k] = null; gateMeshes[k].visible = false;
  if (G.fx) G.fx.sparks(g.p.x, g.p.y, g.p.z, 18, g.n.x, g.n.y, g.n.z);
  if (G.audio) G.audio.beep(200, 0.15, 0.05);
}
// a point and a velocity carried from gate a to gate b
function carryOver(a, b, pos, vel, off) {
  v1.subVectors(pos, a.p);
  const du = v1.dot(a.u), dv = v1.dot(a.v);
  pos.copy(b.p).addScaledVector(b.u, -du).addScaledVector(b.v, dv).addScaledVector(b.n, off);
  const vu = vel.dot(a.u), vv = vel.dot(a.v), vn = vel.dot(a.n);
  vel.set(0, 0, 0).addScaledVector(b.u, -vu).addScaledVector(b.v, vv).addScaledVector(b.n, -vn);
}
let gateCool = 0, hostT = 0;
const pv = new THREE.Vector3(), pp = new THREE.Vector3();
function gatesUpdate(dt) {
  const [g0, g1] = TOOL.gates;
  for (let k = 0; k < 2; k++) if (gateMat[k]) gateMat[k].uniforms.uT.value = G.time, gateMat[k].uniforms.uOpen.value = g0 && g1 ? 1 : 0.35;
  hostT -= dt;
  if (hostT <= 0) {
    hostT = 0.25;
    for (let k = 0; k < 2; k++) { const g = TOOL.gates[k]; if (g && g.host >= 0 && sState[g.host] !== ST.STATIC) closeGate(k); }
  }
  gateCool -= dt;
  if (!TOOL.gates[0] || !TOOL.gates[1]) return;
  const a0 = TOOL.gates[0], a1 = TOOL.gates[1];
  TOOL.stats.debris += throughGates(a0, a1);
  // grenades in flight
  for (const gr of W.grenades) {
    const t = gr.body.translation(), lv = gr.body.linvel();
    for (let k = 0; k < 2; k++) {
      const a = k ? a1 : a0, b = k ? a0 : a1;
      pp.set(t.x, t.y, t.z); v2.subVectors(pp, a.p);
      const dn = v2.dot(a.n);
      if (dn < -0.1 || dn > 0.7 || Math.abs(v2.dot(a.u)) > a.hw || Math.abs(v2.dot(a.v)) > a.hh) continue;
      pv.set(lv.x, lv.y, lv.z);
      if (pv.dot(a.n) > -0.5) continue;
      carryOver(a, b, pp, pv, 0.35);
      gr.body.setTranslation(pp, true); gr.body.setLinvel(pv, true);
      break;
    }
  }
  // the player
  const p = player;
  if (gateCool > 0) return;
  for (let k = 0; k < 2; k++) {
    const a = k ? a1 : a0, b = k ? a0 : a1;
    v2.subVectors(p.pos, a.p);
    const dn = v2.dot(a.n), du = v2.dot(a.u), dv = v2.dot(a.v);
    const reach = a.flat ? 1.35 : 0.85;
    if (dn < -0.2 || dn > reach || Math.abs(du) > a.hw - 0.1 || Math.abs(dv) > a.hh + 0.35) continue;
    // going into it: by speed, or by walking at a wall that will not let the speed build
    pv.copy(p.vel);
    let into = pv.dot(a.n) < -0.8;
    if (!into && !a.flat) {
      const k2 = input.keys, f = (k2.KeyW || k2.ArrowUp ? 1 : 0) - (k2.KeyS || k2.ArrowDown ? 1 : 0), s = (k2.KeyD || k2.ArrowRight ? 1 : 0) - (k2.KeyA || k2.ArrowLeft ? 1 : 0);
      const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
      v3.set(-sy * f + cy * s, 0, -cy * f - sy * s);
      if (v3.lengthSq() > 0 && v3.normalize().dot(a.n) < -0.5) { into = true; pv.copy(v3).multiplyScalar(Math.max(5.6, Math.hypot(p.vel.x, p.vel.z))); pv.y = p.vel.y; }
    }
    if (!into) continue;
    pp.copy(p.pos);
    const sp = Math.max(pv.length(), b.flat ? 6.5 : 3);
    carryOver(a, b, pp, pv, b.flat ? (b.n.y > 0 ? 1.15 : 1.3) : 0.75);
    if (pv.length() < sp) pv.setLength(sp);
    // out of a gate in a floor: thrown clear of it, the way the player is facing, not straight back in
    if (b.flat && b.n.y > 0) { const hs = Math.hypot(pv.x, pv.z); if (hs < 8.5) { pv.x += -Math.sin(p.yaw) * (8.5 - hs); pv.z += -Math.cos(p.yaw) * (8.5 - hs); } }
    if (!b.flat) pp.y = Math.max(pp.y, b.p.y - b.hh + 1.0);
    // turn the view the way the gate turned the motion
    if (!a.flat && !b.flat) p.yaw += Math.atan2(b.n.x, b.n.z) - Math.atan2(a.n.x, a.n.z) + Math.PI;
    else if (!b.flat) p.yaw = Math.atan2(-b.n.x, -b.n.z);
    G.activate(pp.x, pp.z, 40, true);
    teleport(pp.x, pp.y, pp.z);
    p.vel.copy(pv); p.grounded = false; p.fly = false;
    gateCool = 0.35;
    TOOL.stats.jumps++;
    if (TOOL.hook) dropHook();
    if (G.audio) G.audio.gate(2);
    if (G.hudFlash) G.hudFlash(0.25);
    break;
  }
}
// Rockets and bullets that strike a gate fly on out of the other one. Returns true when it moved the round.
export function gateShot(pos, dir, t) {
  const [g0, g1] = TOOL.gates;
  if (!g0 || !g1) return false;
  pp.copy(pos).addScaledVector(dir, t);
  for (let k = 0; k < 2; k++) {
    const a = k ? g1 : g0, b = k ? g0 : g1;
    v2.subVectors(pp, a.p);
    if (Math.abs(v2.dot(a.n)) > 0.4 || Math.abs(v2.dot(a.u)) > a.hw || Math.abs(v2.dot(a.v)) > a.hh || dir.dot(a.n) > -0.05) continue;
    pv.copy(dir);
    carryOver(a, b, pp, pv, 0.5);
    pos.copy(pp); dir.copy(pv).normalize();
    return true;
  }
  return false;
}

// ---- grapple hook -------------------------------------------------------------------------------
function dropHook() {
  if (!TOOL.hook) return;
  TOOL.hook = null; ropeMesh.visible = false; hookMesh.visible = false;
  if (G.audio) G.audio.click();
}
function fireHook() {
  if (player.fly) return false;
  const h = look(80);
  if (!h || (h.code !== undefined && h.code >= CODE_VEH) || h.t < 2.5) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  TOOL.hook = { a: new THREE.Vector3(h.x, h.y, h.z), L: h.t, fly: 0, T: h.t / 150, on: false, host: isSeg(h.code) ? h.code : -1, age: 0 };
  TOOL.stats.hooks++;
  if (G.audio) G.audio.thump();
  return true;
}
// called from the player controller, after gravity and before the move: the rope takes up the slack
function rope(p, dt) {
  const hk = TOOL.hook;
  if (!hk || !hk.on) return;
  const dx = hk.a.x - p.pos.x, dy = hk.a.y - (p.pos.y + 0.45), dz = hk.a.z - p.pos.z;
  const dist = Math.hypot(dx, dy, dz) || 1, nx = dx / dist, ny = dy / dist, nz = dz / dist;
  if (dist > hk.L) {
    const vr = p.vel.x * nx + p.vel.y * ny + p.vel.z * nz;
    if (vr < 0) { p.vel.x -= nx * vr; p.vel.y -= ny * vr; p.vel.z -= nz * vr; }
    const pull = Math.min((dist - hk.L) * 9, 24);
    const cur = p.vel.x * nx + p.vel.y * ny + p.vel.z * nz;
    if (cur < pull) { const add = pull - cur; p.vel.x += nx * add; p.vel.y += ny * add; p.vel.z += nz * add; }
    if (ny > 0.15) p.grounded = false;
  }
  // a little steering on the rope, so a swing can be pumped
  const k = input.keys, f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0), s = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
  if (!p.grounded && (f || s)) { const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw); p.vel.x += (-sy * f + cy * s) * 7 * dt; p.vel.z += (-cy * f - sy * s) * 7 * dt; }
}
let eWas = false;
function hookUpdate(dt, real) {
  const e = !!input.keys.KeyE || !!TOOL.hookKey;
  if (e && !eWas && !TOOL.hook) fireHook();
  const hk = TOOL.hook;
  if (hk) {
    hk.age += real;
    if (!hk.on) {
      hk.fly += real;
      if (hk.fly >= hk.T) {
        hk.on = true;
        const d = Math.hypot(hk.a.x - player.pos.x, hk.a.y - player.pos.y - 0.45, hk.a.z - player.pos.z);
        hk.L = d;
        if (G.fx) G.fx.sparks(hk.a.x, hk.a.y, hk.a.z, 8, 0, 1, 0);
        if (G.audio) G.audio.beep(900, 0.04, 0.05);
      }
    } else {
      if (e) hk.L = Math.max(1.6, hk.L - 17 * dt);      // held: reel in
      if (hk.host >= 0 && sState[hk.host] !== ST.STATIC) { dropHook(); }   // what it was hooked to has gone
      else if (player.fly) dropHook();
    }
    if (TOOL.hook && !e && hk.on && hk.age > 0.2) {
      // let go: keep the swing and add a little lift
      if (!player.grounded) player.vel.y += 2.2;
      dropHook();
    }
  }
  eWas = e;
  if (TOOL.hook) {
    basis();
    v2.copy(G.camera.position).addScaledVector(right, -0.26).addScaledVector(up, -0.3).addScaledVector(fwd, 0.35);
    const k = hk.on ? 1 : Math.min(1, hk.fly / Math.max(hk.T, 1e-3));
    v3.copy(v2).lerp(hk.a, k);
    stretch(ropeMesh, v2, v3, 0.012);
    hookMesh.visible = true; hookMesh.position.copy(v3);
  }
}

// ---- slow motion --------------------------------------------------------------------------------
export function setSlow(on) {
  if (on && TOOL.energy < 0.15) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return; }
  if (TOOL.slow === !!on) return;
  TOOL.slow = !!on;
  if (G.audio) G.audio.slow(TOOL.slow);
}
// real seconds in; returns the factor game time runs at this frame
export function timeScale(real) {
  if (TOOL.slow) { TOOL.energy -= real / 8; if (TOOL.energy <= 0) { TOOL.energy = 0; setSlow(false); } }
  else TOOL.energy = Math.min(1, TOOL.energy + real / 16);
  TOOL.ts += ((TOOL.slow ? 0.28 : 1) - TOOL.ts) * Math.min(1, real * 9);
  if (!TOOL.slow && TOOL.ts > 0.985) TOOL.ts = 1;
  G.pScale = TOOL.ts < 1 ? Math.min(1 / TOOL.ts, 2.1) : 1;   // the player is slowed too, but only by half as much
  return TOOL.ts;
}

// ---- input --------------------------------------------------------------------------------------
// one press of fire / alt-fire (tests call these directly through fireOnce and altOnce)
export function toolFire(cur) {
  if (cur === CUT) useCutter(0.25, true);
  else if (cur === TORCH) useTorch(0.25, true);
  else if (cur === GRAV) { if (TOOL.held) release(true); else return tryGrab(); }
  else if (cur === GATE) return placeGate(0);
  return true;
}
export function toolAlt(cur) {
  if (cur === GRAV) release(false);
  else if (cur === GATE) placeGate(1);
}
export function toolKey(code) {
  if (code === 'KeyQ') setSlow(!TOOL.slow);
  else if (code === 'KeyX') { closeGate(0); closeGate(1); }
}
// dt: game time; real: wall-clock time
export function updateTools(dt, real) {
  TOOL.beam = Math.max(0, TOOL.beam - real * 7); TOOL.flame = Math.max(0, TOOL.flame - real * 7);
  const using = W.sw === 0 && (input.locked || G.testFire);
  if (using && W.cur === CUT && input.fire) useCutter(real, false);
  else if (using && W.cur === TORCH && input.fire) useTorch(real, false);
  else { dwell = 0; if (using && W.cur === GRAV) { if (input.firePressed) toolFire(GRAV); if (input.altPressed) toolAlt(GRAV); } else if (using && W.cur === GATE) { if (input.firePressed) toolFire(GATE); if (input.altPressed) toolAlt(GATE); } }
  carry(dt);
  thrownUpdate(dt);
  gatesUpdate(dt);
  hookUpdate(dt, real);
  // beam and tether
  basis();
  if (TOOL.beam > 0.05 && W.cur === CUT) {
    stretch(beamMesh, muz, end, 0.022 + rnd() * 0.008); stretch(beamCore, muz, end, 0.007);
    cutGlow.visible = !!lastHit; if (lastHit) { cutGlow.position.set(lastHit.x + lastHit.n.x * 0.04, lastHit.y + lastHit.n.y * 0.04, lastHit.z + lastHit.n.z * 0.04); cutGlow.scale.setScalar(0.13 + rnd() * 0.06); }
  } else { beamMesh.visible = beamCore.visible = cutGlow.visible = false; }
  if (TOOL.held) { const t = TOOL.held.body.translation(); stretch(tetherMesh, muz, v2.set(t.x, t.y, t.z), 0.012 + rnd() * 0.006); } else tetherMesh.visible = false;
  // viewmodel touches
  if (lensMat) lensMat.color.setRGB(TOOL.beam > 0.05 ? 6 : 0.5, TOOL.beam > 0.05 ? 1.6 : 0.12, TOOL.beam > 0.05 ? 0.9 : 0.08);
  if (flameVM) { flameVM.visible = TOOL.flame > 0.05 && W.cur === TORCH; flameVM.scale.set(0.8 + rnd() * 0.4, 0.85 + rnd() * 0.3, 0.8 + rnd() * 0.4); }
  if (coilMat) { const k = TOOL.held ? 2.6 + Math.sin(G.time * 30) * 0.5 : 0.5; coilMat.color.setRGB(0.3 * k, 0.9 * k, 1.0 * k); }
  for (let k = 0; k < 2; k++) if (gLed[k]) { const on = TOOL.gates[k] ? 3 : 0.25; gLed[k].color.setRGB(GATE_COL[k][0] * on, GATE_COL[k][1] * on, GATE_COL[k][2] * on); }
}

// ---- meshes -------------------------------------------------------------------------------------
function gateMaterial(col) {
  return new THREE.ShaderMaterial({
    uniforms: { uT: { value: 0 }, uOpen: { value: 0.35 }, uCol: { value: new THREE.Color(col[0], col[1], col[2]) } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec2 vU; void main(){ vU=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: /* glsl */ `
      varying vec2 vU; uniform float uT, uOpen; uniform vec3 uCol;
      float h(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
      void main(){
        // a doorway drawn in light: a hard bright frame with cut corners, and inside it thin bands that run inward
        vec2 a=abs(vU);
        float d=max(a.x,a.y), cut=(a.x+a.y)-1.72;
        float edge=max(d-1.,cut);
        if(edge>0.) discard;
        float frame=smoothstep(-0.09,-0.02,edge);
        float bands=0.5+0.5*sin((d*9.-uT*3.2)*6.2832*0.5);
        bands=smoothstep(0.75,1.,bands)*(0.35+0.65*uOpen);
        float scan=0.75+0.25*sin(vU.y*70.+uT*9.);
        float fl=0.85+0.15*h(vec2(floor(uT*24.),1.));
        float veil=(0.10+0.16*uOpen)*(1.-d*0.5);
        vec3 c=uCol*(frame*2.6+bands*0.9*scan+veil)*fl;
        gl_FragColor=vec4(c,1.);
      }`,
  });
}
export function initTools(sc) {
  scene = sc;
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.visible = false; m.frustumCulled = false; scene.add(m); return m; };
  const glow = (r, g, b, o) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false });
  const bar = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true);
  beamMesh = add(bar, glow(5, 1.1, 0.5, 0.35));
  beamCore = add(bar, glow(9, 6, 4, 0.9));
  cutGlow = add(new THREE.SphereGeometry(1, 10, 8), glow(9, 4, 1.5, 0.9));
  tetherMesh = add(bar, glow(0.5, 2.2, 2.6, 0.35));
  ropeMesh = add(new THREE.CylinderGeometry(1, 1, 1, 6), new THREE.MeshStandardMaterial({ color: 0x1b1a18, roughness: 0.9 }));
  const hg = new THREE.ConeGeometry(0.07, 0.22, 4);
  hookMesh = add(hg, new THREE.MeshStandardMaterial({ color: 0x6c7076, roughness: 0.35, metalness: 0.9 }));
  for (let k = 0; k < 2; k++) {
    gateMat[k] = gateMaterial(GATE_COL[k]);
    gateMeshes[k] = add(new THREE.PlaneGeometry(2, 2), gateMat[k]);
    gateMeshes[k].renderOrder = 5;
  }
  buildVMs();
  G.rope = rope;
  G.tools = { TOOL, fire: toolFire, alt: toolAlt, key: toolKey, gateShot, setSlow, closeGate, dropHook, fireHook };
}

function buildVMs() {
  const { M, cyl, box, rbox, turned, between, hand, mats, H } = vmKit;
  const basic = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xb98a1c, roughness: 0.55, metalness: 0.2 });

  // ---- 7: structural cutter: a shoulder-slung industrial head on a carry frame ----
  const ct = new THREE.Group();
  M(ct, rbox(0.11, 0.12, 0.46, 0.02), yellow, 0, 0, 0.02);
  M(ct, rbox(0.115, 0.05, 0.2, 0.012), mats.black, 0, 0.045, 0.1);
  M(ct, turned([[0.05, 0.2], [0.056, 0.22], [0.056, 0.3], [0.046, 0.33], [0.03, 0.335]]), mats.steel);
  for (const sx of [-0.045, 0.045]) M(ct, cyl(0.007, 0.007, 0.5, 8), mats.steel, sx, -0.045, -0.06, H);       // guide rails
  M(ct, rbox(0.12, 0.02, 0.03, 0.006), mats.steel, 0, -0.045, -0.3);
  lensMat = basic(0.5, 0.12, 0.08);
  M(ct, new THREE.CircleGeometry(0.028, 18), lensMat, 0, 0, -0.336);
  for (let i = 0; i < 5; i++) M(ct, box(0.118, 0.006, 0.012), mats.black, 0, 0.062, -0.02 - i * 0.03);        // cooling fins
  M(ct, rbox(0.034, 0.12, 0.05, 0.012), mats.black, 0, -0.11, 0.12, 0.25);
  M(ct, new THREE.TorusGeometry(0.05, 0.008, 6, 16, Math.PI), mats.steel, 0, 0.075, 0.04, 0, H, 0);           // carry handle
  between(ct, [0.03, -0.05, 0.24], [0.12, -0.3, 0.42], 0.012, 0.012, mats.rubber, 8);                         // power lead
  hand(ct, 0, -0.105, 0.115, -1, [0.07, -0.33, 0.34], 0.25);
  hand(ct, -0.01, -0.07, -0.16, 1, [-0.2, -0.3, 0.1], 0.1);
  ct.userData.base = new THREE.Vector3(0.2, -0.2, -0.52); ct.userData.muzzle = new THREE.Vector3(0, 0, -0.36);

  // ---- 8: breaching torch: a brass cutting head on twin tubes, hoses back to the bottles ----
  const tc = new THREE.Group();
  for (const sy of [-0.012, 0.012]) M(tc, cyl(0.007, 0.007, 0.44, 8), mats.brass, 0, sy, -0.06, H);
  M(tc, rbox(0.04, 0.05, 0.11, 0.01), mats.brass, 0, 0, 0.18);
  M(tc, cyl(0.016, 0.016, 0.13, 12), mats.black, 0, 0, 0.3, H);
  const headG = new THREE.Group(); tc.add(headG); headG.position.set(0, 0, -0.28); headG.rotation.x = -0.9;
  M(headG, cyl(0.012, 0.016, 0.07, 12), mats.brass, 0, 0, -0.03, H);
  M(headG, cyl(0.006, 0.011, 0.03, 10), mats.steel, 0, 0, -0.075, H);
  for (const sx of [-0.03, 0.03]) { M(tc, cyl(0.008, 0.008, 0.02, 10), sx < 0 ? mats.red : mats.steel, sx, 0, 0.16, 0, 0, H); between(tc, [sx * 0.5, -0.02, 0.36], [sx * 3, -0.3, 0.5], 0.007, 0.007, sx < 0 ? mats.red : mats.rubber, 8); }
  M(tc, rbox(0.012, 0.012, 0.16, 0.004), mats.steel, 0, -0.03, 0.12, 0.12);                                    // cutting lever
  const fg = new THREE.ConeGeometry(0.022, 0.26, 10, 1, true); fg.rotateX(-H); fg.translate(0, 0, -0.13);
  flameVM = M(headG, fg, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 2.6, 6), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }), 0, 0, -0.09);
  M(flameVM, new THREE.SphereGeometry(0.014, 8, 6), basic(8, 8, 9), 0, 0, -0.02);
  flameVM.visible = false;
  hand(tc, 0, -0.02, 0.22, -1, [0.08, -0.3, 0.3], 0.1);
  tc.userData.base = new THREE.Vector3(0.2, -0.17, -0.5); tc.userData.muzzle = new THREE.Vector3(0, 0.06, -0.36);

  // ---- 9: gravity gun: a field coil between two long pole pieces ----
  const gg = new THREE.Group();
  M(gg, cyl(0.05, 0.056, 0.3, 20), mats.steel, 0, 0, 0.1, H);
  M(gg, cyl(0.058, 0.058, 0.05, 20), mats.black, 0, 0, 0.0, H);
  M(gg, cyl(0.058, 0.058, 0.05, 20), mats.black, 0, 0, 0.2, H);
  coilMat = basic(0.15, 0.45, 0.5);
  for (let i = 0; i < 4; i++) M(gg, new THREE.TorusGeometry(0.058, 0.007, 6, 20), i % 2 ? mats.brass : coilMat, 0, 0, 0.05 + i * 0.035);
  for (const sx of [-1, 1]) {
    M(gg, rbox(0.016, 0.05, 0.34, 0.006), mats.oliveD, sx * 0.062, 0, -0.2);
    M(gg, rbox(0.02, 0.056, 0.05, 0.006), mats.steel, sx * 0.055, 0, -0.37);
  }
  M(gg, new THREE.SphereGeometry(0.02, 12, 8), coilMat, 0, 0, -0.07);
  M(gg, rbox(0.034, 0.12, 0.05, 0.012), mats.black, 0, -0.1, 0.17, 0.25);
  M(gg, rbox(0.03, 0.05, 0.12, 0.01), mats.oliveD, 0, 0.07, 0.12);                                             // capacitor pack
  hand(gg, 0, -0.095, 0.165, -1, [0.07, -0.33, 0.36], 0.25);
  hand(gg, 0, -0.06, -0.1, 1, [-0.2, -0.3, 0.14], 0.1);
  gg.userData.base = new THREE.Vector3(0.2, -0.19, -0.5); gg.userData.muzzle = new THREE.Vector3(0, 0, -0.4);

  // ---- 0: portal gun: a surveyor's projector, a dish behind a ring and two tell-tales ----
  const pg = new THREE.Group();
  M(pg, rbox(0.1, 0.1, 0.3, 0.02), mats.olive, 0, 0, 0.08);
  M(pg, turned([[0.02, -0.08], [0.05, -0.1], [0.075, -0.16], [0.08, -0.2], [0.076, -0.2], [0.046, -0.11], [0.0, -0.09]]), mats.brass);
  M(pg, new THREE.TorusGeometry(0.086, 0.006, 6, 24), mats.steel, 0, 0, -0.205);
  for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283 + 0.5; between(pg, [Math.cos(a) * 0.05, Math.sin(a) * 0.05, -0.06], [Math.cos(a) * 0.086, Math.sin(a) * 0.086, -0.205], 0.004, 0.004, mats.steel, 6); }
  M(pg, new THREE.SphereGeometry(0.012, 10, 8), basic(3, 3, 3), 0, 0, -0.13);
  for (let k = 0; k < 2; k++) { gLed[k] = basic(0.1, 0.1, 0.1); M(pg, rbox(0.022, 0.008, 0.05, 0.003), gLed[k], k ? 0.026 : -0.026, 0.052, 0.12); }
  M(pg, rbox(0.06, 0.03, 0.05, 0.006), mats.black, 0, 0.06, 0.02);                                             // sight block
  M(pg, rbox(0.034, 0.12, 0.05, 0.012), mats.black, 0, -0.105, 0.15, 0.25);
  hand(pg, 0, -0.1, 0.145, -1, [0.07, -0.33, 0.34], 0.25);
  pg.userData.base = new THREE.Vector3(0.2, -0.19, -0.5); pg.userData.muzzle = new THREE.Vector3(0, 0, -0.22);

  for (const g of [ct, tc, gg, pg]) addVM(g);
}
