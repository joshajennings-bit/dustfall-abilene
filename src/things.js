// Street furniture and vehicles: all GPU-instanced, all procedural geometry.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { G, CODE_VEH, CODE_PROP, GRP_WORLD, GRP_VEH, GRP_DEBRIS } from './ctx.js';
import { rng, pointInPoly } from './util.js';
import { city, onRoad, onRail, insideBuilding, nearIntersection, inContext } from './city.js';
import { makeVehicleMaterial, makeContactShadowMaterial } from './materials.js';
import { sedanGeo, pickupGeo, suvGeo } from './cars.js';

const rnd = Math.random;
const srgb = (r, g, b) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
// ------------------------------------------------------------------------------------------------
// vehicles
// ------------------------------------------------------------------------------------------------
const VT = [
  { hx: 0.92, hy: 0.70, hz: 2.28, cy: 0.72 },
  { hx: 0.99, hy: 0.94, hz: 2.72, cy: 0.96 },
  { hx: 0.94, hy: 0.85, hz: 2.30, cy: 0.87 },
];
const PAINT = [[0.90, 0.90, 0.88], [0.86, 0.86, 0.84], [0.62, 0.64, 0.66], [0.50, 0.52, 0.54], [0.24, 0.25, 0.27], [0.05, 0.05, 0.06], [0.05, 0.05, 0.06], [0.50, 0.06, 0.06], [0.08, 0.17, 0.36], [0.30, 0.38, 0.46], [0.16, 0.22, 0.19], [0.56, 0.50, 0.42]];
const list = [];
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
    sph.center.set(v.x, v.y, v.z); sph.radius = 7 + v.y * 1.7;      // room for the shadow it throws
    if (cullOn && !frustum.intersectsSphere(sph)) continue;
    const dx = v.x - cp.x, dy = v.y - cp.y, dz = v.z - cp.z;
    const im = meshes[v.type][dx * dx + dy * dy + dz * dz < FAR * FAR ? 0 : 1], k = im.count++, g = im.geometry.attributes;
    im.instanceMatrix.array.set(v.mat, k * 16);
    g.aDmg.setXYZW(k, v.dmg, v.burn, v.seed, v.heat);
    g.aTint.setXYZ(k, v.lin[0], v.lin[1], v.lin[2]);
    // contact shadow while the car stands on its wheels
    const t = VT[v.type], q = v.q, upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    if (upY > 0.9 && Math.abs(v.y - t.cy) < 0.3) {
      tq.setFromAxisAngle(UP, Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)));
      tm.compose(tp.set(v.x, v.y - t.cy + 0.03, v.z), tq, tsc.set(2 * t.hx + 0.9, 1, 2 * t.hz + 0.9));
      under.setMatrixAt(under.count++, tm);
    }
  }
  under.instanceMatrix.needsUpdate = true;
  for (const M of meshes) for (const im of M) {
    im.instanceMatrix.needsUpdate = true; im.geometry.attributes.aDmg.needsUpdate = true; im.geometry.attributes.aTint.needsUpdate = true;
  }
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

