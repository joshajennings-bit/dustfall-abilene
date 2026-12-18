// Street furniture and vehicles: all GPU-instanced, all procedural geometry.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { G, CODE_VEH, CODE_PROP, GRP_WORLD, GRP_VEH, GRP_DEBRIS } from './ctx.js';
import { rng, pointInPoly } from './util.js';
import { city, onRoad, onRail, insideBuilding, nearIntersection, inContext, inPark } from './city.js';
import { makeVehicleMaterial, makeContactShadowMaterial, makeFoliageMaterial } from './materials.js';
import { treeGeo } from './trees.js';
import { fallingHeavy, scrap } from './segs.js';
import { sedanGeo, suvGeo, bigSuvGeo, vanGeo, hatchGeo, jeepGeo, coupeGeo, midSuvGeo } from './cars.js';
import { pickupGeo, pickupSGeo, pickupTGeo } from './trucks.js';

const rnd = Math.random;
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
// ------------------------------------------------------------------------------------------------
// vehicles
// ------------------------------------------------------------------------------------------------
// collision boxes: saloon, crew-cab pickup, compact crossover, full-size SUV, cargo van, hatchback
const VT = [
  { hx: 0.92, hy: 0.70, hz: 2.44, cy: 0.72 },
  { hx: 1.01, hy: 0.96, hz: 2.94, cy: 0.98 },
  { hx: 0.93, hy: 0.83, hz: 2.30, cy: 0.85 },
  { hx: 1.03, hy: 0.95, hz: 2.67, cy: 0.97 },
  { hx: 1.01, hy: 1.02, hz: 2.79, cy: 1.04 },
  { hx: 0.89, hy: 0.71, hz: 2.14, cy: 0.73 },
  // a second and third make of pickup, the upright off-roader, the fastback coupe, the three-row SUV
  { hx: 1.02, hy: 0.94, hz: 2.94, cy: 0.96 },
  { hx: 1.02, hy: 0.97, hz: 2.96, cy: 0.99 },
  { hx: 0.95, hy: 0.92, hz: 2.26, cy: 0.94 },
  { hx: 0.95, hy: 0.68, hz: 2.40, cy: 0.70 },
  { hx: 0.99, hy: 0.87, hz: 2.52, cy: 0.89 },
];
const PAINT = [[0.74, 0.74, 0.72], [0.68, 0.69, 0.68], [0.62, 0.64, 0.66], [0.50, 0.52, 0.54], [0.24, 0.25, 0.27], [0.05, 0.05, 0.06], [0.05, 0.05, 0.06], [0.50, 0.06, 0.06], [0.08, 0.17, 0.36], [0.30, 0.38, 0.46], [0.16, 0.22, 0.19], [0.56, 0.50, 0.42]];
const list = [];
let crushT = 0;
const meshes = [];
const tq = new THREE.Quaternion(), tp = new THREE.Vector3(), ts = new THREE.Vector3(1, 1, 1), tm = new THREE.Matrix4(), to = new THREE.Vector3();

function vehMatrix(v) {
  to.set(0, -VT[v.type].cy, 0).applyQuaternion(v.q);
  tp.set(v.x + to.x, v.y + to.y, v.z + to.z);
  tm.compose(tp, v.q, ts).toArray(v.mat);
}
function vehAttr() {}   // damage state lives on the vehicle; cullVehicles packs it for whatever is drawn this frame

// Cars are drawn from per-frame instance lists: only the ones whose body or shadow can be on screen, the near ones
// with the full model and the rest with the light one.
const FAR = 45;
const UP = new THREE.Vector3(0, 1, 0), tsc = new THREE.Vector3();
let under = null;
const frustum = new THREE.Frustum(), pvm = new THREE.Matrix4(), sph = new THREE.Sphere();
let cullOn = true;
export function setVehicleCulling(on) { cullOn = on; }
export function cullVehicles(camera) {
  camera.updateMatrixWorld();
  frustum.setFromProjectionMatrix(pvm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  for (const M of meshes) { M[0].count = 0; M[1].count = 0; }
  under.count = 0;
  const cp = camera.position;
  for (const v of list) {
    if (v.gone) continue;
    sph.center.set(v.x, v.y, v.z); sph.radius = 7 + v.y * 1.7;      // room for the shadow it throws
    if (cullOn && !frustum.intersectsSphere(sph)) continue;
    const dx = v.x - cp.x, dy = v.y - cp.y, dz = v.z - cp.z;
    const im = meshes[v.type][dx * dx + dy * dy + dz * dz < FAR * FAR ? 0 : 1], k = im.count++, g = im.geometry.attributes;
    im.instanceMatrix.array.set(v.mat, k * 16);
    g.aDmg.setXYZW(k, v.dmg + v.wreck, v.burn, v.seed, v.heat);
    g.aTint.setXYZ(k, v.lin[0], v.lin[1], v.lin[2]);
    // contact shadow while the car stands on its wheels
    const t = VT[v.type], q = v.q, upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    if (upY > 0.9 && Math.abs(v.y - t.cy) < 0.3) {
      tq.setFromAxisAngle(UP, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)));
      tm.compose(tp.set(v.x, v.y - t.cy + 0.03, v.z), tq, tsc.set(2 * t.hx + 0.9, 1, 2 * t.hz + 0.9));
      under.setMatrixAt(under.count++, tm);
    }
  }
  cullTrees();
  under.instanceMatrix.needsUpdate = true;
  for (const M of meshes) for (const im of M) {
    im.instanceMatrix.needsUpdate = true; im.geometry.attributes.aDmg.needsUpdate = true; im.geometry.attributes.aTint.needsUpdate = true;
  }
}
// Trees likewise: only the ones whose crown or shadow can be on screen are drawn.
const treeList = [];
function cullTrees() {
  if (!PM.tree) return;
  for (const im of PM.tree) im.count = 0;
  for (const p of treeList) {
    if (p.st === 2) continue;
    sph.center.set(p.x, p.y, p.z); sph.radius = 5.5 * p.s + 13;
    if (cullOn && !frustum.intersectsSphere(sph)) continue;
    const im = PM.tree[p.tv], k = im.count++;
    im.instanceMatrix.array.set(p.mat, k * 16);
    im.instanceColor.array.set(p.tint, k * 3);
  }
  for (const im of PM.tree) { im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; }
}
function vehFixed(v) {
  const t = VT[v.type];
  const col = G.world.createCollider(
    G.RAPIER.ColliderDesc.cuboid(t.hx, t.hy, t.hz).setTranslation(v.x, v.y, v.z).setRotation({ x: v.q.x, y: v.q.y, z: v.q.z, w: v.q.w }).setCollisionGroups(GRP_VEH)
  );
  v.col = col; G.collMap.set(col.handle, CODE_VEH + v.i);
}
function vehDynamic(v) {
  if (v.body) return;
  if (v.col) { G.collMap.delete(v.col.handle); G.world.removeCollider(v.col, false); }
  const t = VT[v.type], R = G.RAPIER;
  const body = G.world.createRigidBody(
    R.RigidBodyDesc.dynamic().setTranslation(v.x, v.y, v.z).setRotation({ x: v.q.x, y: v.q.y, z: v.q.z, w: v.q.w }).setLinearDamping(0.05).setAngularDamping(0.35)
  );
  const col = G.world.createCollider(R.ColliderDesc.cuboid(t.hx, t.hy, t.hz).setDensity(0.12).setFriction(0.7).setRestitution(0.15).setCollisionGroups(GRP_VEH), body);
  v.body = body; v.col = col; G.collMap.set(col.handle, CODE_VEH + v.i);
  v.prevSp = 0;
}

