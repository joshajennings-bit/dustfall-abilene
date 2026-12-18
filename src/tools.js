// Tools: structural cutter, breaching torch, gravity gun, portal gun (slots 7-0), a grapple hook (E) and
// slow motion (Q). None of them is a blast: they cut, carry, link and move.
import * as THREE from 'three';
import { G, GRP_RAY, CODE_VEH, CODE_PROP } from './ctx.js';
import { clamp } from './util.js';
import { player, input, teleport } from './player.js';
import { W, vmKit, addVM } from './weapons.js';
import { pierce, cutLoose, cutKind, cutLine, cutFlush, cutBar, segAxes, segNormal, grabSeg, setHeld, segBody, segKind, segRoot, nearestLoose, throughGates, sState, sPos, sSize, ST, T } from './segs.js';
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
  stats: { cuts: 0, kerf: 0, freed: 0, sawn: 0, dropped: 0, melts: 0, grabs: 0, throws: 0, hits: 0, jumps: 0, debris: 0, hooks: 0, cars: 0 },
};

const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), muz = new THREE.Vector3(), end = new THREE.Vector3(), v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
let scene, beamMesh, beamCore, tetherMesh, ropeMesh, hookMesh, flameVM, gateMeshes = [], gateMat = [], cutGlow, lensMat, coilMat, gLed = [];
let rayObj = null;
const HOT_N = 40, hotMesh = [];