export function buildVehicles(scene) {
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
      for (let t = 5; t < L - 5; t += 6.4) for (const side of [-1, 1]) {
        if (R() > 0.3) continue;
        const o = r.w / 2 - 1.4;
        const x = a[0] + ex * t - ez * side * o, z = a[1] + ez * t + ex * side * o;
        if (Math.hypot(x, z) > 400) continue;
        if (nearIntersection(x, z, 17) || onRail(x, z, 6) || insideBuilding(x, z, 1.5)) continue;
        cand.push([x, z, Math.atan2(ex, ez) + (side > 0 ? Math.PI : 0) + (R() - 0.5) * 0.06]);
      }
    }
  }
  for (const p of city.parking || []) {
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const q of p.pts) { minx = Math.min(minx, q[0]); maxx = Math.max(maxx, q[0]); minz = Math.min(minz, q[1]); maxz = Math.max(maxz, q[1]); }
    const alongX = maxx - minx > maxz - minz;
    for (let x = minx + 2.2; x < maxx - 2; x += alongX ? 2.9 : 6.5) for (let z = minz + 2.2; z < maxz - 2; z += alongX ? 6.5 : 2.9) {
      if (R() > 0.3) continue;
      if (Math.hypot(x, z) > 400) continue;
      if (!pointInPoly(x, z, p.pts) || insideBuilding(x, z, 3) || onRoad(x, z, 1) || onRail(x, z, 5)) continue;
      cand.push([x, z, (alongX ? 0 : Math.PI / 2) + (R() < 0.5 ? Math.PI : 0) + (R() - 0.5) * 0.08]);
    }
  }
  // deterministic shuffle + cap
  for (let i = cand.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); const t = cand[i]; cand[i] = cand[j]; cand[j] = t; }
  for (const c of cand) {
    if (list.length >= 170) break;
    if (!free(c[0], c[1])) continue;
    spots.push(c[0], c[1]);
    const tr = R(), type = tr < 0.30 ? 1 : tr < 0.66 ? 2 : 0;
    const v = { i: list.length, type, x: c[0], y: VT[type].cy, z: c[1], q: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), c[2]), dmg: 0, burn: 0, heat: 0, seed: R(), fuse: -1, exploded: false, after: 0, col: null, body: null, idx: 0, tint: PAINT[Math.floor(R() * PAINT.length)] };
    list.push(v);
  }
  const mat = makeVehicleMaterial();
  for (const v of list) { const c = srgb(...v.tint); v.lin = [c.r, c.g, c.b]; v.mat = new Float32Array(16); }
  const ug = new THREE.PlaneGeometry(1, 1); ug.rotateX(-Math.PI / 2);
  under = new THREE.InstancedMesh(ug, makeContactShadowMaterial(), Math.max(list.length, 1));
  under.count = 0; under.frustumCulled = false; under.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(under);
  [sedanGeo, pickupGeo, suvGeo].forEach((make, type) => {
    const n = Math.max(list.filter((v) => v.type === type).length, 1);
    meshes[type] = [false, true].map((far) => {
      const geo = make(far);
      geo.setAttribute('aDmg', new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
      // the measurements the paint shader needs to place lamps, grille and door seams (same for every car of a model)
      for (const k of ['A', 'B', 'C']) {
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
  blast(x, y, z, R, P) {
    const Rr = R * 1.5, pk = Math.sqrt(P / 260);
    for (const v of list) {
      const dx = v.x - x, dy = v.y - y, dz = v.z - z;
      const d = Math.max(Math.hypot(dx, dy, dz) - 1.2, 0);
      if (d > Rr) continue;
      const f = 1 - d / Rr;
      v.dmg = Math.min(1, v.dmg + f * f * (P / 170));
      if (f > 0.1) {
        vehDynamic(v);
        const l = Math.hypot(dx, dy, dz) || 1;
        const sp = (2.5 + 12 * f * f) * pk * v.body.mass();   // a direct hit tosses a car a few metres, it does not put it on a roof
        v.body.applyImpulse({ x: (dx / l) * sp, y: (dy / l + 0.6) * sp, z: (dz / l) * sp }, true);
        const tw = sp * 0.9;
        v.body.applyTorqueImpulse({ x: (rnd() - 0.5) * tw, y: (rnd() - 0.5) * tw, z: (rnd() - 0.5) * tw }, true);
      }
      if (v.dmg > 0.42 && v.fuse < 0 && !v.exploded) v.fuse = 1.4 + rnd() * 3.2;
      vehAttr(v);
    }
  },
  update(dt) {
    for (const v of list) {
      let dirty = false;
      if (v.body) {
        if (!v.body.isSleeping()) {
          const t = v.body.translation(), r = v.body.rotation();
          v.x = t.x; v.y = t.y; v.z = t.z; v.q.set(r.x, r.y, r.z, r.w);
          G.activate(t.x, t.z, 8, true);
          vehMatrix(v);
          const lv = v.body.linvel(), sp = Math.hypot(lv.x, lv.y, lv.z);
          if (v.prevSp > 7 && sp < v.prevSp * 0.5) {
            v.dmg = Math.min(1, v.dmg + 0.18); dirty = true;
            if (G.fx) G.fx.pebbles(v.x, v.y, v.z, 6, 5, [0.5, 0.5, 0.55]);
            if (G.audio) G.audio.masonry(v.x, v.y, v.z, 0.9);
            if (v.dmg > 0.42 && v.fuse < 0 && !v.exploded) v.fuse = 1.2 + rnd() * 3;
          }
          v.prevSp = sp;
          if (t.y < -40) { v.body.setTranslation({ x: v.x, y: 1, z: v.z }, true); v.body.setLinvel({ x: 0, y: 0, z: 0 }, true); }
        }
      }
      if (v.fuse >= 0 && !v.exploded) {
        v.fuse -= dt; v.burn = Math.min(1, v.burn + dt * 0.45); v.heat = 1; dirty = true;
        if (G.fx) {
          if (rnd() < dt * 26) G.fx.fire(v.x + (rnd() - 0.5) * 1.4, v.y + 0.5 + rnd() * 0.5, v.z + (rnd() - 0.5) * 1.8, 0.8 + rnd() * 0.7);
          if (rnd() < dt * 7) G.fx.smoke(v.x, v.y + 1.4, v.z, 1.3, true);
        }
        if (G.audio && rnd() < dt * 8) G.audio.fire(v.x, v.y, v.z);
        if (v.fuse <= 0) {
          v.exploded = true; v.dmg = 1; v.burn = 1; v.after = 14 + rnd() * 8;
          vehDynamic(v);
          const m = v.body.mass();
          v.body.applyImpulse({ x: (rnd() - 0.5) * 4 * m, y: (7 + rnd() * 5) * m, z: (rnd() - 0.5) * 4 * m }, true);
          v.body.applyTorqueImpulse({ x: (rnd() - 0.5) * 9 * m, y: (rnd() - 0.5) * 4 * m, z: (rnd() - 0.5) * 9 * m }, true);
          G.explode(v.x, v.y + 0.3, v.z, 6.5, 150, { noVeh: v });
        }
      } else if (v.after > 0) {
        v.after -= dt; v.heat = Math.min(1, v.after / 8); dirty = true;
        if (G.fx) {
          if (rnd() < dt * 12 * v.heat) G.fx.fire(v.x + (rnd() - 0.5) * 1.2, v.y + 0.4, v.z + (rnd() - 0.5) * 1.6, 0.6 + rnd() * 0.6);
          if (rnd() < dt * 6) G.fx.smoke(v.x, v.y + 1.2, v.z, 1.5, true);
        }
      }
      if (dirty) vehAttr(v);
    }
  },
  pose(i, outPos, outQuat) {
    const v = list[i];
    if (!v) return false;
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
  const g = new THREE.SphereGeometry(0.25, 12, 9); g.scale(1, 1.22, 1); g.translate(0, 4.26, 0);
  return g;
}
function signalGeo() {
  const gs = [];
  gs.push(colorize(new THREE.CylinderGeometry(0.09, 0.12, 6.2, 8).translate(0, 3.1, 0), 0.20, 0.21, 0.22));
  const arm = new THREE.CylinderGeometry(0.055, 0.075, 6.6, 8); arm.rotateZ(Math.PI / 2); arm.translate(3.3, 5.9, 0);
  gs.push(colorize(arm, 0.20, 0.21, 0.22));
  for (const x of [3.1, 5.9]) {
    gs.push(colorize(new THREE.BoxGeometry(0.36, 1.05, 0.3).translate(x, 5.3, 0), 0.70, 0.55, 0.08));
    gs.push(colorize(new THREE.BoxGeometry(0.44, 1.13, 0.05).translate(x, 5.3, 0.12), 0.06, 0.06, 0.06));
  }
  return mergeGeometries(gs);
}
function signalLightGeo() {
  const gs = [];
  for (const x of [3.1, 5.9]) gs.push(new THREE.BoxGeometry(0.2, 0.2, 0.06).translate(x, 5.62, -0.17));
  return mergeGeometries(gs);
}
function treeGeo() {
  const gs = [];
  const trunk = new THREE.CylinderGeometry(0.11, 0.2, 2.6, 6); trunk.translate(0, 1.3, 0);
  gs.push(colorize(trunk, 0.26, 0.19, 0.13, 0.2));
  const br = new THREE.CylinderGeometry(0.06, 0.1, 1.6, 5); br.rotateZ(0.7); br.translate(-0.5, 2.7, 0.1);
  gs.push(colorize(br, 0.26, 0.19, 0.13, 0.2));
  const R = rng(31);
  for (const [x, y, z, s] of [[0, 3.7, 0, 1.6], [-1.2, 3.3, 0.5, 1.2], [1.1, 3.4, -0.6, 1.25], [0.3, 3.2, 1.1, 1.0]]) {
    const b = new THREE.IcosahedronGeometry(s, 1);
    const p = b.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.82 + R() * 0.36; p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.72, p.getZ(i) * k); }
    b.translate(x, y, z);
    gs.push(colorize(b, 0.30, 0.36, 0.17, 0.35));
  }
  const g = mergeGeometries(gs.map((q) => (q.index ? q.toNonIndexed() : q)));
  g.computeVertexNormals();
  return g;
}
const PK = { LAMP: 0, SIGNAL: 1, TREE: 2 };
const PDIM = [{ h: 4.8, r: 0.16 }, { h: 6.2, r: 0.14 }, { h: 4.6, r: 0.22 }];

function propMatrix(p) {
  const d = PDIM[p.kind];
  to.set(0, (-d.h * p.s) / 2, 0).applyQuaternion(p.q);
  tp.set(p.x + to.x, p.y + to.y, p.z + to.z);
  ts.set(p.s, p.s, p.s);
  tm.compose(tp, p.q, ts);
  ts.set(1, 1, 1);
  const set = (im, zero) => { if (zero) { const e = tm.elements; const sv = [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10]]; for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[k] = 0; im.setMatrixAt(p.idx, tm); let n = 0; for (const k of [0, 1, 2, 4, 5, 6, 8, 9, 10]) e[k] = sv[n++]; } else im.setMatrixAt(p.idx, tm); im.instanceMatrix.needsUpdate = true; };
  if (p.kind === PK.LAMP) { set(PM.lamp, p.st === 2); set(PM.globe, p.st !== 0); }
  else if (p.kind === PK.SIGNAL) { set(PM.signal, p.st === 2); set(PM.sigLight, p.st !== 0); }
  else set(PM.tree, p.st === 2);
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
      signals.push({ x, z, yaw: Math.atan2(it.d2[1] * sg, -it.d2[0] * sg), green: sg > 0 });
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
  const tfilt = [];
  for (const t of trees) { if (tfilt.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < 5) || lamps.some((o) => Math.hypot(o.x - t.x, o.z - t.z) < 2.5)) continue; tfilt.push(t); }

  const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, Math.max(n, 1)); im.count = n; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); im.frustumCulled = false; im.castShadow = true; im.receiveShadow = true; scene.add(im); return im; };
  PM.lamp = mk(lampGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.15 }), lamps.length);
  PM.globe = mk(globeGeo(), new THREE.MeshBasicMaterial({ color: new THREE.Color(2.2, 1.75, 1.1) }), lamps.length);
  PM.globe.castShadow = false; PM.globe.receiveShadow = false;
  PM.signal = mk(signalGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 }), signals.length);
  PM.sigLight = mk(signalLightGeo(), new THREE.MeshBasicMaterial({ color: 0xffffff }), signals.length);
  PM.sigLight.castShadow = false;
  PM.tree = mk(treeGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, flatShading: true }), tfilt.length);
  const up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color();
  const addProp = (kind, o, idx, s) => {
    const d = PDIM[kind];
    const p = { i: props.length, kind, idx, x: o.x, y: (d.h * s) / 2, z: o.z, s, q: new THREE.Quaternion().setFromAxisAngle(up, o.yaw || 0), st: 0, col: null, body: null, strands: null };
    props.push(p);
    propMatrix(p);
    const col = G.world.createCollider(G.RAPIER.ColliderDesc.cuboid(d.r * s, (d.h * s) / 2, d.r * s).setTranslation(p.x, p.y, p.z).setCollisionGroups(GRP_WORLD));
    p.col = col; G.collMap.set(col.handle, CODE_PROP + p.i);
    return p;
  };
  const lampProps = lamps.map((l, i) => addProp(PK.LAMP, l, i, 1));
  signals.forEach((s, i) => { addProp(PK.SIGNAL, s, i, 1); c3.setRGB(s.green ? 0.2 : 3.0, s.green ? 2.6 : 0.15, s.green ? 0.6 : 0.1); PM.sigLight.setColorAt(i, c3); });
  tfilt.forEach((t, i) => { t.yaw = R() * 6.283; addProp(PK.TREE, t, i, 0.8 + R() * 0.75); const k = 0.75 + R() * 0.5; c3.setRGB(k, k * (0.9 + R() * 0.2), k * 0.9); PM.tree.setColorAt(i, c3); });

  // overhead string lights zig-zagging between lamp posts
  const BPS = 16;
  const nStr = pairs.length;
  bulbMesh = mk(new THREE.SphereGeometry(0.05, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.45, 0.8) }), nStr * BPS);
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
  const wires = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x15120f }));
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
export const propsApi = {
  list: props,
  blast(x, y, z, R, P) {
    const Rr = R * 0.85, pk = Math.sqrt(P / 260);
    for (const p of props) {
      if (p.st === 2) continue;
      const dx = p.x - x, dz = p.z - z;
      if (Math.abs(dx) > Rr + 3 || Math.abs(dz) > Rr + 3) continue;
      const dy = p.y - y;
      const d = Math.max(Math.hypot(dx, Math.max(Math.abs(dy) - PDIM[p.kind].h / 2, 0), dz) - 0.3, 0);
      if (d > Rr) continue;
      const f = 1 - d / Rr;
      if (p.strands) { for (const s of p.strands) dropStrand(s); p.strands = null; }
      if (p.st === 0) {
        G.collMap.delete(p.col.handle); G.world.removeCollider(p.col, false); p.col = null;
        if (dynProps >= 48) { p.st = 2; propMatrix(p); if (G.fx) G.fx.dust(p.x, p.y, p.z, 2, 1); continue; }
        const dd = PDIM[p.kind], RA = G.RAPIER;
        const body = G.world.createRigidBody(RA.RigidBodyDesc.dynamic().setTranslation(p.x, p.y, p.z).setRotation({ x: p.q.x, y: p.q.y, z: p.q.z, w: p.q.w }).setAngularDamping(0.6).setLinearDamping(0.05));
        G.world.createCollider(RA.ColliderDesc.cuboid(dd.r * p.s, (dd.h * p.s) / 2, dd.r * p.s).setDensity(0.5).setFriction(0.8).setCollisionGroups(GRP_DEBRIS), body);
        p.body = body; p.st = 1; dynProps++;
        if (p.kind === PK.LAMP && G.fx) G.fx.pebbles(p.x, 4.2, p.z, 8, 4, [2.5, 2, 1.2]);
      }
      if (p.body) {
        const l = Math.hypot(dx, dy, dz) || 1, sp = (4 + 16 * f) * pk * p.body.mass();
        p.body.applyImpulse({ x: (dx / l) * sp, y: (0.5 + rnd() * 0.4) * sp, z: (dz / l) * sp }, true);
        p.body.applyTorqueImpulse({ x: (rnd() - 0.5) * sp * 0.6, y: (rnd() - 0.5) * sp * 0.2, z: (rnd() - 0.5) * sp * 0.6 }, true);
      }
    }
  },
  update() {
    for (const p of props) {
      if (p.st !== 1 || !p.body || p.body.isSleeping()) continue;
      const t = p.body.translation(), r = p.body.rotation();
      p.x = t.x; p.y = t.y; p.z = t.z; p.q.set(r.x, r.y, r.z, r.w);
      propMatrix(p);
    }
  },
};