// A wreck does not roll or slide like a car on its tyres: flat tyres, a dropped axle and torn sheet metal dig in.
function wreckDrag(v) {
  if (!v.body) return;
  const k = Math.min(1, Math.max(0, (v.dmg - 0.3) / 0.5));
  v.body.setLinearDamping(0.05 + 0.75 * k); v.body.setAngularDamping(0.35 + 1.0 * k);
}
// ---- what is left of a car that keeps being hit ----------------------------------------------------
// A burnt-out car is not the end of it. Every further charge tears more off the shell: bonnet and doors go first,
// then the wheels and the roof, the body settles onto the road, and in the end it is a patch of scorched scrap.
// `wreck` runs 0..1 on top of full damage; the shader removes the same parts at the same values.
const CHAR = [0, 0, 0], GREY = [0.10, 0.095, 0.09];
const WHEEL_AT = (v, k) => 0.2 + 0.15 * ((k + Math.floor(v.seed * 4)) % 4);   // k = (x>0) + 2*(z>0)
const sq = new THREE.Quaternion(), sv = new THREE.Vector3(), sqa = [0, 0, 0, 1];
function throwPart(v, lx, ly, lz, sx, sy, sz, tint, bx, by, bz, sp) {
  sv.set(lx, ly - VT[v.type].cy, lz).applyQuaternion(v.q);
  const px = v.x + sv.x, py = Math.max(v.y + sv.y, 0.15), pz = v.z + sv.z;
  let dx = px - bx, dy = py - by, dz = pz - bz; const l = Math.hypot(dx, dy, dz) || 1;
  dx /= l; dy /= l; dz /= l;
  sqa[0] = v.q.x; sqa[1] = v.q.y; sqa[2] = v.q.z; sqa[3] = v.q.w;
  return scrap(px, py, pz, sqa, sx, sy, sz, tint, dx * sp + (rnd() - 0.5) * 3, Math.abs(dy) * sp * 0.6 + 3 + rnd() * 4, dz * sp + (rnd() - 0.5) * 3, true);
}
function vehShape(v) {
  // the collision box follows the shell down as the roof goes and the body drops onto the road
  if (!v.body) return;
  const t = VT[v.type], k = Math.min(1, v.wreck), hy = t.hy * (1 - 0.55 * k * k * (3 - 2 * k));
  if (v.shapeH && Math.abs(v.shapeH - hy) < 0.08) return;
  v.shapeH = hy;
  G.collMap.delete(v.col.handle); G.world.removeCollider(v.col, true);
  const R = G.RAPIER;
  v.col = G.world.createCollider(R.ColliderDesc.cuboid(t.hx, hy, t.hz).setTranslation(0, hy - t.hy, 0).setDensity(0.12 * (0.55 + 0.45 * hy / t.hy)).setFriction(0.8).setRestitution(0.1).setCollisionGroups(GRP_VEH), v.body);
  G.collMap.set(v.col.handle, CODE_VEH + v.i);
}
function wreckMore(v, dw, bx, by, bz) {
  if (v.gone || !(dw > 0)) return;
  const t = VT[v.type], w0 = v.wreck, w1 = v.wreck = Math.min(1.2, w0 + dw);
  const cross = (a) => w0 < a && w1 >= a;
  const paint = v.lin, sp = 5 + dw * 14;
  vehDynamic(v);
  if (cross(0.12)) throwPart(v, 0, t.hy * 1.25, t.hz * 0.62, t.hx * 1.5, 0.05, t.hz * 0.5, paint, bx, by, bz, sp);                 // bonnet
  if (cross(0.22)) throwPart(v, t.hx, t.hy * 0.95, 0.35, 0.06, t.hy * 0.8, 1.0, paint, bx, by, bz, sp);                              // a front door
  if (cross(0.30)) throwPart(v, -t.hx, t.hy * 0.95, 0.35, 0.06, t.hy * 0.8, 1.0, paint, bx, by, bz, sp);
  if (cross(0.42)) throwPart(v, 0, t.hy * 1.1, -t.hz * 0.97, t.hx * 1.6, t.hy * 0.6, 0.06, paint, bx, by, bz, sp);                   // boot lid or tailgate
  if (cross(0.50)) throwPart(v, (rnd() < 0.5 ? -1 : 1) * t.hx, t.hy * 0.95, -0.65, 0.06, t.hy * 0.8, 0.9, paint, bx, by, bz, sp);    // a rear door
  if (cross(0.62)) throwPart(v, 0, t.hy * 2, -0.1, t.hx * 1.4, 0.05, 1.3, paint, bx, by, bz, sp);                                    // the roof skin
  for (let k = 0; k < 4; k++) if (cross(WHEEL_AT(v, k))) {
    const r = t.hy < 0.8 ? 0.33 : 0.4;
    throwPart(v, (k & 1 ? 1 : -1) * (t.hx - 0.1), r, (k & 2 ? 1 : -1) * t.hz * 0.6, 0.24, r * 1.7, r * 1.7, CHAR, bx, by, bz, sp * 0.8);
  }
  // torn metal and a fresh flare-up with every hit
  const n = Math.round(2 + dw * 14);
  for (let i = 0; i < n; i++) {
    const a = rnd() * 6.283, o = 2 + rnd() * 6;
    scrap(v.x + Math.cos(a) * 0.6, v.y + rnd() * 0.5, v.z + Math.sin(a) * 0.6, null, 0.12 + rnd() * 0.4, 0.03 + rnd() * 0.04, 0.1 + rnd() * 0.3, rnd() < 0.5 ? paint : GREY, Math.cos(a) * o, 3 + rnd() * 7, Math.sin(a) * o, false);
  }
  v.after = Math.max(v.after, 4 + dw * 14); v.heat = 1;
  if (G.fx) { G.fx.pebbles(v.x, v.y + 0.3, v.z, 8, 7, [0.25, 0.24, 0.23]); G.fx.smoke(v.x, v.y + 0.8, v.z, 1.4, true); }
  if (w1 >= 1) return obliterate(v, bx, by, bz);
  vehShape(v); wreckDrag(v);
}
// nothing left to call a car: the floor pan, the engine, an axle or two and torn panels strewn over a burnt patch
function obliterate(v, bx, by, bz) {
  const t = VT[v.type], paint = v.lin, grey = [0.10, 0.095, 0.09];
  for (let k = 0; k < 4; k++) if (v.wreck - 0.21 < WHEEL_AT(v, k) || rnd() < 0.3) throwPart(v, (k & 1 ? 1 : -1) * (t.hx - 0.1), 0.35, (k & 2 ? 1 : -1) * t.hz * 0.6, 0.24, 0.62, 0.62, CHAR, bx, by, bz, 7);
  throwPart(v, 0, 0.35, -0.3, t.hx * 1.3, 0.10, t.hz * 0.7, grey, bx, by - 2, bz, 2);        // floor pan
  throwPart(v, 0, 0.55, t.hz * 0.6, 0.62, 0.5, 0.7, grey, bx, by - 1, bz, 3);                 // engine
  throwPart(v, 0, 0.4, -t.hz * 0.6, t.hx * 1.7, 0.13, 0.13, grey, bx, by, bz, 5);             // rear axle
  for (let i = 0; i < 9; i++) throwPart(v, (rnd() - 0.5) * 2 * t.hx, 0.4 + rnd() * t.hy, (rnd() - 0.5) * 2 * t.hz, 0.3 + rnd() * 0.8, 0.04 + rnd() * 0.03, 0.3 + rnd() * 0.7, rnd() < 0.6 ? paint : grey, bx, by, bz, 6 + rnd() * 7);
  for (let i = 0; i < 16; i++) {
    const a = rnd() * 6.283, o = 3 + rnd() * 9;
    scrap(v.x + Math.cos(a) * 0.8, v.y + rnd() * 0.6, v.z + Math.sin(a) * 0.8, null, 0.1 + rnd() * 0.35, 0.03 + rnd() * 0.05, 0.08 + rnd() * 0.3, rnd() < 0.4 ? paint : grey, Math.cos(a) * o, 4 + rnd() * 9, Math.sin(a) * o, false);
  }
  if (G.fx) {
    for (let i = 0; i < 6; i++) G.fx.fire(v.x + (rnd() - 0.5) * 2, v.y + 0.3 + rnd() * 0.6, v.z + (rnd() - 0.5) * 2.4, 0.9 + rnd() * 0.8);
    G.fx.smoke(v.x, v.y + 1, v.z, 2, true); G.fx.dust(v.x, v.y + 0.4, v.z, 2.2, 0.9);
  }
  if (G.audio) G.audio.masonry(v.x, v.y, v.z, 1.2);
  v.gone = true; v.after = 0; v.heat = 0; v.fuse = -1;
  if (v.col) G.collMap.delete(v.col.handle);
  if (v.body) G.world.removeRigidBody(v.body); else if (v.col) G.world.removeCollider(v.col, false);
  v.body = null; v.col = null;
}
const tipV = new THREE.Vector3();
export function buildVehicles(scene, spawn) {
  const R = rng(1957);
  const spots = [];
  const free = (x, z) => {
    for (let i = 0; i < spots.length; i += 2) if (Math.abs(spots[i] - x) < 3.2 && Math.abs(spots[i + 1] - z) < 3.2) return false;
    return true;
  };
  const cand = [];
  for (const r of city.streets) {
    if (r.w < 10) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 12) continue;
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L;
      // one car per marked kerb bay (the ticks sit at 4, 10.4, ... so bay centres are 3.2 further on); busier downtown
      for (let t = 7.2; t < L - 5; t += 6.4) for (const side of [-1, 1]) {
        const o = r.w / 2 - 1.4;
        const x = a[0] + ex * t - ez * side * o, z = a[1] + ez * t + ex * side * o;
        if (R() > (Math.hypot(x, z) < 230 ? 0.52 : 0.3)) continue;
        if (Math.hypot(x, z) > 400) continue;
        if (nearIntersection(x, z, 17) || onRail(x, z, 6) || insideBuilding(x, z, 1.5)) continue;
        if (spawn && Math.hypot(x - spawn.x, z - spawn.z) < 16) continue;   // keep the first view of the street clear
        cand.push([x, z, Math.atan2(ex, ez) + (side > 0 ? Math.PI : 0) + (R() - 0.5) * 0.06]);
      }
    }
  }
  for (const p of city.parking || []) {
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const q of p.pts) { minx = Math.min(minx, q[0]); maxx = Math.max(maxx, q[0]); minz = Math.min(minz, q[1]); maxz = Math.max(maxz, q[1]); }
    const alongX = maxx - minx > maxz - minz;
    for (let x = minx + 2.2; x < maxx - 2; x += alongX ? 2.9 : 6.5) for (let z = minz + 2.2; z < maxz - 2; z += alongX ? 6.5 : 2.9) {
      if (R() > (Math.hypot(x, z) < 230 ? 0.42 : 0.3)) continue;
      if (Math.hypot(x, z) > 400) continue;
      if (!pointInPoly(x, z, p.pts) || insideBuilding(x, z, 3) || onRoad(x, z, 1) || onRail(x, z, 5)) continue;
      cand.push([x, z, (alongX ? 0 : Math.PI / 2) + (R() < 0.5 ? Math.PI : 0) + (R() - 0.5) * 0.08]);
    }
  }
  // deterministic shuffle + cap
  for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
  // downtown fills first; whatever is left of the budget thins out towards the edge of town
  const core = cand.filter((c) => Math.hypot(c[0], c[1]) < 240), rest = cand.filter((c) => Math.hypot(c[0], c[1]) >= 240);
  for (const c of core.concat(rest)) {
    if (list.length >= 240) break;
    if (!free(c[0], c[1])) continue;
    spots.push(c[0], c[1]);
    // a Texas kerb: pickups first, then crossovers and saloons, a few big SUVs, work vans and small hatchbacks
    // three makes of pickup, then SUVs of four kinds, then the cars
    const tr = R(), t2 = (tr * 977) % 1;
    const type = tr < 0.31 ? (t2 < 0.10 ? 4 : t2 < 0.46 ? 1 : t2 < 0.76 ? 6 : 7) : tr < 0.70 ? (t2 < 0.22 ? 3 : t2 < 0.46 ? 10 : t2 < 0.62 ? 8 : 2) : (t2 < 0.22 ? 5 : t2 < 0.40 ? 9 : 0);
    const v = { i: list.length, type, x: c[0], y: VT[type].cy, z: c[1], q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c[2]), dmg: 0, burn: 0, heat: 0, seed: R(), fuse: -1, exploded: false, after: 0, wreck: 0, wst: 0, pend: 0, gone: false, col: null, body: null, idx: 0, tint: PAINT[Math.floor(R() * (type === 4 ? 3 : PAINT.length))] };
    list.push(v);
  }
  const mat = makeVehicleMaterial();
  for (const v of list) { const c = srgb(...v.tint); v.lin = [c.r, c.g, c.b]; v.mat = new Float32Array(16); }
  const ug = new THREE.PlaneGeometry(1, 1); ug.rotateX(-Math.PI / 2);
  under = new THREE.InstancedMesh(ug, makeContactShadowMaterial(), Math.max(list.length, 1));
  under.count = 0; under.frustumCulled = false; under.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(under);
  [sedanGeo, pickupGeo, suvGeo, bigSuvGeo, vanGeo, hatchGeo, pickupSGeo, pickupTGeo, jeepGeo, coupeGeo, midSuvGeo].forEach((make, type) => {
    const n = Math.max(list.filter((v) => v.type === type).length, 1);
    meshes[type] = [false, true].map((far) => {
      const geo = make(far);
      geo.setAttribute('aDmg', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
      // the measurements the paint shader needs to place lamps, grille and door seams (same for every car of a model)
      for (const k of ['A', 'B', 'C', 'D']) {
        const d = new Float32Array(n * 4);
        for (let q = 0; q < n; q++) d.set(geo.userData.dims[k], q * 4);
        geo.setAttribute('aDim' + k, new THREE.InstancedBufferAttribute(d, 4));
      }
      const im = new THREE.InstancedMesh(geo, mat, n);
      im.count = 0;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      scene.add(im);
      return im;
    });
  });
  for (const v of list) { vehMatrix(v); vehAttr(v); vehFixed(v); }
  G.vehicles = vehicles;
}