function basis() {
  const cam = G.camera; cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  right.set(e[0], e[1], e[2]); up.set(e[4], e[5], e[6]); fwd.set(-e[8], -e[9], -e[10]);
  muz.copy(cam.position).addScaledVector(right, 0.22).addScaledVector(up, -0.17).addScaledVector(fwd, 0.7);
}
// what the crosshair is on: { t, x, y, z, n, code } or null
function look(max) {
  basis();
  return cast(fwd, max);
}
// the same along any direction from the eye
function cast(d, max, from = 0) {
  const R = G.RAPIER, cam = G.camera;
  if (!rayObj) rayObj = new R.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  rayObj.origin.x = cam.position.x + d.x * from; rayObj.origin.y = cam.position.y + d.y * from; rayObj.origin.z = cam.position.z + d.z * from;
  rayObj.dir.x = d.x; rayObj.dir.y = d.y; rayObj.dir.z = d.z;
  G.activate(cam.position.x + d.x * Math.min(max, 30), cam.position.z + d.z * Math.min(max, 30), 14, true);
  const h = G.world.castRayAndGetNormal(rayObj, max - from, true, undefined, GRP_RAY);
  if (!h) return null;
  const t = h.timeOfImpact + from;
  return { t, x: cam.position.x + d.x * t, y: cam.position.y + d.y * t, z: cam.position.z + d.z * t, n: h.normal, code: G.collMap.get(h.collider.handle) };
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
// The cutter is a saw, not a blast. Its beam leaves a kerf a hand's width wide wherever it is drawn across a wall
// or a floor, and the line is held straight (level, plumb, or square to the floor) unless it is deliberately
// taken off at an angle. Nothing falls until a line closes on itself or runs out to an edge: then the piece it
// cuts off drops out whole. A column, a pier or a run of cornice is sawn straight through where the beam rests.
// The torch is slow, close work that melts a neat man-sized hole in anything, reinforced or not.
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
// the saw line being drawn: where it has got to, the two directions lines are held to, and which it is held to now
let pen = null, flushT = 0, cutPending = false, barId = -1, barT = 0, barCool = 0, hadDir = false;
const prevDir = new THREE.Vector3(), hp = new THREE.Vector3(), tg = new THREE.Vector3(), nv = new THREE.Vector3(), mn = new THREE.Vector3(), sd = new THREE.Vector3();
const hot = [];   // freshly cut kerf, still glowing: { a, b, t }
function glowLine(a, b, n) {
  // a line that carries straight on from the last one is the same line, grown
  const l = hot[hot.length - 1];
  if (l && l.t > 0.5) {
    v3.copy(a).addScaledVector(n, 0.03);
    if (v3.distanceTo(l.b) < 0.06) {
      v3.subVectors(l.b, l.a); const d1 = v3.length(); v2.subVectors(b, a); const d2 = v2.length();
      if (d1 > 1e-3 && d2 > 1e-3 && v3.dot(v2) / (d1 * d2) > 0.995) { l.b.copy(b).addScaledVector(n, 0.03); l.t = 1; return; }
    }
  }
  if (hot.length >= HOT_N) hot.shift();
  hot.push({ a: a.clone().addScaledVector(n, 0.03), b: b.clone().addScaledVector(n, 0.03), t: 1 });
}
// one point of the beam's path. 2: it cut. 1: it is working on something. 0: nothing to cut.
function cutSample(h, dt) {
  const c = h.code;
  if (!isSeg(c)) {
    pen = null;
    if (c !== undefined && c >= CODE_VEH && c < CODE_PROP) { cutT2 -= dt; if (cutT2 <= 0) { cutT2 = 0.2; vehicles.shoot(c - CODE_VEH, h.x, h.y, h.z, fwd, 0.8); } return 1; }
    if (c !== undefined && c >= CODE_PROP) { if (rnd() < dt * 3) propsApi.shoot(c - CODE_PROP, h.x, h.y, h.z); return 1; }
    return 0;
  }
  const ck = cutKind(c);
  if (ck === 2) {
    nv.set(h.n.x, h.n.y, h.n.z);
    segNormal(c, mn);
    const pier = segKind(segRoot(c)) === T.PILLAR;
    if (!pier && Math.abs(nv.dot(mn)) < 0.7) return 1;   // the beam is inside a kerf it has already made
    if (pier && Math.abs(nv.y) > 0.5) return 1;
    hp.set(h.x, h.y, h.z);
    const flat = Math.abs(nv.y) > 0.7, root = segRoot(c);
    if (!pen || pen.flat !== flat || pen.n.dot(nv) < 0.9 || pen.p.distanceTo(hp) > 2.5) {
      pen = { p: hp.clone(), n: nv.clone(), e1: new THREE.Vector3(), e2: new THREE.Vector3(), lock: 0, root, flat };
      if (flat) segAxes(c, pen.e1, pen.e2); else { pen.e1.crossVectors(UP, nv).normalize(); pen.e2.copy(UP); }
      const m = cutLine(c, hp.x, hp.y, hp.z, hp.x, hp.y, hp.z);
      if (m) { cutPending = true; TOOL.stats.kerf += m; }
      return m ? 2 : 1;
    }
    v1.subVectors(hp, pen.p);
    let a = v1.dot(pen.e1), b = v1.dot(pen.e2);
    if (pen.lock === 1) { if (Math.abs(b) > 0.3) pen.lock = 0; else b = 0; }
    else if (pen.lock === 2) { if (Math.abs(a) > 0.3) pen.lock = 0; else a = 0; }
    if (pen.lock === 0) {
      if (Math.hypot(a, b) < 0.32) return 1;
      if (Math.abs(b) < 0.5 * Math.abs(a)) { pen.lock = 1; b = 0; } else if (Math.abs(a) < 0.5 * Math.abs(b)) { pen.lock = 2; a = 0; }
    }
    if (a === 0 && b === 0) return 1;
    tg.copy(pen.p).addScaledVector(pen.e1, a).addScaledVector(pen.e2, b);
    let m = cutLine(c, pen.p.x, pen.p.y, pen.p.z, tg.x, tg.y, tg.z);
    if (root !== pen.root) m += cutLine(pen.root, pen.p.x, pen.p.y, pen.p.z, tg.x, tg.y, tg.z);
    glowLine(pen.p, tg, pen.n);
    if (m) { cutPending = true; TOOL.stats.kerf += m; }
    pen.p.copy(tg); pen.root = root;
    return m ? 2 : 1;
  }
  pen = null;
  if (ck === 1) {
    if (barId !== c) { barId = c; barT = 0; }
    barT += dt;
    if (barT >= 0.3 && G.time >= barCool) {
      sd.set(fwd.x, 0, fwd.z); if (sd.lengthSq() > 1e-4) sd.normalize();
      if (cutBar(c, h.x, h.y, h.z, sd.x, sd.z)) {
        TOOL.stats.sawn++; barCool = G.time + 0.55; barId = -1;
        if (G.fx) G.fx.sparks(h.x, h.y, h.z, 30, h.n.x, h.n.y, h.n.z);
        if (G.audio) G.audio.masonry(h.x, h.y, h.z, 0.5);
        return 2;
      }
    }
    if (barT < 0.3 || G.time < barCool) return 1;
  }
  if (segKind(c) >= 0 && sState[c] === ST.STATIC && segKind(c) !== T.WALL) {
    if (warm(c, dt, needOf(c, 1)) && cutLoose(c)) { TOOL.stats.dropped++; if (G.audio) G.audio.masonry(h.x, h.y, h.z, 0.5); return 2; }
    return 1;
  }
  return 0;
}
let cutT2 = 0;
function cutSettle() {
  cutPending = false; flushT = 0;
  sd.set(fwd.x, 0, fwd.z); if (sd.lengthSq() > 1e-4) sd.normalize();
  const n = cutFlush(sd.x * 1.1, sd.z * 1.1);
  if (n) { TOOL.stats.freed += n; TOOL.stats.cuts++; G.shake = Math.min(0.5, G.shake + 0.08); }
  return n;
}
function useCutter(dt, pulse) {
  basis();
  // a fast sweep is followed point by point, so the line has no gaps in it
  let n = 1;
  if (hadDir) { const ang = prevDir.angleTo(fwd); if (ang > 1.0) pen = null; else n = clamp(Math.ceil(ang / 0.012), 1, 28); }
  let h = null, r = 0;
  for (let i = 1; i <= n; i++) {
    const d = i === n ? fwd : v2.copy(prevDir).lerp(fwd, i / n).normalize();
    h = cast(d, 70);
    if (h) r = Math.max(r, cutSample(h, dt / n)); else pen = null;
  }
  prevDir.copy(fwd); hadDir = true;
  TOOL.beam = 1;
  end.copy(G.camera.position).addScaledVector(fwd, h ? h.t : 70);
  lastHit = h;
  cutT -= dt;
  if (h && G.fx && (cutT <= 0 || pulse)) {
    cutT = 0.05;
    G.fx.sparks(h.x + h.n.x * 0.05, h.y + h.n.y * 0.05, h.z + h.n.z * 0.05, r === 2 ? 7 : r ? 3 : 1, h.n.x, h.n.y, h.n.z);
    if (r) G.fx.light(h.x + h.n.x * 0.3, h.y + h.n.y * 0.3, h.z + h.n.z * 0.3, 9, 0.12);
  }
  flushT += dt;
  if (cutPending && (pulse || flushT >= 0.09)) cutSettle();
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
// Picks up what it is pointed at (a car, a lamp post, a bench, a slab of rubble) and holds it out in front; fire
// again, or let go of a held trigger, and it is slung where the gun points. What a slung mass does when it lands
// goes by its weight and speed.
const aliveObj = (o) => (o.kind === 'seg' ? segBody(o.id) === o.body : o.kind === 'prop' ? propsApi.list[o.id].body === o.body && propsApi.list[o.id].st === 1 : !!vehicles.list[o.id].body && !vehicles.list[o.id].gone);
let gravHold = -1;
function release(throwIt) {
  const hd = TOOL.held;
  if (!hd) return;
  TOOL.held = null; setHeld(-1);
  if (!aliveObj(hd)) return;
  if (throwIt) {
    basis();
    const m = hd.body.mass(), sp = hd.kind === 'veh' ? 42 : hd.kind === 'prop' ? 44 : clamp(48 - m * 9, 32, 48);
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
const GRAB_R = 36;
function tryGrab() {
  basis();
  const h = cast(fwd, GRAB_R);
  let got = null;
  const veh = (i) => { const body = vehicles.take(i); if (body) got = { kind: 'veh', id: i, body, size: 3.2 }; };
  const prop = (i) => { const body = propsApi.take(i); if (body) got = { kind: 'prop', id: i, body, size: propsApi.size(i) }; };
  const seg = (id) => { const p = id * 3, big = Math.max(sSize[p], sSize[p + 1], sSize[p + 2]); if (big <= 6) { const body = grabSeg(id); if (body) got = { kind: 'seg', id, body, size: big }; } };
  if (h) {
    const c = h.code;
    if (c !== undefined && c >= CODE_PROP) prop(c - CODE_PROP);
    else if (c !== undefined && c >= CODE_VEH) veh(c - CODE_VEH);
    else if (isSeg(c) && sState[c] !== ST.STATIC) seg(c);
  }
  if (!got) {
    // nothing squarely under the sight: take whatever loose thing lies nearest the line of aim, nearer things first
    const cam = G.camera.position, tmax = h ? h.t + 2.5 : GRAB_R;
    let best = 1e9, bk = '', bi = -1;
    const tryAt = (kind, i, x, y, z, r) => {
      const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z, t = dx * fwd.x + dy * fwd.y + dz * fwd.z;
      if (t < 1.2 || t > tmax + r) return;
      const off = Math.hypot(dx - fwd.x * t, dy - fwd.y * t, dz - fwd.z * t);
      if (off > r + 0.6 + t * 0.07) return;
      const sc = off * 3 + t * 0.25;
      if (sc < best) { best = sc; bk = kind; bi = i; }
    };
    for (const v of vehicles.list) if (!v.gone) tryAt('veh', v.i, v.x, v.y, v.z, 1.6);
    for (let i = 0; i < propsApi.list.length; i++) { const q = propsApi.list[i]; if (q.st !== 2 && q.kind !== 2) tryAt('prop', i, q.x, q.y, q.z, 0.5); }
    if (bk === 'veh') veh(bi); else if (bk === 'prop') prop(bi);
    if (!got && h) { const id = nearestLoose(h.x, h.y, h.z, 3); if (id >= 0) seg(id); }
  }
  if (!got) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  TOOL.held = got; if (got.kind === 'seg') setHeld(got.id);
  TOOL.stats.grabs++; gravHold = 0;
  if (G.audio) G.audio.beep(520, 0.1, 0.05);
  return true;
}
function carry(dt) {
  const hd = TOOL.held;
  if (!hd) return;
  const alive = aliveObj(hd);
  if (!alive || W.cur !== GRAV) { if (alive) release(false); else { TOOL.held = null; setHeld(-1); } return; }
  basis();
  const cam = G.camera.position, d = hd.kind === 'veh' ? 7 : hd.kind === 'prop' ? 3.2 + hd.size * 0.35 : 2.3 + hd.size * 0.75;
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
    const alive = aliveObj(o);
    let hit = false, x = 0, y = 0, z = 0, dx = 0, dy = 0, dz = 0, k = 1, go = false;
    if (alive) {
      const v = o.body.linvel(), sp = Math.hypot(v.x, v.y, v.z), t = o.body.translation();
      if (sp > 9 && (o.kind === 'veh' || o.size > 1.4) && G.props) G.props.knock(t.x + v.x * 0.03, t.y, t.z + v.z * 0.03, o.kind === 'veh' ? 3.0 : o.size * 0.7 + 0.4, v.x, v.y, v.z);
      // an impact is a sudden change of velocity, head-on or glancing: what it does goes by how much was lost
      const ax = v.x - (o.vx || 0), ay = v.y - (o.vy || 0), az = v.z - (o.vz || 0), dv = o.vx === undefined ? 0 : Math.hypot(ax, ay, az);
      if (o.prev > 11 && dv > Math.max(5, o.prev * 0.2)) {
        hit = true; x = t.x; y = t.y; z = t.z; dx = -ax / dv; dy = -ay / dv; dz = -az / dv;
        k = clamp((dv / o.prev) * 1.3, o.kind === 'veh' ? 0.6 : 0.3, 1);   // a car is a ton and a half however it lands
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
let gateSeq = 0;
function placeGate(k) {
  // a gate opens on something that will stay put: the shot goes on past cars, street furniture and loose rubble
  basis();
  let h = null, c;
  for (let from = 0, i = 0; i < 6; i++) {
    h = cast(fwd, 260, from);
    if (!h) break;
    c = h.code;
    if (!((c !== undefined && c >= CODE_VEH) || (isSeg(c) && sState[c] !== ST.STATIC))) break;
    from = h.t + 0.5; h = null;
  }
  if (!h) { if (G.audio) G.audio.beep(140, 0.09, 0.05); return false; }
  const n = new THREE.Vector3(h.n.x, h.n.y, h.n.z).normalize();
  const flat = Math.abs(n.y) > 0.7;
  let u, v;
  if (flat) { u = new THREE.Vector3(right.x, 0, right.z).normalize(); v = new THREE.Vector3().crossVectors(n, u).normalize(); u.crossVectors(v, n).normalize(); }
  else { n.y = 0; n.normalize(); v = new THREE.Vector3(0, 1, 0); u = new THREE.Vector3().crossVectors(v, n).normalize(); }
  const hw = flat ? 1.45 : 1.25, hh = flat ? 1.45 : 1.45;
  // the drawn road and pavement stand a little above the ground the ray finds: a gate laid on them clears both
  const p = new THREE.Vector3(h.x, h.y, h.z).addScaledVector(n, flat && n.y > 0 && !isSeg(c) ? 0.24 : 0.1);
  if (!flat) {
    // stand it on the floor if there is one close below
    const R = G.RAPIER, o = { x: p.x + n.x * 0.45, y: p.y, z: p.z + n.z * 0.45 };
    const f = G.world.castRay(new R.Ray(o, { x: 0, y: -1, z: 0 }), hh + 1.2, true, undefined, GRP_RAY);
    if (f) p.y += Math.max(0, hh + 0.04 - f.timeOfImpact);
  }
  const g = { p, n, u, v, hw, hh, flat, host: isSeg(c) ? segRoot(c) : -1, born: G.time, seq: ++gateSeq };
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
// A rigid body (a car, a lamp post) carried from gate a to gate b: place, heading, speed and spin all turn with it.
const mA = new THREE.Matrix4(), mB = new THREE.Matrix4(), qRel = new THREE.Quaternion(), qB = new THREE.Quaternion(), wv = new THREE.Vector3();
function gateBody(body, a, b, reach, out) {
  const t = body.translation();
  pp.set(t.x, t.y, t.z); v2.subVectors(pp, a.p);
  const dn = v2.dot(a.n);
  if (dn < -0.3 || dn > reach || Math.abs(v2.dot(a.u)) > a.hw + 0.3 || Math.abs(v2.dot(a.v)) > a.hh + 0.6) return false;
  const lv = body.linvel();
  pv.set(lv.x, lv.y, lv.z);
  if (pv.dot(a.n) > -1.2) return false;
  carryOver(a, b, pp, pv, out);
  mA.makeBasis(a.u, a.v, a.n); mB.makeBasis(v3.copy(b.u).negate(), b.v, wv.copy(b.n).negate());
  qRel.setFromRotationMatrix(mB.multiply(mA.transpose()));
  const r = body.rotation(), w = body.angvel();
  qB.set(r.x, r.y, r.z, r.w).premultiply(qRel);
  wv.set(w.x, w.y, w.z).applyQuaternion(qRel);
  if (!b.flat) pp.y = Math.max(pp.y, b.p.y - b.hh + 0.9);
  body.setTranslation(pp, true); body.setRotation(qB, true); body.setLinvel(pv, true); body.setAngvel(wv, true);
  return true;
}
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
  // cars and street furniture that are on the move
  for (const v of vehicles.list) {
    if (!v.body || v.gone || v.body.isSleeping() || (TOOL.held && TOOL.held.body === v.body) || (v.gateT || 0) > G.time) continue;
    for (let k = 0; k < 2; k++) if (gateBody(v.body, k ? a1 : a0, k ? a0 : a1, 3.2, 3.0)) { v.gateT = G.time + 0.4; TOOL.stats.cars++; G.activate(pp.x, pp.z, 40, true); if (G.audio) G.audio.gate(2); for (const o of TOOL.thrown) if (o.body === v.body) { o.vx = pv.x; o.vy = pv.y; o.vz = pv.z; } break; }
  }
  for (const q of propsApi.list) {
    if (q.st !== 1 || !q.body || q.body.isSleeping() || (TOOL.held && TOOL.held.body === q.body) || (q.gateT || 0) > G.time) continue;
    for (let k = 0; k < 2; k++) if (gateBody(q.body, k ? a1 : a0, k ? a0 : a1, 1.6, 1.4)) { q.gateT = G.time + 0.4; TOOL.stats.debris++; for (const o of TOOL.thrown) if (o.body === q.body) { o.vx = pv.x; o.vy = pv.y; o.vz = pv.z; } break; }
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
// The view through each gate: the scene drawn again from where the eye would be if it stood behind the other
// gate, cut off at that gate's own surface. Small targets, and only for a gate that is in front of the camera.
const gateRT = [null, null], gateCam = new THREE.PerspectiveCamera(), mT = new THREE.Matrix4(), cPlane = new THREE.Plane(), cP4 = new THREE.Vector4(), cQ = new THREE.Vector4(), fr = new THREE.Frustum(), sph = new THREE.Sphere();
export function renderGates(renderer, sc, camera, before) {
  const [g0, g1] = TOOL.gates;
  const on = g0 && g1 && G.gateView !== false;
  TOOL.seen = 0;
  for (let k = 0; k < 2; k++) if (gateMat[k]) gateMat[k].uniforms.uSee.value = 0;
  if (!on) return;
  renderer.getDrawingBufferSize(v2);
  const sc0 = G.gateScale || 0.5, w = Math.max(64, Math.round(v2.x * sc0)), h = Math.max(64, Math.round(v2.y * sc0));
  fr.setFromProjectionMatrix(mT.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const see = [0, 0];
  gateMeshes[0].visible = gateMeshes[1].visible = false;
  for (let k = 0; k < 2; k++) {
    const a = k ? g1 : g0, b = k ? g0 : g1;
    v1.subVectors(camera.position, a.p);
    const d = v1.length();
    sph.center.copy(a.p); sph.radius = Math.max(a.hw, a.hh);
    if (v1.dot(a.n) < 0.03 || d > 90 || !fr.intersectsSphere(sph)) continue;
    if (!gateRT[k] || gateRT[k].width !== w || gateRT[k].height !== h) {
      if (gateRT[k]) gateRT[k].dispose();
      gateRT[k] = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: true, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    }
    // the eye, carried through the pair
    mA.makeBasis(a.u, a.v, a.n).setPosition(a.p).invert();
    mB.makeBasis(v3.copy(b.u).negate(), b.v, wv.copy(b.n).negate()).setPosition(b.p);
    gateCam.matrixAutoUpdate = false;
    gateCam.matrixWorld.multiplyMatrices(mB, mA).multiply(camera.matrixWorld);
    gateCam.matrixWorldInverse.copy(gateCam.matrixWorld).invert();
    gateCam.matrix.copy(gateCam.matrixWorld);
    gateCam.matrix.decompose(gateCam.position, gateCam.quaternion, gateCam.scale);
    gateCam.near = camera.near; gateCam.far = camera.far; gateCam.fov = camera.fov; gateCam.aspect = camera.aspect;
    gateCam.projectionMatrix.copy(camera.projectionMatrix);
    // nothing nearer than the far gate's own face is drawn (an oblique near plane)
    cPlane.setFromNormalAndCoplanarPoint(b.n, v3.copy(b.p).addScaledVector(b.n, -0.02)).applyMatrix4(gateCam.matrixWorldInverse);
    cP4.set(cPlane.normal.x, cPlane.normal.y, cPlane.normal.z, cPlane.constant);
    const pe = gateCam.projectionMatrix.elements;
    cQ.x = (Math.sign(cP4.x) + pe[8]) / pe[0]; cQ.y = (Math.sign(cP4.y) + pe[9]) / pe[5]; cQ.z = -1; cQ.w = (1 + pe[10]) / pe[14];
    cP4.multiplyScalar(2 / cP4.dot(cQ));
    if (!G.gateNoClip) { pe[2] = cP4.x; pe[6] = cP4.y; pe[10] = cP4.z + 1; pe[14] = cP4.w; }
    gateCam.projectionMatrixInverse.copy(gateCam.projectionMatrix).invert();
    if (before) before(gateCam);
    const rt0 = renderer.getRenderTarget(), sm = renderer.shadowMap.autoUpdate, ac = renderer.autoClear;
    renderer.shadowMap.autoUpdate = false; renderer.autoClear = true;
    renderer.setRenderTarget(gateRT[k]);
    renderer.render(sc, gateCam);
    renderer.setRenderTarget(rt0);
    renderer.shadowMap.autoUpdate = sm; renderer.autoClear = ac;
    see[k] = 1; TOOL.seen++;
  }
  gateMeshes[0].visible = gateMeshes[1].visible = true;
  for (let k = 0; k < 2; k++) { gateMat[k].uniforms.tView.value = see[k] ? gateRT[k].texture : null; gateMat[k].uniforms.uSee.value = see[k]; }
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
  else if (cur === GATE) {
    // the first shot opens one gate, the next shot the other; after that each shot moves the older of the two
    const [a, b] = TOOL.gates;
    return placeGate(!a ? 0 : !b ? 1 : a.seq < b.seq ? 0 : 1);
  }
  return true;
}
export function toolAlt(cur) {
  if (cur === GRAV) release(false);
  else if (cur === GATE) {
    // alt-fire moves the gate that was placed last, leaving the other where it is
    const [a, b] = TOOL.gates;
    placeGate(!a ? 0 : !b ? 1 : a.seq > b.seq ? 0 : 1);
  }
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
  else { dwell = 0; if (using && W.cur === GRAV) {
      if (input.firePressed) toolFire(GRAV); if (input.altPressed) toolAlt(GRAV);
      // a trigger held down while the thing is carried slings it when it is let go
      if (TOOL.held && gravHold >= 0) { if (input.fire) gravHold += real; else { if (gravHold > 0.4) release(true); gravHold = -1; } }
    } else if (using && W.cur === GATE) { if (input.firePressed) toolFire(GATE); if (input.altPressed) toolAlt(GATE); } }
  if (TOOL.beam < 0.05 && (pen || hadDir || cutPending)) { pen = null; hadDir = false; barId = -1; if (cutPending) { basis(); cutSettle(); } }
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
  for (let i = 0; i < HOT_N; i++) {
    const o = hot[i], m = hotMesh[i];
    if (!o) { m.visible = false; continue; }
    o.t -= real * 0.8;
    if (o.t <= 0) { hot.splice(i, 1); i--; continue; }
    stretch(m, o.a, o.b, 0.012 + 0.03 * o.t * o.t);
  }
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
    uniforms: { uT: { value: 0 }, uOpen: { value: 0.35 }, uCol: { value: new THREE.Color(col[0], col[1], col[2]) }, tView: { value: null }, uSee: { value: 0 } },
    transparent: true, depthWrite: true, side: THREE.DoubleSide,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    vertexShader: 'varying vec2 vU; varying vec4 vC; void main(){ vU=position.xy; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); vC=gl_Position; }',
    fragmentShader: /* glsl */ `
      varying vec2 vU; varying vec4 vC; uniform float uT, uOpen, uSee; uniform vec3 uCol; uniform sampler2D tView;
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
        // with both gates open the doorway shows what lies beyond the other one, behind a thin shimmer of its own colour
        float see=uSee*(1.-frame)*step(0.,float(gl_FrontFacing)-0.5);
        if(see>0.){
          vec2 sv=vC.xy/vC.w*0.5+0.5;
          sv+=0.0006*vec2(sin(vU.y*9.+uT*2.2),cos(vU.x*9.+uT*1.8));
          vec3 far=texture2D(tView,clamp(sv,0.001,0.999)).rgb;
          // the frame keeps its light and the edge a breath of its colour; the bands and the veil give way to the view
          c=uCol*(frame*2.6+(bands*0.9*scan+veil)*(1.-see)+0.22*smoothstep(0.6,1.,d)*see)*fl+far*see;
        }
        gl_FragColor=vec4(c,see);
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
  { const hm = glow(7, 2.2, 0.5, 0.8); for (let i = 0; i < HOT_N; i++) hotMesh.push(add(bar, hm)); }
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