export const vehicles = {
  list,
  // What a charge does to a parked car depends on its size (B, the breach radius) far more than on how far the
  // bang carries: a rocket wrecks the car it hits, shoves it a metre or two and sets it alight; it dents and
  // unglazes the ones parked either side and leaves the rest of the street alone. Only a satchel charge has the
  // push to roll one over.
  blast(x, y, z, R, P, B, skip) {
    if (!(B > 0)) B = R * 0.1;
    const Rr = R * 0.9;
    for (const v of list) {
      if (v === skip) continue;
      const dx = v.x - x, dy = v.y - y, dz = v.z - z;
      const d = Math.max(Math.hypot(dx, dy, dz) - 1.2, 0);
      if (d > Rr) continue;
      if (v.gone) continue;
      const f = 1 - d / Rr, e = f * f * B * 0.8;
      if (v.exploded) wreckMore(v, e * 0.55, x, y, z);
      else {
        // more than the car can take in one go: it goes up at once, and the rest of the charge goes into the wreck
        const over = v.dmg + e - 1.25;
        if (over > 0) { v.fuse = Math.min(v.fuse < 0 ? 1 : v.fuse, 0.05 + rnd() * 0.12); v.pend = Math.max(v.pend, over * 0.9); v.pb = [x, y, z]; }
        v.dmg = Math.min(1, v.dmg + e);
      }
      if (v.gone) continue;
      // charges that go off together do not each give the car their whole shove: the nearest one sets it
      let kick = B * 3.4 * f * f * f;   // m/s
      if (v.kickT !== G.time) { v.kickT = G.time; v.kickV = 0; }
      const had = v.kickV;
      v.kickV = Math.max(had, kick);
      kick = kick > had ? kick - had * 0.85 : kick * 0.15;
      if (kick > 0.8) {
        vehDynamic(v);
        wreckDrag(v);
        const l = Math.hypot(dx, dy, dz) || 1;
        const sp = kick * v.body.mass();
        v.body.applyImpulse({ x: (dx / l) * sp, y: (Math.max(dy / l, 0) + 0.35) * sp, z: (dz / l) * sp }, true);
        const tw = sp * 0.55;
        v.body.applyTorqueImpulse({ x: (rnd() - 0.5) * tw, y: (rnd() - 0.5) * tw, z: (rnd() - 0.5) * tw }, true);
      }
      if (v.dmg > 0.42 && v.fuse < 0 && !v.exploded) v.fuse = 1.4 + rnd() * 3.2;
      vehAttr(v);
    }
  },
  // a machine-gun round: holes the bodywork and the glass, and enough of them set the tank alight
  shoot(i, x, y, z, d, k) {
    const v = list[i];
    if (!v || v.gone) return;
    if (v.exploded) { wreckMore(v, 0.012 * k, x - d.x, y - d.y, z - d.z); return; }
    v.dmg = Math.min(1, v.dmg + 0.05 * k);
    if (v.body && !v.body.isSleeping()) v.body.applyImpulseAtPoint({ x: d.x * 90, y: d.y * 90, z: d.z * 90 }, { x, y, z }, true);
    if (y > v.y + 0.15 && G.fx && rnd() < 0.5) G.fx.glass(x, y, z, 0.5, 0.4, -d.x, -d.z, 0.35, 0.5, 0.55);
    if (v.dmg > 0.42 && v.fuse < 0) v.fuse = 1.4 + rnd() * 3.2;
    vehAttr(v);
  },
  update(dt) {
    // falling masonry stoves in whatever is parked under it: roof and glass first, never a fire by itself
    crushT -= dt;
    if (crushT <= 0) {
      crushT = 0.1;
      fallingHeavy((x, y, z, vol) => {
        for (const v of list) {
          if (v.gone) continue;
          const dx = v.x - x, dz = v.z - z;
          if (dx > 3 || dx < -3 || dz > 3 || dz < -3) continue;
          const t = VT[v.type];
          if (y < v.y - t.cy || y > v.y + t.cy + 0.9 || (v.crushT || 0) > G.time) continue;
          // the piece in the car's own frame
          tipV.set(-dx, 0, -dz).applyQuaternion(tq.copy(v.q).invert());
          if (Math.abs(tipV.x) > t.hx + 0.2 || Math.abs(tipV.z) > t.hz + 0.2) continue;
          if (v.exploded) { if (v.wreck < 0.6) { v.wreck = Math.min(0.6, v.wreck + Math.min(0.12, 0.03 + vol * 0.2)); vehShape(v); } }
          else v.dmg = Math.min(0.9, v.dmg + Math.min(0.3, 0.08 + vol * 0.5));
          v.crushT = G.time + 0.25;
          if (G.fx) { G.fx.glass(v.x, v.y + 0.4, v.z, 1.2, 0.5, 0, 1, 0.3, 0.5, 0.6); G.fx.dust(v.x, v.y + 0.5, v.z, 1.6, 0.8); }
          if (G.audio) G.audio.masonry(v.x, v.y, v.z, 0.8);
          wreckDrag(v); vehAttr(v);
        }
      });
    }
    for (const v of list) {
      if (v.gone) continue;
      let dirty = false;
      if (v.body) {
        if (!v.body.isSleeping()) {
          const t = v.body.translation(), r = v.body.rotation();
          v.x = t.x; v.y = t.y; v.z = t.z; v.q.set(r.x, r.y, r.z, r.w);
          G.activate(t.x, t.z, 8, true);
          vehMatrix(v);
          const lv = v.body.linvel(), sp = Math.hypot(lv.x, lv.y, lv.z);
          if (v.prevSp > 7 && sp < v.prevSp * 0.5) {
            v.dmg = Math.min(1, v.dmg + 0.18); dirty = true; wreckDrag(v);
            if (G.fx) G.fx.pebbles(v.x, v.y, v.z, 6, 5, [0.5, 0.5, 0.55]);
            if (G.audio) G.audio.masonry(v.x, v.y, v.z, 0.9);
            if (v.dmg > 0.42 && v.fuse < 0 && !v.exploded) v.fuse = 1.2 + rnd() * 3;
          }
          v.prevSp = sp;
          if (t.y < -40) { v.body.setTranslation({ x: v.x, y: 1, z: v.z }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); }
        }
      }
      // a box can balance on its end; a car cannot, so one left standing on its nose or tail is pushed over (always
      // the same way, and hard enough to carry its weight past the edge it stands on)
      if (v.body && Math.abs(tipV.set(0, 0, 1).applyQuaternion(v.q).y) > 0.72) {
        v.tip = (v.tip || 0) + dt;
        if (v.tip > 0.35) {
          const lv = v.body.linvel();
          if (Math.hypot(lv.x, lv.y, lv.z) < 1.5) {
            v.tip = 0; if (v.tipA === undefined) v.tipA = rnd() * 6.283;
            const m = v.body.mass();
            v.body.applyTorqueImpulse({ x: Math.cos(v.tipA) * m * 9, y: 0, z: Math.sin(v.tipA) * m * 9 }, true);
          }
        }
      }
      if (v.fuse >= 0 && !v.exploded) {
        v.fuse -= dt; v.burn = Math.min(1, v.burn + dt * 0.45); v.heat = 1; dirty = true;
        if (G.fx) {
          if (rnd() < dt * 26) G.fx.fire(v.x + (rnd() - 0.5) * 1.4, v.y + 0.5 + rnd() * 0.5, v.z + (rnd() - 0.5) * 1.8, 0.8 + rnd() * 0.7);
          if (rnd() < dt * 13) G.fx.smoke(v.x + (rnd() - 0.5) * 1.1, v.y + 1.1 + rnd() * 0.7, v.z + (rnd() - 0.5) * 1.6, 0.6 + rnd() * 0.8, rnd() < 0.8);
        }
        if (G.audio && rnd() < dt * 8) G.audio.fire(v.x, v.y, v.z);
        if (v.fuse <= 0) {
          v.exploded = true; v.dmg = 1; v.burn = 1; v.after = 14 + rnd() * 8;
          // the tank lets go: a fireball and a jolt that lifts the car on its springs, not a launch
          vehDynamic(v); wreckDrag(v);
          const m = v.body.mass();
          v.body.applyImpulse({ x: (rnd() - 0.5) * 1.5 * m, y: (2.2 + rnd() * 1.6) * m, z: (rnd() - 0.5) * 1.5 * m }, true);
          v.body.applyTorqueImpulse({ x: (rnd() - 0.5) * 3 * m, y: (rnd() - 0.5) * 1.5 * m, z: (rnd() - 0.5) * 3 * m }, true);
          G.explode(v.x, v.y + 0.3, v.z, 6.5, 150, { noVeh: v, B: 0.45 });
          if (v.pend > 0) { const b = v.pb || [v.x, v.y - 1, v.z]; wreckMore(v, v.pend, b[0], b[1], b[2]); v.pend = 0; }
        }
      } else if (v.after > 0) {
        v.after -= dt; v.heat = Math.min(1, v.after / 8); dirty = true;
        if (G.fx) {
          if (rnd() < dt * 12 * v.heat) G.fx.fire(v.x + (rnd() - 0.5) * 1.2, v.y + 0.4, v.z + (rnd() - 0.5) * 1.6, 0.6 + rnd() * 0.6);
          if (rnd() < dt * 11) G.fx.smoke(v.x + (rnd() - 0.5) * 1.1, v.y + 0.9 + rnd() * 0.7, v.z + (rnd() - 0.5) * 1.6, 0.7 + rnd() * 0.8, rnd() < 0.7);
        }
      }
      if (dirty) vehAttr(v);
    }
  },
  // a car picked up or thrown by the gravity gun
  take(i) { const v = list[i]; if (!v || v.gone) return null; vehDynamic(v); v.body.wakeUp(); return v.body; },
  bump(i, d) {
    const v = list[i]; if (!v || v.gone) return;
    if (v.exploded) wreckMore(v, d * 0.4, v.x, v.y - 1, v.z);
    else { v.dmg = Math.min(1, v.dmg + d); wreckDrag(v); if (v.dmg > 0.42 && v.fuse < 0) v.fuse = 1.2 + rnd() * 3; }
  },
  pose(i, outPos, outQuat) {
    const v = list[i];
    if (!v || v.gone) return false;
    outPos[0] = v.x; outPos[1] = v.y; outPos[2] = v.z;
    outQuat[0] = v.q.x; outQuat[1] = v.q.y; outQuat[2] = v.q.z; outQuat[3] = v.q.w;
    return true;
  },
};

// ------------------------------------------------------------------------------------------------
// props: vintage street lamps, string lights, traffic signals, trees
// ------------------------------------------------------------------------------------------------
const props = [];
const PM = {}; // instanced meshes
function colorize(geo, r, g, b, jitter = 0) {
  const n = geo.attributes.position.count, a = new Float32Array(n * 3);
  const c = srgb(r, g, b);
  for (let i = 0; i < n; i++) { const k = 1 + (Math.random() - 0.5) * jitter; a[i * 3] = c.r * k; a[i * 3 + 1] = c.g * k; a[i * 3 + 2] = c.b * k; }
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}
function lampGeo() {
  const pts = [[0.24, 0], [0.24, 0.14], [0.17, 0.22], [0.14, 0.55], [0.085, 0.68], [0.065, 3.55], [0.11, 3.64], [0.065, 3.74], [0.075, 3.92], [0.17, 3.97]].map((p) => new THREE.Vector2(p[0], p[1]));
  const post = colorize(new THREE.LatheGeometry(pts, 10), 0.19, 0.26, 0.23, 0.1);
  const bar = new THREE.CylinderGeometry(0.022, 0.022, 0.8, 6); bar.rotateZ(Math.PI / 2); bar.translate(0, 3.3, 0);
  const cap = new THREE.ConeGeometry(0.2, 0.22, 10); cap.translate(0, 4.62, 0);
  const fin = new THREE.SphereGeometry(0.05, 6, 5); fin.translate(0, 4.76, 0);
  return mergeGeometries([post, colorize(bar, 0.19, 0.26, 0.23), colorize(cap, 0.19, 0.26, 0.23), colorize(fin, 0.19, 0.26, 0.23)]);
}
function globeGeo() {
  const g = new THREE.SphereGeometry(0.25, 16, 12); g.scale(1, 1.22, 1);
  // frosted glass: brightest round the mantle, dimmer and warmer towards the collar and the cap
  const p = g.attributes.position, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const t = p.getY(i) / 0.305, k = 0.62 + 0.38 * Math.exp(-((t - 0.1) * (t - 0.1)) / 0.5);
    c[i * 3] = 2.3 * k; c[i * 3 + 1] = 1.8 * k * (0.9 + 0.1 * k); c[i * 3 + 2] = 1.1 * k * (0.72 + 0.28 * k);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.translate(0, 4.26, 0);
  return g;
}
// mast-arm signal: flared base, tapered pole, rising arm with two three-lens heads, a street-name blade and a
// pedestrian head. Local frame: pole at the origin, arm along +x, lenses facing -z.
const SIG_X = [3.1, 5.9], SIG_TILT = 0.045;
const sigHeadY = (x) => 5.78 + x * SIG_TILT - 0.74;
function signalGeo() {
  const gs = [], steel = [0.21, 0.22, 0.23], blk = [0.035, 0.035, 0.04], yel = [0.74, 0.56, 0.07];
  const basePts = [[0.26, 0], [0.26, 0.06], [0.2, 0.12], [0.17, 0.42], [0.135, 0.5], [0.13, 0.56]].map((q) => new THREE.Vector2(q[0], q[1]));
  gs.push(colorize(new THREE.LatheGeometry(basePts, 8), ...steel, 0.08));
  gs.push(colorize(new THREE.CylinderGeometry(0.085, 0.128, 5.7, 10).translate(0, 3.38, 0), ...steel, 0.06));
  gs.push(colorize(new THREE.SphereGeometry(0.095, 10, 6, 0, 6.2832, 0, 1.5708).translate(0, 6.22, 0), ...steel));
  const arm = new THREE.CylinderGeometry(0.048, 0.082, 6.75, 10); arm.rotateZ(-Math.PI / 2 + SIG_TILT); arm.translate(3.36, 5.78 + 3.36 * SIG_TILT, 0);
  gs.push(colorize(arm, ...steel, 0.06));
  gs.push(colorize(new THREE.CylinderGeometry(0.12, 0.12, 0.22, 10).translate(0, 5.78, 0), ...steel));          // arm collar
  for (const x of SIG_X) {
    const y = sigHeadY(x);
    gs.push(colorize(new THREE.CylinderGeometry(0.028, 0.028, 0.3, 6).translate(x, y + 0.62, 0), ...steel));       // hanger
    gs.push(colorize(new RoundedBoxGeometry(0.62, 1.36, 0.03, 2, 0.06).translate(x, y, -0.075), ...blk));         // backplate, round the front of the housing
    gs.push(colorize(new RoundedBoxGeometry(0.33, 1.08, 0.27, 2, 0.05).translate(x, y, -0.01), ...yel, 0.05));    // housing
    for (const dy of [0.34, 0, -0.34]) {
      const visor = new THREE.CylinderGeometry(0.142, 0.15, 0.24, 12, 1, true, -Math.PI * 0.72, Math.PI * 1.44);   // open underneath
      visor.rotateX(Math.PI / 2); visor.translate(x, y + dy, -0.25);
      gs.push(colorize(visor, ...blk));
    }
  }
  // street-name blade
  gs.push(colorize(new THREE.BoxGeometry(1.25, 0.3, 0.03).translate(1.55, 5.78 + 1.55 * SIG_TILT - 0.27, 0), 0.07, 0.30, 0.17));
  gs.push(colorize(new THREE.BoxGeometry(1.17, 0.035, 0.036).translate(1.55, 5.78 + 1.55 * SIG_TILT - 0.16, 0), 0.82, 0.82, 0.78));
  gs.push(colorize(new THREE.BoxGeometry(1.17, 0.035, 0.036).translate(1.55, 5.78 + 1.55 * SIG_TILT - 0.38, 0), 0.82, 0.82, 0.78));
  // pedestrian head and push-button on the pole
  gs.push(colorize(new RoundedBoxGeometry(0.36, 0.4, 0.2, 2, 0.04).translate(0.02, 2.75, -0.24), ...blk));
  gs.push(colorize(new THREE.BoxGeometry(0.06, 0.06, 0.16).translate(0, 2.75, -0.1), ...steel));
  gs.push(colorize(new THREE.BoxGeometry(0.12, 0.2, 0.07).translate(0, 1.15, -0.15), ...yel));
  return mergeGeometries(gs.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; }));
}
// the lenses: aLamp says which one (0 red, 1 amber, 2 green, 3 pedestrian hand); the instance colour's red channel
// carries which lamp of the head is lit
// Street-name blades: one canvas row per street name, two quads (front and back of the blade) per signal, and a
// per-instance row index that picks the name.
function signalNames(signals) {
  const names = [...new Set(signals.map((s) => s.name))].slice(0, 40);
  const N = Math.max(names.length, 1), RH = 64, CW = 512;
  const cv = document.createElement('canvas'); cv.width = CW; cv.height = RH * N;
  const c = cv.getContext('2d');
  c.fillStyle = '#12553a'; c.fillRect(0, 0, CW, RH * N);
  c.fillStyle = '#f1efe6'; c.textAlign = 'center'; c.textBaseline = 'middle';
  names.forEach((nm, r) => {
    const t = nm.toUpperCase().replace(/ STREET$/, ' ST').replace(/ AVENUE$/, ' AVE').replace(/ BOULEVARD$/, ' BLVD').replace(/ DRIVE$/, ' DR').replace(/ ROAD$/, ' RD');
    let px = 46; c.font = `700 ${px}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`;
    const w = c.measureText(t).width; if (w > CW - 36) { px = Math.floor((px * (CW - 36)) / w); c.font = `700 ${px}px "Arial Narrow", "Helvetica Neue", Arial, sans-serif`; }
    c.fillText(t, CW / 2, RH * r + RH / 2 + 2);
  });
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const y = 5.78 + 1.55 * SIG_TILT - 0.27;
  const f = new THREE.PlaneGeometry(1.17, 0.185).translate(1.55, y, 0.0188);
  const b = new THREE.PlaneGeometry(1.17, 0.185).rotateY(Math.PI).translate(1.55, y, -0.0188);
  const geo = mergeGeometries([f, b]);
  const rows = new Float32Array(Math.max(signals.length, 1));
  signals.forEach((s, i) => { rows[i] = N - 1 - Math.max(names.indexOf(s.name), 0); });
  geo.setAttribute('aRow', new THREE.InstancedBufferAttribute(rows, 1));
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.1 });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aRow;').replace('#include <uv_vertex>', `#include <uv_vertex>\nvMapUv=vec2(uv.x,(aRow+uv.y)*${(1 / N).toFixed(6)});`);
  };
  return [geo, mat];
}
function signalLightGeo() {
  const gs = [];
  const lens = (x, y, z, r, lamp) => {
    const c = new THREE.CircleGeometry(r, 16); c.rotateY(Math.PI); c.translate(x, y, z);
    c.setAttribute('aLamp', new THREE.Float32BufferAttribute(new Float32Array(c.attributes.position.count).fill(lamp), 1));
    gs.push(c);
  };
  for (const x of SIG_X) { const y = sigHeadY(x); lens(x, y + 0.34, -0.15, 0.118, 0); lens(x, y, -0.15, 0.118, 1); lens(x, y - 0.34, -0.15, 0.118, 2); }
  lens(0.02, 2.75, -0.345, 0.13, 3);
  return mergeGeometries(gs);
}
function signalLightMaterial() {
  const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n attribute float aLamp; varying vec3 vLamp; varying vec2 vLq;')
      .replace('#include <color_vertex>', `#include <color_vertex>
        vLq=uv*2.-1.;
        #ifdef USE_INSTANCING_COLOR
          vLamp=vec3(aLamp,instanceColor.r*2.,1.);
        #else
          vLamp=vec3(aLamp,0.,1.);
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n varying vec3 vLamp; varying vec2 vLq;')
      .replace('#include <color_fragment>', `
        {
          float lamp=floor(vLamp.x+.5), sel=floor(vLamp.y+.5);
          vec3 lc=lamp<0.5?vec3(1.0,0.08,0.04):lamp<1.5?vec3(1.0,0.55,0.04):lamp<2.5?vec3(0.03,0.95,0.42):vec3(1.0,0.38,0.05);
          float on=lamp>2.5?step(sel,0.5):step(abs(lamp-sel),0.5);              // the hand shows while the head is red
          float r=length(vLq);
          vec2 g=fract(vLq*7.)-.5;                                               // LED clusters
          float led=mix(1.,smoothstep(0.48,0.2,length(g)),smoothstep(0.012,0.004,fwidth(vLq.x)));
          vec3 offc=lc*0.035+0.012;
          diffuseColor.rgb=mix(offc*(0.7+0.3*led),lc*(1.25+0.85*led)*(1.-0.3*r*r),on);
        }`);
  };
  mat.customProgramCacheKey = () => 'siglight';
  return mat;
}
const PK = { LAMP: 0, SIGNAL: 1, TREE: 2, HYDRANT: 3, METER: 4, BIN: 5, BENCH: 6 };
// h: height, r: half width (and half depth unless rz says otherwise) of the box that stands in for it in the physics
const PDIM = [{ h: 4.8, r: 0.16 }, { h: 6.2, r: 0.14 }, { h: 4.6, r: 0.22 }, { h: 0.74, r: 0.17 }, { h: 1.42, r: 0.1 }, { h: 0.98, r: 0.27 }, { h: 0.86, r: 0.86, rz: 0.3 }];

// ---- small street furniture: each stands on y = 0 and is coloured per vertex ----
function hydrantGeo() {
  const red = [0.66, 0.11, 0.08], cap = [0.72, 0.72, 0.68];
  const body = new THREE.LatheGeometry([[0.15, 0], [0.15, 0.04], [0.105, 0.06], [0.105, 0.42], [0.13, 0.44], [0.13, 0.48], [0.105, 0.5], [0.09, 0.6], [0.05, 0.67], [0, 0.69]].map((q) => new THREE.Vector2(q[0], q[1])), 12);
  const nut = new THREE.CylinderGeometry(0.03, 0.03, 0.07, 5).translate(0, 0.71, 0);
  const side = (sx) => new THREE.CylinderGeometry(0.048, 0.048, 0.09, 8).rotateZ(Math.PI / 2).translate(sx * 0.14, 0.33, 0);
  const front = new THREE.CylinderGeometry(0.066, 0.066, 0.09, 10).rotateX(Math.PI / 2).translate(0, 0.3, 0.14);
  return mergeGeometries([colorize(body, ...red, 0.1), colorize(nut, ...cap), colorize(side(1), ...cap, 0.1), colorize(side(-1), ...cap, 0.1), colorize(front, ...cap, 0.1)]);
}
function meterGeo() {
  const steel = [0.42, 0.43, 0.44], dark = [0.13, 0.14, 0.15];
  const post = new THREE.CylinderGeometry(0.028, 0.032, 1.06, 6, 1, true).translate(0, 0.53, 0);
  const foot = new THREE.CylinderGeometry(0.06, 0.075, 0.05, 6).translate(0, 0.025, 0);
  const yoke = new THREE.BoxGeometry(0.3, 0.05, 0.06).translate(0, 1.07, 0);
  const gs = [colorize(post, ...steel, 0.08), colorize(foot, ...steel), colorize(yoke, ...steel)];
  for (const sx of [-1, 1]) {
    const head = new THREE.CapsuleGeometry(0.068, 0.15, 2, 7).scale(1, 1, 0.72).translate(sx * 0.105, 1.24, 0);
    const win = new THREE.BoxGeometry(0.085, 0.06, 0.012).translate(sx * 0.105, 1.3, 0.05);
    const slot = new THREE.BoxGeometry(0.05, 0.035, 0.012).translate(sx * 0.105, 1.2, 0.05);
    gs.push(colorize(head, ...steel, 0.06), colorize(win, 0.72, 0.74, 0.66), colorize(slot, ...dark));
  }
  return mergeGeometries(gs);
}
function binGeo() {
  const green = [0.12, 0.22, 0.17], rim = [0.2, 0.2, 0.2];
  const gs = [];
  // a ring of flat iron slats round a liner, a rolled rim and a domed hood with an opening
  const N = 12;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * 6.283;
    gs.push(colorize(new THREE.BoxGeometry(0.094, 0.74, 0.012).translate(0, 0.43, 0.255).rotateY(a), ...green, 0.12));
  }
  gs.push(colorize(new THREE.CylinderGeometry(0.235, 0.215, 0.72, 10, 1, true).translate(0, 0.43, 0), 0.07, 0.075, 0.075));
  gs.push(colorize(new THREE.TorusGeometry(0.257, 0.022, 4, 12).rotateX(Math.PI / 2).translate(0, 0.8, 0), ...rim));
  gs.push(colorize(new THREE.TorusGeometry(0.25, 0.02, 4, 12).rotateX(Math.PI / 2).translate(0, 0.07, 0), ...rim));
  gs.push(colorize(new THREE.SphereGeometry(0.255, 10, 4, 0, 6.283, 0, 1.1).scale(1, 0.62, 1).translate(0, 0.82, 0), ...green, 0.06));
  return mergeGeometries(gs.map((g) => (g.index ? g.toNonIndexed() : g)));
}
function benchGeo() {
  const iron = [0.10, 0.11, 0.11], wood = [0.42, 0.27, 0.15];
  const gs = [];
  for (const sx of [-0.78, 0.78]) {
    gs.push(colorize(new THREE.BoxGeometry(0.05, 0.44, 0.05).translate(sx, 0.22, 0.2), ...iron));
    gs.push(colorize(new THREE.BoxGeometry(0.05, 0.84, 0.05).rotateX(-0.2).translate(sx, 0.42, -0.19), ...iron));
    gs.push(colorize(new THREE.BoxGeometry(0.05, 0.04, 0.5).translate(sx, 0.42, 0), ...iron));
    gs.push(colorize(new THREE.BoxGeometry(0.05, 0.035, 0.46).translate(sx, 0.63, 0.02), ...iron));   // arm rest
  }
  for (let k = 0; k < 5; k++) gs.push(colorize(new THREE.BoxGeometry(1.66, 0.028, 0.078).translate(0, 0.455, -0.17 + k * 0.092), ...wood, 0.25));
  for (let k = 0; k < 3; k++) gs.push(colorize(new THREE.BoxGeometry(1.66, 0.085, 0.026).rotateX(-0.2).translate(0, 0.57 + k * 0.105, -0.235 - k * 0.021), ...wood, 0.25));
  return mergeGeometries(gs);
}

function propMatrix(p) {
  const d = PDIM[p.kind];
  to.set(0, (-d.h * p.s) / 2, 0).applyQuaternion(p.q);
  tp.set(p.x + to.x, p.y + to.y, p.z + to.z);
  ts.set(p.s, p.s, p.s);
  tm.compose(tp, p.q, ts);
  ts.set(1, 1, 1);
  const set = (im, zero) => { if (zero) { const e = tm.elements; const sv = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]; for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[k] = 0; im.setMatrixAt(p.idx, tm); let n = 0; for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[k] = sv[n++]; } else im.setMatrixAt(p.idx, tm); im.instanceMatrix.needsUpdate = true; };
  if (p.kind === PK.LAMP) { set(PM.lamp, p.st === 2); set(PM.globe, p.st !== 0); }
  else if (p.kind === PK.SIGNAL) { set(PM.signal, p.st === 2); set(PM.sigLight, p.st !== 0); set(PM.sigName, p.st === 2); }
  else if (p.kind >= PK.HYDRANT) set(PM.small[p.kind - PK.HYDRANT], p.st === 2);
  else tm.toArray(p.mat);                                  // trees are packed per frame by cullTrees
}

let strandsOf = null, bulbMesh = null, wireGeo = null, strandList = [];
export function buildProps(scene) {
  const R = rng(909);
  const lamps = [], signals = [], trees = [];
  const okSpot = (x, z, m) => !insideBuilding(x, z, m) && !onRoad(x, z, 0.3) && !onRail(x, z, 3.5) && !inContext(x, z, m);
  // street lamps
  const festive = (r) => /cypress|pine|cedar/i.test(r.name);
  const pairs = [];
  for (const r of city.streets) {
    if (r.w < 9) continue;
    const fest = festive(r);
    let k = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 14) continue;
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L;
      const step = fest ? 22 : 31;
      let prevPair = null;
      for (let t = step * 0.5; t < L - 6; t += step, k++) {
        const cx = a[0] + ex * t, cz = a[1] + ez * t;
        if (Math.hypot(cx, cz) > (fest ? 360 : 440)) { prevPair = null; continue; }
        if (nearIntersection(cx, cz, 13)) { prevPair = null; continue; }
        const sides = fest ? [-1, 1] : [k % 2 ? 1 : -1];
        const pr = [];
        for (const sd of sides) {
          const o = r.w / 2 + 0.95;
          const x = cx - ez * sd * o, z = cz + ex * sd * o;
          if (!okSpot(x, z, 0.35)) { pr.push(-1); continue; }
          pr.push(lamps.length);
          lamps.push({ x, z, yaw: Math.atan2(ex, ez) });
        }
        if (fest && pr[0] >= 0 && pr[1] >= 0) {
          if (Math.hypot(cx, cz) < 330) {
            pairs.push([pr[0], pr[1]]);
            if (prevPair) pairs.push([prevPair[1], pr[0]]);
          }
          prevPair = pr;
        } else prevPair = null;
      }
    }
  }
  // traffic signals at the bigger intersections
  const its = city.intersections.filter((it) => Math.hypot(it.x, it.z) < 430 && it.w1 >= 11 && it.w2 >= 11).sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z)).slice(0, 22);
  for (const it of its) {
    const a = it.w2 / 2 + 1.6, b = it.w1 / 2 + 1.6;
    for (const sg of [1, -1]) {
      const x = it.x + (it.d1[0] * a + it.d2[0] * b) * sg, z = it.z + (it.d1[1] * a + it.d2[1] * b) * sg;
      if (insideBuilding(x, z, 0.3) || onRail(x, z, 3)) continue;
      signals.push({ x, z, yaw: Math.atan2(it.d2[1] * sg, -it.d2[0] * sg), green: sg > 0, name: it.n2 || it.n1 || '' });   // the arm spans street 1, so the blade names the cross street
    }
  }
  // sparse West Texas trees (mesquite / live oak)
  for (const t of city.treesHint || []) if (okSpot(t[0], t[1], 2.2) && Math.hypot(t[0], t[1]) < 460) trees.push({ x: t[0], z: t[1] });
  for (const r of city.streets) {
    if (r.w < 10) continue;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L;
      for (let t = 11; t < L - 8; t += 15.5) {
        if (R() > 0.2) continue;
        const sd = R() < 0.5 ? -1 : 1, o = r.w / 2 + 2.1;
        const x = a[0] + ex * t - ez * sd * o, z = a[1] + ez * t + ex * sd * o;
        if (Math.hypot(x, z) > 470 || nearIntersection(x, z, 12) || !okSpot(x, z, 1.6)) continue;
        trees.push({ x, z });
      }
    }
  }
  for (let i = 0; i < 90; i++) {
    const an = R() * 6.283, rr = 380 + R() * 300;
    const x = Math.cos(an) * rr, z = Math.sin(an) * rr;
    if (okSpot(x, z, 3) && !inContext(x, z, 3)) trees.push({ x, z });
  }
  // park trees stand where the park was planted; a street tree that would crowd one gives way
  const parkTrees = [];
  for (const P of city.parks || []) for (const t of P.trees) parkTrees.push({ x: t[0], z: t[1], park: true });
  const tfilt = [];
  for (const t of trees) { if (parkTrees.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < 5) || inPark(t.x, t.z) || tfilt.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < 5) || lamps.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < 2.5)) continue; tfilt.push(t); }

  // small furniture along the downtown kerbs. Its own random stream, so adding to it never reshuffles the trees.
  const R2 = rng(4242), small = [[], [], [], []];   // hydrants, meters, bins, benches
  const clearOf = (x, z, d) => !tfilt.some((o) => Math.hypot(o.x - x, o.z - z) < d + 0.8) && !lamps.some((o) => Math.hypot(o.x - x, o.z - z) < d) && !signals.some((o) => Math.hypot(o.x - x, o.z - z) < d + 0.6) && !small.some((l) => l.some((o) => Math.hypot(o.x - x, o.z - z) < d));
  for (const it of city.intersections) {
    if (Math.hypot(it.x, it.z) > 400 || it.w1 < 9 || it.w2 < 9) continue;
    const s1 = R2() < 0.5 ? -1 : 1, s2 = R2() < 0.5 ? -1 : 1;
    const x = it.x + it.d1[0] * (it.w2 / 2 + 6.5) * s1 + it.d2[0] * (it.w1 / 2 + 0.6) * s2, z = it.z + it.d1[1] * (it.w2 / 2 + 6.5) * s1 + it.d2[1] * (it.w1 / 2 + 0.6) * s2;
    if (okSpot(x, z, 0.3) && clearOf(x, z, 1.2)) small[0].push({ x, z, yaw: Math.atan2(-it.d2[0] * s2, -it.d2[1] * s2) });
  }
  for (const r of city.streets) {
    if (r.w < 9) continue;
    const fest = festive(r);
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 12) continue;
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L;
      for (const sd of [-1, 1]) {
        const at = (t, o) => [a[0] + ex * t - ez * sd * o, a[1] + ez * t + ex * sd * o];
        const faceStreet = Math.atan2(ez * sd, -ex * sd);   // local +z towards the carriageway
        // a twin-headed meter on every other bay line where there is kerb parking
        if (r.w >= 12) for (let t = 4 + 6.4; t < L - 4; t += 12.8) {
          const [x, z] = at(t, r.w / 2 + 0.5);
          if (Math.hypot(x, z) > 250 || nearIntersection(x, z, 15) || !okSpot(x, z, 0.2) || !clearOf(x, z, 0.9)) continue;
          small[1].push({ x, z, yaw: Math.atan2(ex, ez) });
        }
        for (let t = 9 + R2() * 12; t < L - 9; t += 21 + R2() * 16) {
          const q = R2();
          if (q < 0.42) {
            const [x, z] = at(t, r.w / 2 + 1.0);
            if (Math.hypot(x, z) < 330 && !nearIntersection(x, z, 10) && okSpot(x, z, 0.4) && clearOf(x, z, 1.1)) small[2].push({ x, z, yaw: R2() * 6.283 });
          } else if (q < (fest ? 0.9 : 0.62)) {
            const [x, z] = at(t, r.w / 2 + 2.15);
            const [bx, bz] = at(t, r.w / 2 + 2.9);
            if (Math.hypot(x, z) < 330 && !nearIntersection(x, z, 12) && okSpot(x, z, 0.9) && okSpot(bx, bz, 0.1) && clearOf(x, z, 1.5)) small[3].push({ x, z, yaw: faceStreet });
          }
        }
      }
    }
  }

  // the parks' own trees, lamps, benches and bins (added last, so nothing above is reshuffled by them)
  for (const t of parkTrees) tfilt.push(t);
  for (const P of city.parks || []) {
    for (const l of P.lamps) lamps.push(l);
    for (const o of P.benches) small[3].push(o);
    for (const o of P.bins) small[2].push(o);
  }

  const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, Math.max(n, 1)); im.count = n; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; scene.add(im); return im; };
  PM.lamp = mk(lampGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 }), lamps.length);
  PM.globe = mk(globeGeo(), new THREE.MeshBasicMaterial({ vertexColors: true }), lamps.length);
  PM.globe.castShadow = false; PM.globe.receiveShadow = false;
  PM.signal = mk(signalGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }), signals.length);
  PM.sigLight = mk(signalLightGeo(), signalLightMaterial(), signals.length);
  PM.sigLight.castShadow = false;
  PM.sigName = mk(...signalNames(signals), signals.length);
  PM.sigName.castShadow = false;
  const iron = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25 });
  PM.small = [hydrantGeo(), meterGeo(), binGeo(), benchGeo()].map((geo, k) => mk(geo, k === 3 ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }) : iron, small[k].length));
  PM.small[1].castShadow = false;   // a meter's shadow is a hairline: not worth a second pass over several hundred of them
  // two species; each tree picks one
  for (const t of tfilt) t.tv = R() < 0.58 ? 0 : 1;
  const fol = makeFoliageMaterial();
  PM.tree = [0, 1].map((v) => { const im = mk(treeGeo(v), fol.mat, tfilt.filter((t) => t.tv === v).length); im.customDepthMaterial = fol.depth; return im; });
  const up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color();
  const addProp = (kind, o, idx, s) => {
    const d = PDIM[kind];
    const p = { i: props.length, kind, idx, tv: o.tv || 0, tint: o.tint, mat: kind === PK.TREE ? new Float32Array(16) : null, x: o.x, y: (d.h * s) / 2, z: o.z, s, q: new THREE.Quaternion().setFromAxisAngle(up, o.yaw || 0), st: 0, col: null, body: null, strands: null };
    props.push(p);
    propMatrix(p);
    const col = G.world.createCollider(G.RAPIER.ColliderDesc.cuboid(d.r * s, (d.h * s) / 2, (d.rz || d.r) * s).setTranslation(p.x, p.y, p.z).setRotation(p.q).setCollisionGroups(GRP_WORLD));
    p.col = col; G.collMap.set(col.handle, CODE_PROP + p.i);
    return p;
  };
  const lampProps = lamps.map((l, i) => addProp(PK.LAMP, l, i, 1));
  small.forEach((l, k) => l.forEach((o, i) => { const p = addProp(PK.HYDRANT + k, o, i, 1); if (k === 2) { const j = 0.75 + R2() * 0.5; c3.setRGB(j, j, j); PM.small[2].setColorAt(i, c3); } return p; }));
  signals.forEach((s, i) => { addProp(PK.SIGNAL, s, i, 1); c3.setRGB(s.green ? 1 : 0, 0, 0); PM.sigLight.setColorAt(i, c3); });
  const tn = [0, 0];
  tfilt.forEach((t) => {
    t.yaw = R() * 6.283;
    const i = tn[t.tv]++, k = 0.8 + R() * 0.4;
    c3.setRGB(k * (0.9 + R() * 0.25), k, k * (0.85 + R() * 0.2));
    PM.tree[t.tv].setColorAt(i, c3);
    t.tint = [c3.r, c3.g, c3.b];
    treeList.push(addProp(PK.TREE, t, i, 0.95 + R() * 0.8));
  });

  // overhead string lights zig-zagging between lamp posts
  const BPS = 16;
  const nStr = pairs.length;
  bulbMesh = mk(new THREE.SphereGeometry(0.034, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 1.35, 0.5) }), nStr * BPS);
  bulbMesh.castShadow = false; bulbMesh.receiveShadow = false;
  const wp = new Float32Array(nStr * BPS * 6);
  const m = new THREE.Matrix4();
  pairs.forEach((pr, si) => {
    const A = lamps[pr[0]], B = lamps[pr[1]];
    const span = Math.hypot(B.x - A.x, B.z - A.z), sag = Math.min(1.1, span * 0.07);
    const P = (t) => [A.x + (B.x - A.x) * t, 3.95 - sag * 4 * t * (1 - t), A.z + (B.z - A.z) * t];
    for (let k = 0; k < BPS; k++) {
      const p0 = P(k / BPS), p1 = P((k + 1) / BPS), pm = P((k + 0.5) / BPS);
      wp.set([...p0, ...p1], (si * BPS + k) * 6);
      m.makeTranslation(pm[0], pm[1] - 0.09, pm[2]);
      bulbMesh.setMatrixAt(si * BPS + k, m);
    }
    for (const li of pr) { const lp = lampProps[li]; (lp.strands || (lp.strands = [])).push(si); }
    strandList.push(true);
  });
  wireGeo = new THREE.BufferGeometry();
  wireGeo.setAttribute('position', new THREE.BufferAttribute(wp, 3));
  // a wire is a few millimetres thick but a line is always a whole pixel wide, so it is thinned out with distance
  // instead: close by it is solid, down the street it is a faint thread rather than a row of black dashes
  const wmat = new THREE.LineBasicMaterial({ color: 0x15120f, transparent: true, depthWrite: false });
  wmat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vWd;').replace('#include <project_vertex>', '#include <project_vertex>\nvWd=-mvPosition.z;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vWd;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a*=clamp(11./max(vWd,0.1),0.16,0.92);');
  };
  const wires = new THREE.LineSegments(wireGeo, wmat);
  wires.frustumCulled = false;
  scene.add(wires);
  strandsOf = BPS;
  G.props = propsApi;
  return { lamps: lamps.length, signals: signals.length, trees: tfilt.length, strands: nStr };
}

function dropStrand(si) {
  if (!strandList[si]) return;
  strandList[si] = false;
  const m = new THREE.Matrix4().makeScale(0, 0, 0);
  const wp = wireGeo.attributes.position;
  for (let k = 0; k < strandsOf; k++) {
    const i = si * strandsOf + k;
    if (G.fx && k % 3 === 0) { const e = new THREE.Matrix4(); bulbMesh.getMatrixAt(i, e); G.fx.pebbles(e.elements[12], e.elements[13], e.elements[14], 1, 2, [3, 2, 1]); }
    bulbMesh.setMatrixAt(i, m);
    for (let j = 0; j < 6; j++) wp.array[i * 6 + j] = 0;
  }
  bulbMesh.instanceMatrix.needsUpdate = true; wp.needsUpdate = true;
}

let dynProps = 0;
const SHOTS = [5, 6, 7, 3, 1, 1, 2];   // per prop kind: .50 rounds to bring it down
const PREACH = [2.0, 1.8, 1.3, 1.3, 3.0, 4.0, 3.2];   // per prop kind: how many breach radii away a charge still uproots it
const geysers = [];
// off its footing: the fixed collider goes and the thing becomes a loose body (or just dust, past the cap)
function loosen(p) {
  G.collMap.delete(p.col.handle); G.world.removeCollider(p.col, false); p.col = null;
  if (dynProps >= 48) { p.st = 2; propMatrix(p); if (G.fx) G.fx.dust(p.x, p.y, p.z, 2, 1); return false; }
  const dd = PDIM[p.kind], RA = G.RAPIER;
  const body = G.world.createRigidBody(RA.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: p.q.x, y: p.q.y, z: p.q.z, w: p.q.w }).setAngularDamping(0.6).setLinearDamping(0.05));
  G.world.createCollider(RA.ColliderDesc.cuboid(dd.r * p.s, (dd.h * p.s) / 2, (dd.rz || dd.r) * p.s).setDensity(p.kind >= PK.HYDRANT ? 1.6 : 0.5).setFriction(0.8).setCollisionGroups(GRP_DEBRIS), body);
  p.body = body; p.st = 1; dynProps++;
  if (p.kind === PK.LAMP && G.fx) G.fx.pebbles(p.x, 4.2, p.z, 8, 4, [2.5, 2, 1.2]);
  if (p.kind === PK.HYDRANT) geysers.push({ x: p.x, z: p.z, t: 26 });   // sheared off: the main runs until it loses pressure
  return true;
}
export const propsApi = {
  list: props,
  // pulled off its footing by hand: returns the loose body, or null when it cannot be had
  take(i) {
    const p = props[i];
    if (!p || p.st === 2) return null;
    if (p.st === 0) { if (p.strands) { for (const st of p.strands) dropStrand(st); p.strands = null; } if (!loosen(p)) return null; }
    if (p.body) p.body.wakeUp();
    return p.body || null;
  },
  size(i) { const p = props[i], d = PDIM[p.kind]; return Math.max(d.h, d.r * 2) * p.s; },
  // a car or a slab flung down the street does not stop for a lamp post: whatever still stands in its path is
  // snapped off and carried along
  knock(x, y, z, r, vx, vy, vz) {
    let n = 0;
    for (const p of props) {
      if (p.st !== 0) continue;
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > r || Math.abs(dz) > r || dx * dx + dz * dz > r * r || Math.abs(p.y - y) > PDIM[p.kind].h * p.s * 0.5 + r * 0.7) continue;
      if (p.strands) { for (const s of p.strands) dropStrand(s); p.strands = null; }
      n++;
      if (!loosen(p)) continue;
      p.body.setLinvel({ x: vx * 0.45 + (rnd() - 0.5) * 2, y: Math.abs(vy) * 0.3 + 1.5 + rnd() * 2, z: vz * 0.45 + (rnd() - 0.5) * 2 }, true);
      p.body.setAngvel({ x: (rnd() - 0.5) * 6, y: (rnd() - 0.5) * 2, z: (rnd() - 0.5) * 6 }, true);
      if (G.fx) G.fx.sparks && p.kind === PK.LAMP ? G.fx.sparks(p.x, 0.3, p.z, 8, 0, 1, 0) : G.fx.dust(p.x, 0.4, p.z, 1.2, 0.5);
    }
    return n;
  },
  // Street furniture: the bang rattles all of it, but only what stands inside a few breach radii is torn off its
  // footing: light things (bins, meters, benches) from further out than cast-iron posts, trunks and hydrants.
  // machine-gun rounds: a bin or a meter goes over at once, a post or a trunk takes a burst to cut through
  shoot(i, x, y, z) {
    const p = props[i];
    if (!p || p.st === 2) return;
    p.hits = (p.hits || 0) + 1;
    if (p.st === 0 && p.hits < SHOTS[p.kind]) return;
    propsApi.blast(p.x, y, p.z, 1.1, p.st === 0 ? 30 : 12, 0.3);
  },
  blast(x, y, z, R, P, B) {
    if (!(B > 0)) B = R * 0.1;
    const Rr = R * 0.85, pk = Math.sqrt(P / 260);
    for (const p of props) {
      if (p.st === 2) continue;
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > Rr + 3 || Math.abs(dz) > Rr + 3) continue;
      const dy = p.y - y;
      const d = Math.max(Math.hypot(dx, Math.max(Math.abs(dy) - PDIM[p.kind].h / 2, 0), dz) - 0.3, 0);
      if (d > Rr) continue;
      const f = 1 - d / Rr;
      if (p.strands && d < Rr * 0.6) { for (const s of p.strands) dropStrand(s); p.strands = null; }
      if (p.st === 0 && d > B * PREACH[p.kind] + 0.4) continue;
      if (p.st === 0 && !loosen(p)) continue;
      if (p.body) {
        const l = Math.hypot(dx, dy, dz) || 1, sp = (2 + 8 * f) * pk * p.body.mass();
        p.body.applyImpulse({ x: (dx / l) * sp, y: (0.5 + rnd() * 0.4) * sp, z: (dz / l) * sp }, true);
        p.body.applyTorqueImpulse({ x: (rnd() - 0.5) * sp * 0.6, y: (rnd() - 0.5) * sp * 0.2, z: (rnd() - 0.5) * sp * 0.6 }, true);
      }
    }
  },
  update(dt = 1 / 60) {
    for (let i = geysers.length - 1; i >= 0; i--) {
      const gy = geysers[i]; gy.t -= dt;
      if (gy.t <= 0) { geysers.splice(i, 1); continue; }
      if (G.fx) { const k = Math.min(1, gy.t / 6); for (let n = 0; n < 2; n++) if (rnd() < 0.45 + 0.55 * k) G.fx.water(gy.x, 0.15, gy.z); }
    }
    for (const p of props) {
      if (p.st !== 1 || !p.body || p.body.isSleeping()) continue;
      const t = p.body.translation(), r = p.body.rotation();
      p.x = t.x; p.y = t.y; p.z = t.z; p.q.set(r.x, r.y, r.z, r.w);
      propMatrix(p);
    }
  },
};
