// Destructible segment store: every structural piece of every building is one instanced box.
// States: STATIC (fixed collider, costs nothing to simulate) -> DYN (pooled rigid body, max 800)
//         -> FROZEN (rubble at rest, fixed collider again) / GHOST (cheap kinematic fall for overflow) / DEAD.
// Breaking a segment yields pieces of every size: slabs and blocks (rigid bodies while the pool has room) and
// "bits", light rubble that flies, bounces and comes to rest without ever owning a rigid body.
import * as THREE from 'three';
import { G, GRP_WORLD, GRP_DEBRIS } from './ctx.js';
import { qRot } from './util.js';

export const T = { WALL: 0, PILLAR: 1, SLAB: 2, CORNICE: 3, CHUNK: 4, CHUNKC: 5, TILE: 6, AWNING: 7, CONTEXT: 8, SIGN: 9, MARQUEE: 10, METAL: 11, TRIM: 12 };
export const ST = { STATIC: 0, DYN: 1, GHOST: 2, FROZEN: 3, DEAD: 4 };
export const MAX_DYN = 800;
export const CHUNK_CAP = 24000;
const CHUNK_RUN = 2000;   // rubble slots per render batch
export const CAP = 150000 + CHUNK_CAP;
const HP = [60, 150, 95, 16, 1, 1, 16, 6, 1e9, 45, 70, 22, 12];
const PW = 5; // pillar structural weight (wall panel = 1)
const BRIDGE = 2; // masonry can arch over a gap this many slots from a supported column
const SLAB_SPAN = 2;
const COLLAPSE_RATIO = 0.6;
const GRAV = 12;

export const sType = new Uint8Array(CAP);
export const sState = new Uint8Array(CAP).fill(ST.DEAD);
export const sBld = new Int32Array(CAP).fill(-1);
export const sFloor = new Int16Array(CAP);
export const sPos = new Float32Array(CAP * 3);
export const sQuat = new Float32Array(CAP * 4);
export const sSize = new Float32Array(CAP * 3);
export const sHp = new Float32Array(CAP);
const sVel = new Float32Array(CAP * 3);
const sAng = new Float32Array(CAP * 3);
const sBorn = new Float32Array(CAP);
const sPrevSp = new Float32Array(CAP);
const sGlass = new Int32Array(CAP).fill(-1);
const sPend = new Uint8Array(CAP);
const sIdx = new Int32Array(CAP).fill(-1); // index in dyn / ghost list
const sCell = new Int32Array(CAP).fill(-1);
const sCol = new Array(CAP);
const sBit = new Uint8Array(CAP);   // 1: light rubble. Never a rigid body: flies and bounces as a ghost, rests without a collider
const sHits = new Uint8Array(CAP);  // bits: bounces so far. Rigid pieces: 1 once a hard knock has shed its grit
const sNoCol = new Uint8Array(CAP); // 1: never gets a fixed collider (awnings, rubble that settled on the player, loose chunks)
const sBody = new Array(CAP);
const sDeps = new Array(CAP);
const sInfo = new Float32Array(CAP * 4);
const sUV = new Float32Array(CAP * 4);
const sWin = new Float32Array(CAP * 4);
const sTint = new Float32Array(CAP * 3);
const sMat = new Float32Array(CAP * 16);

export let nSegs = 0;
let nBase = 0, chunkNext = 0, total = 0;
export const buildings = [];
export const dyn = [];
const ghosts = [];
// Render batches: the segment store is drawn as many InstancedMeshes, each a contiguous id range (about one
// building) with its own bounding sphere, so three.js can frustum-cull them (main pass and shadow pass) and draw
// them front to back. Their GPU attributes are views into the global arrays above, so writes by id need no remap.
const batches = [];
let segBatch = null;          // id -> batch index
const dirtyBatches = [];
let culling = true;
const chunkBatches = [];
const dirtyB = new Set();
const rnd = Math.random;
const tv = [0, 0, 0];

// ---- spatial grid over static / frozen segments --------------------------------------------------
const GCELL = 8, GEXT = 768, GN = Math.ceil((GEXT * 2) / GCELL);
const grid = new Array(GN * GN);
const gc = (v) => { const c = Math.floor((v + GEXT) / GCELL); return c < 0 ? 0 : c >= GN ? GN - 1 : c; };
function gridAdd(id) {
  const k = gc(sPos[id * 3 + 2]) * GN + gc(sPos[id * 3]);
  (grid[k] || (grid[k] = [])).push(id);
  sCell[id] = k;
  if (cellOn[k] && !sCol[id] && !sNoCol[id]) createFixed(id);
}

// ---- lazy collider activation ------------------------------------------------------------------------
// Rapier's per-step cost grows with the number of colliders in the world, so undamaged structure only owns fixed
// colliders in grid cells close to something that can touch it: the player, projectiles, live debris, blasts.
const cellOn = new Uint8Array(GN * GN);
const cellQueued = new Uint8Array(GN * GN);
const cellStamp = new Float32Array(GN * GN).fill(-1e9);
const actQueue = [];
const onCells = [];
let sweepI = 0, nFixed = 0;
function cellActivate(k) {
  if (cellOn[k]) return;
  cellOn[k] = 1; onCells.push(k);
  const a = grid[k];
  if (a) for (let i = 0; i < a.length; i++) { const id = a[i]; if (!sCol[id] && !sNoCol[id]) createFixed(id); }
}
function cellDeactivate(k) {
  cellOn[k] = 0;
  const a = grid[k];
  if (!a) return;
  for (let i = 0; i < a.length; i++) {
    const id = a[i], col = sCol[id];
    if (col && !sBody[id]) { G.collMap.delete(col.handle); G.world.removeCollider(col, false); sCol[id] = null; nFixed--; }
  }
}
// Request colliders around a point. urgent = create them right now (fast movers), otherwise spread over frames.
export function activate(x, z, r, urgent) {
  const now = G.time;
  const x0 = gc(x - r), x1 = gc(x + r), z0 = gc(z - r), z1 = gc(z + r);
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const k = cz * GN + cx;
    cellStamp[k] = now;
    if (cellOn[k]) continue;
    if (urgent) cellActivate(k);
    else if (!cellQueued[k]) { cellQueued[k] = 1; actQueue.push(k); }
  }
}
G.activate = activate;
function pumpActivation() {
  let budget = 1500, qi = 0;
  while (qi < actQueue.length && budget > 0) {
    const k = actQueue[qi++];
    cellQueued[k] = 0;
    if (!cellOn[k]) { budget -= grid[k] ? grid[k].length : 0; cellActivate(k); }
  }
  if (qi) actQueue.splice(0, qi);
  // retire cells nothing has needed for a while
  const now = G.time;
  let n = Math.min(onCells.length, 48), rem = 700;
  while (n-- > 0 && rem > 0 && onCells.length) {
    if (sweepI >= onCells.length) sweepI = 0;
    const k = onCells[sweepI];
    if (now - cellStamp[k] > 5) { rem -= grid[k] ? grid[k].length : 0; cellDeactivate(k); onCells[sweepI] = onCells[onCells.length - 1]; onCells.pop(); }
    else sweepI++;
  }
}
function gridRemove(id) {
  const k = sCell[id];
  if (k < 0) return;
  const a = grid[k];
  const i = a.indexOf(id);
  if (i >= 0) { a[i] = a[a.length - 1]; a.pop(); }
  sCell[id] = -1;
}
const qlist = [];
function gridQuery(x, z, r) {
  qlist.length = 0;
  const x0 = gc(x - r), x1 = gc(x + r), z0 = gc(z - r), z1 = gc(z + r);
  for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
    const a = grid[cz * GN + cx];
    if (a) for (let i = 0; i < a.length; i++) qlist.push(a[i]);
  }
  return qlist;
}

// ---- rubble pile height field (where kinematic "ghost" debris comes to rest) -----------------------
const PCELL = 3, PEXT = 600, PN = (PEXT * 2) / PCELL;
const pile = new Float32Array(PN * PN);
const pc = (v) => { const c = Math.floor((v + PEXT) / PCELL); return c < 0 ? 0 : c >= PN ? PN - 1 : c; };
const pileAt = (x, z) => pile[pc(z) * PN + pc(x)];
function addPile(x, z, vol) {
  const k = pc(z) * PN + pc(x);
  pile[k] = Math.min(pile[k] + (vol / (PCELL * PCELL)) * 0.55, 6.5);
}

// ---- creation --------------------------------------------------------------------------------------
export function addSeg(o) {
  if (nSegs >= CAP - CHUNK_CAP) return -1;
  const id = nSegs++;
  setSeg(id, o);
  return id;
}
function setSeg(id, o) {
  sType[id] = o.type; sState[id] = ST.STATIC; sBld[id] = o.bld == null ? -1 : o.bld; sFloor[id] = o.floor || 0;
  sPos[id * 3] = o.x; sPos[id * 3 + 1] = o.y; sPos[id * 3 + 2] = o.z;
  const q = o.q;
  sQuat[id * 4] = q[0]; sQuat[id * 4 + 1] = q[1]; sQuat[id * 4 + 2] = q[2]; sQuat[id * 4 + 3] = q[3];
  sSize[id * 3] = o.sx; sSize[id * 3 + 1] = o.sy; sSize[id * 3 + 2] = o.sz;
  sHp[id] = HP[o.type] * (o.hpMul || 1);
  sInfo[id * 4] = o.type; sInfo[id * 4 + 1] = o.style || 0; sInfo[id * 4 + 2] = o.flags || 0; sInfo[id * 4 + 3] = o.seed || 0;
  sUV[id * 4] = o.u0 || 0; sUV[id * 4 + 1] = o.y0 || 0; sUV[id * 4 + 2] = 0; sUV[id * 4 + 3] = o.w0 || 0;
  const w = o.win;
  sWin[id * 4] = w ? w[0] : 0; sWin[id * 4 + 1] = w ? w[1] : 0; sWin[id * 4 + 2] = w ? w[2] : 0; sWin[id * 4 + 3] = w ? w[3] : 0;
  const t = o.tint;
  sTint[id * 3] = t[0]; sTint[id * 3 + 1] = t[1]; sTint[id * 3 + 2] = t[2];
  sBit[id] = 0; sHits[id] = 0;
  sGlass[id] = -1; sPend[id] = 0; sDeps[id] = undefined; sNoCol[id] = sType[id] === T.AWNING || sType[id] === T.TRIM ? 1 : 0; sCol[id] = null; sBody[id] = null; sIdx[id] = -1; sCell[id] = -1;
}
export function addDep(host, dep) {
  if (host < 0 || dep < 0) return;
  (sDeps[host] || (sDeps[host] = [])).push(dep);
}
export function setGlass(id, gi) { sGlass[id] = gi; }

function writeMatrix(id) {
  const o = id * 16, p = id * 3, q = id * 4;
  const x = sQuat[q], y = sQuat[q + 1], z = sQuat[q + 2], w = sQuat[q + 3];
  const sx = sSize[p], sy = sSize[p + 1], sz = sSize[p + 2];
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  sMat[o] = (1 - 2 * (yy + zz)) * sx; sMat[o + 1] = 2 * (xy + wz) * sx; sMat[o + 2] = 2 * (xz - wy) * sx; sMat[o + 3] = 0;
  sMat[o + 4] = 2 * (xy - wz) * sy; sMat[o + 5] = (1 - 2 * (xx + zz)) * sy; sMat[o + 6] = 2 * (yz + wx) * sy; sMat[o + 7] = 0;
  sMat[o + 8] = 2 * (xz + wy) * sz; sMat[o + 9] = 2 * (yz - wx) * sz; sMat[o + 10] = (1 - 2 * (xx + yy)) * sz; sMat[o + 11] = 0;
  sMat[o + 12] = sPos[p]; sMat[o + 13] = sPos[p + 1]; sMat[o + 14] = sPos[p + 2]; sMat[o + 15] = 1;
  if (!segBatch) return;
  // grow the batch bounds to wherever this piece is now (bounds only ever grow, so culling stays conservative)
  const b = batches[segBatch[id]], r = 0.5 * Math.sqrt(sx * sx + sy * sy + sz * sz);
  const px = sPos[p], py = sPos[p + 1], pz = sPos[p + 2];
  if (px - r < b.x0) { b.x0 = px - r; b.bd = true; } if (px + r > b.x1) { b.x1 = px + r; b.bd = true; }
  if (py - r < b.y0) { b.y0 = py - r; b.bd = true; } if (py + r > b.y1) { b.y1 = py + r; b.bd = true; }
  if (pz - r < b.z0) { b.z0 = pz - r; b.bd = true; } if (pz + r > b.z1) { b.z1 = pz + r; b.bd = true; }
  markM(id);
}
function hideMatrix(id) {
  const o = id * 16;
  for (let i = 0; i < 12; i++) sMat[o + i] = 0;
  sMat[o + 13] = -1000;
  markM(id);
}
function markM(id) {
  if (!segBatch) return;
  const b = batches[segBatch[id]];
  if (id < b.mMin) b.mMin = id; if (id > b.mMax) b.mMax = id;
  if (!b.dirty) { b.dirty = true; dirtyBatches.push(b); }
}
function markA(id) {
  if (!segBatch) return;
  const b = batches[segBatch[id]];
  if (id < b.aMin) b.aMin = id; if (id > b.aMax) b.aMax = id;
  if (!b.dirty) { b.dirty = true; dirtyBatches.push(b); }
}

function createFixed(id) {
  const R = G.RAPIER, p = id * 3, q = id * 4;
  const desc = R.ColliderDesc.cuboid(sSize[p] / 2, sSize[p + 1] / 2, sSize[p + 2] / 2)
    .setTranslation(sPos[p], sPos[p + 1], sPos[p + 2])
    .setRotation({ x: sQuat[q], y: sQuat[q + 1], z: sQuat[q + 2], w: sQuat[q + 3] })
    .setCollisionGroups(GRP_WORLD);
  const col = G.world.createCollider(desc);
  sCol[id] = col;
  nFixed++;
  G.collMap.set(col.handle, id);
}

// Split [0, nBase) into contiguous id ranges that are spatially compact: runs of one building, merged with the
// next run while the group stays within `lim` metres and a sane instance count.
function planBatches() {
  const out = [];
  let a = 0;
  while (a < nBase) {
    const bld = sBld[a], lim = bld < 0 ? 320 : 64;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9, e = a;
    while (e < nBase) {
      // extent of the next run (same building id)
      let r = e, rx0 = x0, rx1 = x1, rz0 = z0, rz1 = z1;
      const rb = sBld[e];
      if ((rb < 0) !== (bld < 0)) break;
      while (r < nBase && sBld[r] === rb && (rb >= 0 || r === e)) {
        const x = sPos[r * 3], z = sPos[r * 3 + 2];
        if (x < rx0) rx0 = x; if (x > rx1) rx1 = x; if (z < rz0) rz0 = z; if (z > rz1) rz1 = z;
        r++;
      }
      if (e > a && (rx1 - rx0 > lim || rz1 - rz0 > lim || r - a > 6000)) break;
      x0 = rx0; x1 = rx1; z0 = rz0; z1 = rz1; e = r;
    }
    out.push([a, e]);
    a = e;
  }
  return out;
}
function makeBatch(base, material, a, e, cull) {
  const geo = new THREE.BufferGeometry();
  geo.setIndex(base.index);
  geo.setAttribute('position', base.attributes.position);
  geo.setAttribute('normal', base.attributes.normal);
  geo.setAttribute('uv', base.attributes.uv);
  geo.setAttribute('aInfo', new THREE.InstancedBufferAttribute(sInfo.subarray(a * 4, e * 4), 4));
  geo.setAttribute('aUV', new THREE.InstancedBufferAttribute(sUV.subarray(a * 4, e * 4), 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aWin', new THREE.InstancedBufferAttribute(sWin.subarray(a * 4, e * 4), 4));
  geo.setAttribute('aTint', new THREE.InstancedBufferAttribute(sTint.subarray(a * 3, e * 3), 3));
  const m = new THREE.InstancedMesh(geo, material, 0);
  m.count = e - a;
  m.instanceMatrix = new THREE.InstancedBufferAttribute(sMat.subarray(a * 16, e * 16), 16).setUsage(THREE.DynamicDrawUsage);
  m.boundingSphere = new THREE.Sphere();
  m.cullable = cull;
  m.frustumCulled = cull && culling;
  m.castShadow = true;
  m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  return { mesh: m, a, e, x0: 1e9, y0: 1e9, z0: 1e9, x1: -1e9, y1: -1e9, z1: -1e9, bd: false, dirty: false, mMin: 1e9, mMax: -1, aMin: 1e9, aMax: -1 };
}
function fitBounds(b) {
  b.bd = false;
  if (b.x1 < b.x0) return;
  const s = b.mesh.boundingSphere;
  s.center.set((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, (b.z0 + b.z1) / 2);
  s.radius = 0.5 * Math.hypot(b.x1 - b.x0, b.y1 - b.y0, b.z1 - b.z0);
}

// Recompute a batch's bounds from the pieces in it (they only ever grow otherwise).
function refitBounds(b) {
  b.x0 = b.y0 = b.z0 = 1e9; b.x1 = b.y1 = b.z1 = -1e9;
  for (let id = b.a; id < b.e; id++) {
    if (sState[id] === ST.DEAD) continue;
    const p = id * 3, r = 0.5 * Math.hypot(sSize[p], sSize[p + 1], sSize[p + 2]);
    const x = sPos[p], y = sPos[p + 1], z = sPos[p + 2];
    if (x - r < b.x0) b.x0 = x - r; if (x + r > b.x1) b.x1 = x + r;
    if (y - r < b.y0) b.y0 = y - r; if (y + r > b.y1) b.y1 = y + r;
    if (z - r < b.z0) b.z0 = z - r; if (z + r > b.z1) b.z1 = z + r;
  }
  if (b.x1 < b.x0) b.mesh.boundingSphere.radius = 0;
  fitBounds(b);
}

// Build GPU buffers + fixed colliders once the whole city has been generated.
export function finalize(scene, material) {
  nBase = nSegs;
  total = nBase + CHUNK_CAP;
  const base = new THREE.BoxGeometry(1, 1, 1);
  segBatch = new Uint16Array(total);
  for (const [a, e] of planBatches()) {
    const bi = batches.length;
    batches.push(makeBatch(base, material, a, e, true));
    for (let id = a; id < e; id++) segBatch[id] = bi;
  }
  // loose rubble: a ring of slots, drawn in runs. A run is filled within a short time, so mostly in one place.
  for (let a = nBase; a < total; a += CHUNK_RUN) {
    const e = Math.min(a + CHUNK_RUN, total), bi = batches.length;
    const b = makeBatch(base, material, a, e, true);
    b.mesh.count = 0;
    batches.push(b); chunkBatches.push(b);
    for (let id = a; id < e; id++) segBatch[id] = bi;
  }
  for (let id = 0; id < nBase; id++) {
    writeMatrix(id);
    gridAdd(id);
  }
  for (let id = nBase; id < total; id++) { sState[id] = ST.DEAD; hideMatrix(id); }
  for (const b of batches) { fitBounds(b); b.dirty = false; b.mMin = b.aMin = 1e9; b.mMax = b.aMax = -1; scene.add(b.mesh); }
  dirtyBatches.length = 0;
  G.segBatches = batches;
}
// debug / verification switch: draw every batch regardless of the view frustum
export function setCulling(on) { culling = !!on; for (const b of batches) b.mesh.frustumCulled = b.mesh.cullable && culling; }

export const segOfCollider = (handle) => G.collMap.get(handle);

// ---- state transitions ------------------------------------------------------------------------------
function detach(id) {
  const col = sCol[id];
  if (col) { if (!sBody[id]) nFixed--; G.collMap.delete(col.handle); G.world.removeCollider(col, false); sCol[id] = null; }
  const body = sBody[id];
  if (body) { G.world.removeRigidBody(body); sBody[id] = null; }
  gridRemove(id);
  const st = sState[id];
  if (st === ST.DYN) listRemove(dyn, id);
  else if (st === ST.GHOST) listRemove(ghosts, id);
}
function listRemove(list, id) {
  const i = sIdx[id];
  if (i < 0) return;
  const last = list[list.length - 1];
  list[i] = last; sIdx[last] = i; list.pop(); sIdx[id] = -1;
}
function kill(id) {
  if (sState[id] === ST.DEAD) return;
  detach(id);
  sState[id] = ST.DEAD;
  hideMatrix(id);
}
function pickVictim() {
  // free a pool slot: prefer old, slow bodies
  let best = -1, bs = 1e9;
  const n = Math.min(dyn.length, 60);
  for (let i = 0; i < n; i++) {
    const id = dyn[i];
    const sc = sPrevSp[id] - (G.time - sBorn[id]) * 0.4;
    if (sc < bs) { bs = sc; best = id; }
  }
  return bs < 2.5 ? best : -1;
}
function makeDynamic(id, vx, vy, vz, wx, wy, wz) {
  if (sState[id] === ST.DEAD) return false;
  if (dyn.length >= MAX_DYN) {
    const v = pickVictim();
    if (v >= 0) freeze(v);
    else { makeGhost(id, vx, vy, vz, wx, wy, wz); return false; }
  }
  detach(id);
  const R = G.RAPIER, p = id * 3, q = id * 4;
  const bd = R.RigidBodyDesc.dynamic()
    .setTranslation(sPos[p], sPos[p + 1], sPos[p + 2])
    .setRotation({ x: sQuat[q], y: sQuat[q + 1], z: sQuat[q + 2], w: sQuat[q + 3] })
    .setLinvel(vx, vy, vz)
    .setAngvel({ x: wx, y: wy, z: wz })
    .setLinearDamping(0.03)
    .setAngularDamping(0.5);
  const body = G.world.createRigidBody(bd);
  const k = 0.95;
  const cd = R.ColliderDesc.cuboid(Math.max(sSize[p] * 0.5 * k, 0.03), Math.max(sSize[p + 1] * 0.5 * k, 0.03), Math.max(sSize[p + 2] * 0.5 * k, 0.03))
    .setDensity(sType[id] === T.AWNING ? 0.1 : 1.0)
    .setFriction(0.85)
    .setRestitution(0.04)
    .setCollisionGroups(GRP_DEBRIS);
  const col = G.world.createCollider(cd, body);
  sBody[id] = body; sCol[id] = col;
  G.collMap.set(col.handle, id);
  sState[id] = ST.DYN; sIdx[id] = dyn.length; dyn.push(id);
  sBorn[id] = G.time; sPrevSp[id] = Math.hypot(vx, vy, vz);
  return true;
}
function makeGhost(id, vx, vy, vz, wx, wy, wz) {
  if (sState[id] === ST.DEAD) return;
  detach(id);
  sState[id] = ST.GHOST; sIdx[id] = ghosts.length; ghosts.push(id);
  const p = id * 3;
  sVel[p] = vx; sVel[p + 1] = vy; sVel[p + 2] = vz;
  sAng[p] = wx; sAng[p + 1] = wy; sAng[p + 2] = wz;
  sBorn[id] = G.time; sHits[id] = 0;
}
function nearPlayer(id, m) {
  const pp = G.playerPos;
  if (!pp) return false;
  const p = id * 3;
  const r = Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) * 0.6 + m;
  return Math.abs(sPos[p] - pp.x) < r && Math.abs(sPos[p + 2] - pp.z) < r && Math.abs(sPos[p + 1] - pp.y) < r + 1;
}
function freeze(id) {
  const body = sBody[id];
  if (body) {
    const t = body.translation(), r = body.rotation();
    const p = id * 3, q = id * 4;
    sPos[p] = t.x; sPos[p + 1] = t.y; sPos[p + 2] = t.z;
    sQuat[q] = r.x; sQuat[q + 1] = r.y; sQuat[q + 2] = r.z; sQuat[q + 3] = r.w;
  }
  detach(id);
  sState[id] = ST.FROZEN;
  sNoCol[id] = nearPlayer(id, 1.0) || sType[id] === T.AWNING ? 1 : 0;
  gridAdd(id);
  writeMatrix(id);
}

function allocChunk(type, x, y, z, q, sx, sy, sz, tint, seed, style) {
  const slot = chunkNext++ % CHUNK_CAP, id = nBase + slot;
  const run = (slot / CHUNK_RUN) | 0, cb = chunkBatches[run];
  if (slot % CHUNK_RUN === 0) {
    // the ring has moved on to the next run: the one just filled holds one stretch of time, usually one place,
    // so shrink its bounds back to what is in it now
    refitBounds(chunkBatches[(run + chunkBatches.length - 1) % chunkBatches.length]);
  }
  if (chunkNext <= CHUNK_CAP) cb.mesh.count = slot - run * CHUNK_RUN + 1;   // draw only the slots that have ever been used
  if (sState[id] !== ST.DEAD) kill(id);
  setSeg(id, { type, bld: -1, floor: 0, x, y, z, q, sx, sy, sz, tint, seed, style: style || 0, flags: 0 });
  markA(id);
  return id;
}

function shatterGlass(id, bx, by, bz) {
  const gi = sGlass[id];
  if (gi < 0) return;
  sGlass[id] = -1;
  G.stats.glass++;
  if (G.glass) G.glass.shatter(gi, bx, by, bz);
}

// ---- breaking things up --------------------------------------------------------------------------------
// Shatter pattern: cut a box into up to `n` boxes by repeated off-centre cuts across the longest edge of a piece.
// Cutting the largest piece less than half the time leaves a few big slabs among many small blocks, instead of
// an even grid. Result: `cut` holds (centre xyz, size xyz) per piece in the box's own frame; returns the count.
const CUT_MAX = 28;
const cut = new Float32Array(6 * CUT_MAX);
function shatterPattern(sx, sy, sz, n, minEdge) {
  cut[0] = 0; cut[1] = 0; cut[2] = 0; cut[3] = sx; cut[4] = sy; cut[5] = sz;
  let m = 1;
  n = Math.min(n, CUT_MAX);
  for (let guard = n * 3; m < n && guard > 0; guard--) {
    let pick = 0;
    if (rnd() < 0.42) { let bv = -1; for (let i = 0; i < m; i++) { const v = cut[i * 6 + 3] * cut[i * 6 + 4] * cut[i * 6 + 5]; if (v > bv) { bv = v; pick = i; } } }
    else pick = (rnd() * m) | 0;
    const o = pick * 6;
    let ax = 0;
    if (cut[o + 4] > cut[o + 3 + ax]) ax = 1;
    if (cut[o + 5] > cut[o + 3 + ax]) ax = 2;
    const L = cut[o + 3 + ax];
    if (L < minEdge) continue;
    const a = L * (0.24 + rnd() * 0.52), b2 = L - a, c = cut[o + ax], d = m * 6;
    cut.copyWithin(d, o, o + 6);
    cut[o + ax] = c - L / 2 + a / 2; cut[o + 3 + ax] = a;
    cut[d + ax] = c + L / 2 - b2 / 2; cut[d + 3 + ax] = b2;
    m++;
  }
  return m;
}
const rq = [0, 0, 0, 1];
function randQuat(o) {
  const u = rnd(), a = rnd() * 6.2832, b = rnd() * 6.2832, s1 = Math.sqrt(1 - u), s2 = Math.sqrt(u);
  o[0] = s1 * Math.sin(a); o[1] = s1 * Math.cos(a); o[2] = s2 * Math.sin(b); o[3] = s2 * Math.cos(b);
  return o;
}
// Orientation for a box at rest: thinnest side up, random heading, a little tilt.
function flatQuat(q, sx, sy, sz, tiltMax) {
  const yaw = rnd() * 6.283, tilt = (rnd() - 0.5) * tiltMax;
  let bx = 0, by = 0, bz = 0, bw = 1;
  if (sz <= sx && sz <= sy) { bx = -Math.SQRT1_2; bw = Math.SQRT1_2; } // thin z -> up
  else if (sx <= sy && sx <= sz) { bz = Math.SQRT1_2; bw = Math.SQRT1_2; } // thin x -> up
  const hy = Math.sin(yaw / 2), cy2 = Math.cos(yaw / 2), ht = Math.sin(tilt / 2), ct = Math.cos(tilt / 2);
  // q = yaw * tiltX * base
  const ax = cy2 * ht, ay = hy * ct, az = -hy * ht, aw = cy2 * ct;
  sQuat[q] = aw * bx + ax * bw + ay * bz - az * by;
  sQuat[q + 1] = aw * by - ax * bz + ay * bw + az * bx;
  sQuat[q + 2] = aw * bz + ax * by - ay * bx + az * bw;
  sQuat[q + 3] = aw * bw - ax * bx - ay * by - az * bz;
}
// What a segment's rubble is made of: brick (CHUNK), or stone / concrete (CHUNKC; style 1 = it carries the facade
// colour, for limestone and painted stucco walls). Fills `rub`.
const LIME = [0.58, 0.5, 0.36];
const WOOD = [0.17, 0.10, 0.05];
const rub = { type: 0, style: 0, tint: [0, 0, 0] };
function rubbleOf(id) {
  const t = sType[id], p = id * 3, st = sInfo[id * 4 + 1];
  const tint = rub.tint;
  tint[0] = sTint[p]; tint[1] = sTint[p + 1]; tint[2] = sTint[p + 2];
  rub.style = 0;
  if (t === T.CHUNK || t === T.CHUNKC) { rub.type = t; rub.style = st; }
  else if (t === T.TRIM) {
    // facade trim: dressed stone unless it is a painted or brick piece (flag 1 = stone)
    rub.type = T.CHUNKC; rub.style = 1;
    if (sInfo[id * 4 + 2] & 1) { tint[0] = LIME[0]; tint[1] = LIME[1]; tint[2] = LIME[2]; }
  }
  else if (t === T.SLAB && st !== 1 && !(sInfo[id * 4 + 2] & 16)) {
    // the upper floors of the old blocks are timber: boards on joists with a plaster ceiling (towers and roofs are concrete)
    rub.type = T.CHUNKC; rub.style = 2; tint[0] = WOOD[0]; tint[1] = WOOD[1]; tint[2] = WOOD[2];
  }
  else if (t === T.SLAB || t === T.CONTEXT || t === T.METAL || (t === T.PILLAR && (sInfo[id * 4 + 2] & 256))) rub.type = T.CHUNKC;
  else if ((t === T.WALL || t === T.PILLAR) && (st === 1 || st === 2)) {
    rub.type = T.CHUNKC; rub.style = 1;
    if (st === 1) { tint[0] = LIME[0]; tint[1] = LIME[1]; tint[2] = LIME[2]; }
  } else rub.type = T.CHUNK;
  return rub;
}
// Per-piece colour: lighter or darker, and some pieces dusted grey.
const tt = [0, 0, 0];
function pieceTint(t) {
  const k = 0.76 + rnd() * 0.32, d = rnd() < 0.3 ? rnd() * 0.45 : 0;
  tt[0] = (t[0] * (1 - d) + 0.4 * d) * k; tt[1] = (t[1] * (1 - d) + 0.36 * d) * k; tt[2] = (t[2] * (1 - d) + 0.3 * d) * k;
  return tt;
}
const farFromCamera = (x, z, d) => { const c = G.camera && G.camera.position; return c ? Math.hypot(x - c.x, z - c.z) > d : false; };

// Grit: `n` small bits thrown from random points of a box (half extents hx,hy,hz in the frame of `tq`). Sizes follow
// a power law, so most are pebbles and a few are fist- to head-sized. A token bucket keeps a big collapse from
// flooding the rubble ring.
let gritBudget = 3000;
function grit(type, style, px, py, pz, hx, hy, hz, n, tint, vx, vy, vz, spread) {
  n = Math.min(n, gritBudget | 0);
  gritBudget -= n;
  for (let i = 0; i < n; i++) {
    qRot(tq, (rnd() * 2 - 1) * hx, (rnd() * 2 - 1) * hy, (rnd() * 2 - 1) * hz, tv);
    const s = Math.min(0.5, 0.11 / Math.pow(1 - rnd() * 0.97, 0.6));
    const k = 0.35 + rnd() * 0.75;   // grit is light: air drag keeps it slower and lower than the blocks
    const c = allocChunk(type, px + tv[0], py + tv[1], pz + tv[2], randQuat(rq), s * (0.6 + rnd() * 0.8), s * (0.45 + rnd() * 0.6), s * (0.6 + rnd() * 0.8), pieceTint(tint), rnd(), style);
    sBit[c] = 1;
    makeGhost(c, vx * k + (rnd() - 0.5) * spread, Math.min(vy * k + (rnd() - 0.3) * spread, 11), vz * k + (rnd() - 0.5) * spread, (rnd() - 0.5) * 16, (rnd() - 0.5) * 16, (rnd() - 0.5) * 16);
    writeMatrix(c);
  }
}

// Break a segment apart. `fine` 0..1 sets how far the break-up goes: near 0 a few big slabs, near 1 many blocks of
// every size plus a spray of grit. Pieces fly as rigid bodies while the pool allows; the small ones, and everything
// once the pool is busy, fly as light bouncing bits.
const RIGID_FRAGS = 400;
const tq = [0, 0, 0, 1];
function fracture(id, vx, vy, vz, spread, ghostOnly, fine) {
  if (fine === undefined) fine = 0.5;
  const p = id * 3, q = id * 4;
  const sx = sSize[p], sy = sSize[p + 1], sz = sSize[p + 2];
  tq[0] = sQuat[q]; tq[1] = sQuat[q + 1]; tq[2] = sQuat[q + 2]; tq[3] = sQuat[q + 3];
  const R = rubbleOf(id), type = R.type, style = R.style, tint = [R.tint[0], R.tint[1], R.tint[2]];
  const px = sPos[p], py = sPos[p + 1], pz = sPos[p + 2];
  kill(id);   // free it now: allocating pieces below may recycle this very slot
  const far = farFromCamera(px, pz, 150);
  const volK = Math.min(1.7, Math.max(0.55, Math.cbrt(sx * sy * sz) / 0.95));
  let n = Math.round((2 + fine * 10) * volK);
  n = Math.max(sx > 0.6 || sy > 0.6 || sz > 0.6 ? 2 : 1, Math.min(n, far ? 3 : 22));
  const m = shatterPattern(sx, sy, sz, n, 0.5);
  for (let i = 0; i < m; i++) {
    const o = i * 6;
    const md = Math.max(cut[o + 3], cut[o + 4], cut[o + 5]);
    const small = md < 0.75;
    qRot(tq, cut[o], cut[o + 1], cut[o + 2], tv);
    const x = px + tv[0], y = py + tv[1], z = pz + tv[2];
    // part of every break is simply crushed: those pieces leave nothing but grit
    if (m > 2 && rnd() < (small ? 0.28 : 0.07) + fine * 0.12) {
      if (!far) grit(type, style, x, y, z, cut[o + 3] * 0.4, cut[o + 4] * 0.4, cut[o + 5] * 0.4, 2 + ((rnd() * 3) | 0), tint, vx, vy, vz, spread);
      continue;
    }
    const cx = Math.max(cut[o + 3] * (0.8 + rnd() * 0.17), 0.1), cy = Math.max(cut[o + 4] * (0.8 + rnd() * 0.17), 0.1), cz = Math.max(cut[o + 5] * (0.85 + rnd() * 0.15), 0.1);
    // a brick wall also sheds some plaster and concrete
    const plain = type === T.CHUNK && rnd() < 0.16;
    const c = allocChunk(plain ? T.CHUNKC : type, x, y, z, tq, cx, cy, cz, pieceTint(tint), rnd(), plain ? 0 : style);
    // small pieces are thrown harder and scatter wider than slabs
    const kick = small ? 1.1 : md > 1.6 ? 0.8 : 1;
    const k = kick * (0.8 + rnd() * 0.4), sp = spread * kick;
    const ux = vx * k + (rnd() - 0.5) * sp, uy = vy * k + (rnd() - 0.3) * sp, uz = vz * k + (rnd() - 0.5) * sp;
    const w = (spread * 0.6 + 1) * (small ? 2.2 : 1);
    const wx = (rnd() - 0.5) * w, wy = (rnd() - 0.5) * w, wz = (rnd() - 0.5) * w;
    // rigid bodies are what costs: blocks get one while the pool is under half full, small pieces only when it is nearly empty
    const rigid = !ghostOnly && (md >= 0.55 ? dyn.length < RIGID_FRAGS : md >= 0.3 && dyn.length < 120);
    if (!rigid || !makeDynamic(c, ux, uy, uz, wx, wy, wz)) {
      if (md < 1.1) sBit[c] = 1;
      if (sState[c] !== ST.GHOST) makeGhost(c, ux, uy, uz, wx, wy, wz);
    }
    writeMatrix(c);
  }
  if (!far) grit(type, style, px, py, pz, sx * 0.5, sy * 0.5, sz * 0.5, Math.round((4 + fine * 14) * volK), tint, vx, vy, vz, spread);
}

// Called whenever a segment stops being part of the standing structure.
function onGone(id, bx, by, bz) {
  const b = sBld[id];
  if (b >= 0) {
    dirtyB.add(b);
    const B = buildings[b];
    B.lost++;
    G.stats.segsDestroyed++;
  }
  shatterGlass(id, bx, by, bz);
  wakeAbove(id);
}
function releaseDeps(id, vx, vy, vz) {
  const d = sDeps[id];
  if (!d) return;
  for (let i = 0; i < d.length; i++) {
    const c = d[i];
    if (sState[c] !== ST.STATIC) continue;
    if (sType[c] === T.TRIM) {
      // sills, lintels and piers come away with the wall they are fixed to and drop as loose pieces; in a full
      // collapse most are simply lost in the falling mass
      const B = sBld[c] >= 0 ? buildings[sBld[c]] : null;
      if (B && B.collapsing && rnd() < 0.6) { kill(c); continue; }
      makeGhost(c, vx * 0.6 + (rnd() - 0.5) * 1.5, vy * 0.6, vz * 0.6 + (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 4, (rnd() - 0.5) * 4, (rnd() - 0.5) * 4);
      continue;
    }
    releaseDeps(c, vx, vy, vz);
    if (sBld[c] >= 0) { buildings[sBld[c]].lost++; G.stats.segsDestroyed++; }
    makeDynamic(c, vx * 0.6 + (rnd() - 0.5), vy * 0.6, vz * 0.6 + (rnd() - 0.5), (rnd() - 0.5) * 3, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3);
    wakeAbove(c);
  }
}
// Rubble that came to rest on something that just moved must fall again.
function wakeAbove(id) {
  const p = id * 3;
  const r = Math.max(sSize[p], sSize[p + 2]) * 0.5 + 1.6;
  const x = sPos[p], y = sPos[p + 1], z = sPos[p + 2];
  const top = y + sSize[p + 1] * 0.5;
  const l = gridQuery(x, z, r);
  for (let i = 0; i < l.length; i++) {
    const o = l[i];
    if (sState[o] !== ST.FROZEN || sPend[o]) continue;
    const op = o * 3;
    if (sBit[o] && sPos[op + 1] < pileAt(sPos[op], sPos[op + 2]) + 0.6) continue;   // grit already on the ground
    if (sPos[op + 1] < y - 0.4 || sPos[op + 1] > top + 5) continue;
    if (Math.abs(sPos[op] - x) > r || Math.abs(sPos[op + 2] - z) > r) continue;
    if (sPos[op + 1] < 0.9 && pileAt(sPos[op], sPos[op + 2]) < 0.3 && sPos[op + 1] < y) continue;
    schedule(o, G.time + 0.06 + rnd() * 0.1, 0);
  }
}

// ---- scheduled structural releases --------------------------------------------------------------------
let schT = new Float32Array(8192), schId = new Int32Array(8192), schMode = new Uint8Array(8192), schN = 0;
function schedule(id, t, mode) {
  if (sPend[id]) return;
  if (schN >= schT.length) {
    const n = schT.length * 2;
    const a = new Float32Array(n), b = new Int32Array(n), c = new Uint8Array(n);
    a.set(schT); b.set(schId); c.set(schMode); schT = a; schId = b; schMode = c;
  }
  sPend[id] = 1; schT[schN] = t; schId[schN] = id; schMode[schN] = mode; schN++;
}
function doRelease(id, mode) {
  const st = sState[id];
  if (st !== ST.STATIC && st !== ST.FROZEN) return;
  const p = id * 3;
  const x = sPos[p], y = sPos[p + 1], z = sPos[p + 2];
  let vx = (rnd() - 0.5) * 0.8, vy = -rnd() * 0.8, vz = (rnd() - 0.5) * 0.8;
  let wx = (rnd() - 0.5) * 0.7, wy = (rnd() - 0.5) * 0.3, wz = (rnd() - 0.5) * 0.7;
  const B = sBld[id] >= 0 ? buildings[sBld[id]] : null;
  let wantDyn = true;
  if (st === ST.FROZEN) { wantDyn = !sNoCol[id] && dyn.length < MAX_DYN - 20; }
  else if (B) {
    if (mode === 1) {
      const k = Math.min(1.0 + 0.3 * (sFloor[id] - B.failFloor), 6.5);
      vx += B.leanX * k; vz += B.leanZ * k; vy -= 1.5;
      wx += B.leanZ * 0.35; wz -= B.leanX * 0.35;
    } else if (mode === 2) {
      const dx = x - B.cx, dz = z - B.cz, l = Math.hypot(dx, dz) || 1;
      vx += (dx / l) * 2.6; vz += (dz / l) * 2.6; vy -= 2;
    } else {
      // local failure: sag outward a little
      const dx = x - B.cx, dz = z - B.cz, l = Math.hypot(dx, dz) || 1;
      vx += (dx / l) * 0.6; vz += (dz / l) * 0.6;
    }
    if (mode >= 1) {
      const cam = G.camera.position;
      const dc = Math.hypot(x - cam.x, z - cam.z);
      if (B.dynBudget <= 0 || dyn.length > MAX_DYN - 30) wantDyn = false;
      else if (sType[id] === T.SLAB) wantDyn = rnd() < 0.3;
      else if (dc > 170) wantDyn = rnd() < 0.35;
      if (wantDyn) B.dynBudget--;
    }
  }
  if (st === ST.STATIC) {
    releaseDeps(id, vx, vy, vz);
    onGone(id, x, y - 3, z);
  } else if (!sBit[id]) wakeAbove(id);
  if (wantDyn) makeDynamic(id, vx, vy, vz, wx, wy, wz);
  else makeGhost(id, vx, vy - 1, vz, wx, wy, wz);
  if (st === ST.STATIC && G.fx) {
    if (rnd() < 0.3) G.fx.dust(x, y, z, 2.2 + rnd() * 2.5, 0.8);
    if (G.audio && rnd() < 0.25) G.audio.masonry(x, y, z, 0.6);
  }
}

// ---- structural integrity ---------------------------------------------------------------------------
let tA = new Uint8Array(4096), tB = new Uint8Array(4096), tC = new Uint8Array(4096), tD = new Uint8Array(4096), tE = new Int8Array(4096), tQ = new Int32Array(4096);
function ensureTmp(n) {
  if (tA.length >= n) return;
  tA = new Uint8Array(n); tB = new Uint8Array(n); tC = new Uint8Array(n); tD = new Uint8Array(n); tE = new Int8Array(n); tQ = new Int32Array(n);
}
function solve(B) {
  if (B.collapsing) return;
  const F = B.F, nS = B.ringW.length, nC = B.icol.length ? B.icol[0].length : 0, nCell = B.cellNbr.length / 4;
  ensureTmp(Math.max(nS, nC, nCell) + 4);
  const sup = tA, vs = tB, prev = tC, icS = tD, depth = tE, queue = tQ;
  const baseOK = !B.parent || (B.parent.roofOK && !B.parent.collapsing);
  let fail = -1, cap = 0;
  const now = G.time;
  for (let f = 0; f < F; f++) {
    const ring = B.ring[f];
    cap = 0;
    for (let j = 0; j < nS; j++) vs[j] = sState[ring[j]] === ST.STATIC && (f === 0 ? baseOK : prev[j]) ? 1 : 0;
    for (let j = 0; j < nS; j++) {
      if (vs[j]) { sup[j] = 1; continue; }
      if (sState[ring[j]] !== ST.STATIC) { sup[j] = 0; continue; }
      let L = false, R = false;
      for (let k = 1; k <= BRIDGE; k++) { const jj = (j - k + nS) % nS; if (sState[ring[jj]] !== ST.STATIC) break; if (vs[jj]) { L = true; break; } }
      for (let k = 1; k <= BRIDGE && L; k++) { const jj = (j + k) % nS; if (sState[ring[jj]] !== ST.STATIC) break; if (vs[jj]) { R = true; break; } }
      sup[j] = L && R ? 1 : 0;
    }
    for (let j = 0; j < nS; j++) {
      const id = ring[j];
      if (sState[id] === ST.STATIC) { if (sup[j]) cap += B.ringW[j]; else schedule(id, now + 0.05 + rnd() * 0.3, 0); }
    }
    if (nC) {
      const ic = B.icol[f];
      for (let c = 0; c < nC; c++) {
        const id = ic[c];
        const alive = sState[id] === ST.STATIC;
        const s = alive && (f === 0 ? baseOK : icS[c]);
        icS[c] = s ? 1 : 0;
        if (alive) { if (s) cap += PW; else schedule(id, now + 0.05 + rnd() * 0.3, 0); }
      }
    }
    // floor slab above this storey: must be within SLAB_SPAN cells of a supported wall / column
    const cells = B.slab[f];
    if (cells) {
      let qh = 0, qt = 0;
      for (let c = 0; c < nCell; c++) {
        depth[c] = -1;
        if (sState[cells[c]] !== ST.STATIC) continue;
        let anch = false;
        const a = B.cellAnch[c];
        for (let i = 0; i < a.length && !anch; i++) if (sup[a[i]]) anch = true;
        const ac = B.cellAnchC[c];
        for (let i = 0; i < ac.length && !anch; i++) if (icS[ac[i]]) anch = true;
        if (anch) { depth[c] = 0; queue[qt++] = c; }
      }
      while (qh < qt) {
        const c = queue[qh++];
        if (depth[c] >= SLAB_SPAN) continue;
        for (let k = 0; k < 4; k++) {
          const n = B.cellNbr[c * 4 + k];
          if (n >= 0 && depth[n] < 0 && sState[cells[n]] === ST.STATIC) { depth[n] = depth[c] + 1; queue[qt++] = n; }
        }
      }
      for (let c = 0; c < nCell; c++) if (depth[c] < 0 && sState[cells[c]] === ST.STATIC) schedule(cells[c], now + 0.1 + rnd() * 0.35, 0);
    }
    if (fail < 0 && cap < B.origCap[f] * COLLAPSE_RATIO) fail = f;
    for (let j = 0; j < nS; j++) prev[j] = sup[j];
  }
  const roofOK = cap >= B.origCap[F - 1] * 0.5 && fail < 0;
  if (roofOK !== B.roofOK) { B.roofOK = roofOK; for (const c of B.children) dirtyB.add(c.idx); }
  if (fail >= 0) collapseFrom(B, fail, 0);
}

function collapseFrom(B, f, tOff, lean) {
  if (B.collapsing) return;
  B.collapsing = true;
  G.stats.collapsed++;
  let lx = 0, lz = 0;
  if (lean) { lx = lean[0]; lz = lean[1]; }
  else {
    const ring = B.ring[f];
    for (let j = 0; j < ring.length; j++) if (sState[ring[j]] !== ST.STATIC) { lx += B.ringX[j] - B.cx; lz += B.ringZ[j] - B.cz; }
    const l = Math.hypot(lx, lz);
    if (l > 0.5) { lx /= l; lz /= l; } else { const a = rnd() * 6.283; lx = Math.cos(a); lz = Math.sin(a); }
  }
  B.leanX = lx; B.leanZ = lz; B.failFloor = f;
  B.dynBudget = Math.max(60, Math.min(420, MAX_DYN - dyn.length - 80));
  const t0 = G.time + 0.1 + tOff;
  const segs = B.segs;
  let n = 0;
  for (let i = 0; i < segs.length; i++) {
    const id = segs[i];
    if (sState[id] !== ST.STATIC || sPend[id]) continue;
    const fl = sFloor[id];
    const t = fl >= f ? t0 + (fl - f) * 0.05 + rnd() * 0.14 : t0 + 0.45 + (f - fl) * 0.30 + rnd() * 0.22;
    schedule(id, t, fl >= f ? 1 : 2);
    n++;
  }
  B.dustUntil = G.time + 2.5 + B.F * 0.4;
  B.moundTint = [sTint[segs[0] * 3], sTint[segs[0] * 3 + 1], sTint[segs[0] * 3 + 2]];
  if (G.audio) G.audio.collapse(B.cx, 6, B.cz, Math.min(1, n / 500 + 0.35), 2 + B.F * 0.35);
  if (G.onCollapse) G.onCollapse(B);
  for (const c of B.children) collapseFrom(c, 0, (B.F - f) * 0.05, [lx, lz]);
}

// ---- blast damage ---------------------------------------------------------------------------------
function distBox(id, x, y, z) {
  const p = id * 3, q = id * 4;
  tq[0] = -sQuat[q]; tq[1] = -sQuat[q + 1]; tq[2] = -sQuat[q + 2]; tq[3] = sQuat[q + 3];
  qRot(tq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], tv);
  const dx = Math.max(Math.abs(tv[0]) - sSize[p] * 0.5, 0), dy = Math.max(Math.abs(tv[1]) - sSize[p + 1] * 0.5, 0), dz = Math.max(Math.abs(tv[2]) - sSize[p + 2] * 0.5, 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
const breakList = [];
export function blast(x, y, z, R, P) {
  const Rg = R * 2.2;
  activate(x, z, Rg + 8, true);
  const l = gridQuery(x, z, Rg + 6).slice();
  breakList.length = 0;
  for (let i = 0; i < l.length; i++) {
    const id = l[i];
    const st = sState[id];
    if (st !== ST.STATIC && st !== ST.FROZEN) continue;
    const p = id * 3;
    if (Math.abs(sPos[p + 1] - y) > Rg + 6) continue;
    const d = distBox(id, x, y, z);
    if (st === ST.FROZEN) {
      if (d < R * 0.9) breakList.push(id, d);
      continue;
    }
    if (d < Rg && sGlass[id] >= 0 && G.glass && G.glass.crack(sGlass[id], x, y, z)) G.stats.glass++;
    if (d >= R) continue;
    const f = 1 - d / R;
    if (sType[id] === T.CONTEXT) { sUV[id * 4 + 2] = Math.min(1, sUV[id * 4 + 2] + f * 0.8); markA(id); continue; }
    sHp[id] -= P * f * f;
    if (sHp[id] <= 0) breakList.push(id, d);
    else { sUV[id * 4 + 2] = Math.min(1, sUV[id * 4 + 2] + f * 0.9); markA(id); }
  }
  const pk = Math.sqrt(P / 260);
  for (let i = 0; i < breakList.length; i += 2) {
    const id = breakList[i], d = breakList[i + 1];
    const st = sState[id];
    if (st !== ST.STATIC && st !== ST.FROZEN) continue;
    const p = id * 3;
    let dx = sPos[p] - x, dy = sPos[p + 1] - y, dz = sPos[p + 2] - z;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy = dy / dl + 0.3; dz /= dl;
    const f = Math.max(1 - d / R, 0);
    const sp = (5 + 21 * f) * pk;
    const vx = dx * sp, vy = dy * sp, vz = dz * sp;
    const type = sType[id];
    if (st === ST.FROZEN) {
      wakeAbove(id);
      if (sBit[id]) {
        // loose grit is thrown again, or vaporised next to the charge
        if (d < R * 0.18 && rnd() < 0.4) { kill(id); continue; }
        const k = 0.5 + rnd() * 0.9;
        makeGhost(id, vx * k, Math.abs(vy) * k * 0.7 + 2 + rnd() * 4, vz * k, rnd() * 16 - 8, rnd() * 16 - 8, rnd() * 16 - 8);
        continue;
      }
      if (sNoCol[id] && d > R * 0.4) makeGhost(id, vx * 0.4, Math.abs(vy) * 0.5 + 2, vz * 0.4, rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2);
      else if (d < R * 0.25 && rnd() < 0.5) { if (G.fx) G.fx.dust(sPos[p], sPos[p + 1], sPos[p + 2], 2, 0.8); kill(id); }
      else if (d < R * 0.55 && (type <= T.SLAB || type === T.CHUNK || type === T.CHUNKC) && Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) > 0.9) fracture(id, vx * 0.8, vy * 0.8 + 2, vz * 0.8, 4 * pk + 2, false, 0.5);   // rubble breaks down further
      else makeDynamic(id, vx * 0.8, vy * 0.8 + 2, vz * 0.8, rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4);
      continue;
    }
    if (type === T.TRIM) { fracture(id, vx, vy, vz, 4 * pk + 2, true, 0.35); continue; }
    releaseDeps(id, vx, vy, vz);
    onGone(id, x, y, z);
    sUV[id * 4 + 2] = Math.min(1, 0.35 + f * 0.6); markA(id);
    if (type === T.CORNICE || type === T.AWNING || type === T.TILE || type === T.METAL || type === T.SIGN || type === T.MARQUEE) {
      makeDynamic(id, vx, vy, vz, rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4);
    } else if (d < R * 0.2) {
      if (G.fx) G.fx.dust(sPos[p], sPos[p + 1], sPos[p + 2], 3.5, 1);
      fracture(id, vx * 1.2, vy * 1.2, vz * 1.2, 9 * pk + 3, false, 1);
    } else if (d < R * 0.6) {
      fracture(id, vx, vy, vz, 5 * pk + 2, false, 0.78 - 0.55 * (d / R));
    } else if (rnd() < 0.8) {
      // edge of the blast: the panel cracks into a few slabs
      fracture(id, vx * 0.8, vy * 0.8, vz * 0.8, 3 * pk + 1.5, false, 0.1 + rnd() * 0.22);
    } else {
      makeDynamic(id, vx * 0.7, vy * 0.7, vz * 0.7, rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2);
    }
  }
  // push debris that is already flying
  for (let i = 0; i < dyn.length; i++) {
    const id = dyn[i], body = sBody[id];
    const t = body.translation();
    const dx = t.x - x, dy = t.y - y, dz = t.z - z;
    const d = Math.hypot(dx, dy, dz);
    if (d > R * 1.3 || d < 0.01) continue;
    const f = 1 - d / (R * 1.3);
    const sp = 20 * f * pk * body.mass();
    body.applyImpulse({ x: (dx / d) * sp, y: (dy / d + 0.35) * sp, z: (dz / d) * sp }, true);
    sBorn[id] = G.time;
  }
}

// ---- per-frame update --------------------------------------------------------------------------------
export function update(dt) {
  const now = G.time;
  // due structural releases (rate-limited so a tower collapse cascades over many frames)
  let budget = 150;
  for (let i = 0; i < schN && budget > 0; ) {
    if (schT[i] <= now) {
      const id = schId[i], m = schMode[i];
      schN--; schT[i] = schT[schN]; schId[i] = schId[schN]; schMode[i] = schMode[schN];
      sPend[id] = 0;
      doRelease(id, m);
      budget--;
    } else i++;
  }
  if (dirtyB.size) {
    const list = Array.from(dirtyB);
    dirtyB.clear();
    for (const b of list) solve(buildings[b]);
  }
  // collapse dust plumes
  if (G.fx) for (let i = 0; i < buildings.length; i++) {
    const B = buildings[i];
    if (B.dustUntil > now && rnd() < dt * 22) {
      const a = rnd() * 6.283, r = Math.sqrt(rnd()) * B.rad;
      G.fx.dust(B.cx + Math.cos(a) * r, B.baseY + rnd() * Math.min(B.height, 14), B.cz + Math.sin(a) * r, 5 + rnd() * 6, 1);
    }
    // the fines nobody simulates: heaps of crushed brick and dust build up across the footprint as it comes down
    if (B.dustUntil > now && (B.mounds | 0) < 9 + Math.min(B.rad, 14) && rnd() < dt * 4.5) {
      B.mounds = (B.mounds | 0) + 1;
      const a = rnd() * 6.283, r = Math.sqrt(rnd()) * B.rad * 0.95;
      G.fx.mound(B.cx + Math.cos(a) * r, B.cz + Math.sin(a) * r, 1.8 + rnd() * Math.min(B.rad * 0.3, 3.2), 0.3 + rnd() * 0.55, B.moundTint || [0.4, 0.3, 0.25]);
    }
  }
  // pooled rigid bodies -> instances
  const crowded = dyn.length > 520;
  for (let i = dyn.length - 1; i >= 0; i--) {
    const id = dyn[i], body = sBody[id];
    const t = body.translation(), r = body.rotation();
    const p = id * 3, q = id * 4;
    sPos[p] = t.x; sPos[p + 1] = t.y; sPos[p + 2] = t.z;
    sQuat[q] = r.x; sQuat[q + 1] = r.y; sQuat[q + 2] = r.z; sQuat[q + 3] = r.w;
    if (t.y < -30) { kill(id); continue; }
    activate(t.x, t.z, 5, true);
    const age = now - sBorn[id];
    const v = body.linvel();
    const sp = Math.hypot(v.x, v.y, v.z);
    // settle rubble back into cheap fixed geometry; sooner when the pool is crowded
    if (body.isSleeping() || (age > (crowded ? 2.2 : 4.5) && sp < (crowded ? 0.9 : 0.45)) || age > 16) { freeze(id); continue; }
    const type = sType[id];
    const prev = sPrevSp[id];
    if (prev > 5 && sp < prev * 0.55 && age > 0.15) {
      // slammed into something
      const whole = type <= T.SLAB;
      if ((whole && prev > 6.5) || (prev > 8.5 && (type === T.CHUNK || type === T.CHUNKC) && Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) > 1.0)) {
        // big piece: it breaks again, harder hits into smaller pieces
        if (G.fx) G.fx.dust(t.x, t.y, t.z, 3 + rnd() * 2, 0.9);
        if (G.audio) G.audio.rubble(t.x, t.y, t.z, 0.5);
        fracture(id, v.x, v.y, v.z, 2.5, false, 0.25 + Math.min(prev, 22) / 44);
        continue;
      }
      if (!sHits[id] && type <= T.CHUNKC) {
        // smaller piece: the first hard knock sheds some grit
        sHits[id] = 1;
        tq[0] = r.x; tq[1] = r.y; tq[2] = r.z; tq[3] = r.w;
        const R = rubbleOf(id);
        grit(R.type, R.style, t.x, t.y, t.z, sSize[p] * 0.4, sSize[p + 1] * 0.4, sSize[p + 2] * 0.4, 1 + ((rnd() * 3) | 0), [R.tint[0], R.tint[1], R.tint[2]], v.x * 0.5, 1.5 + rnd() * 2, v.z * 0.5, 3);
      }
    }
    sPrevSp[id] = sp;
    writeMatrix(id);
  }
  // ghosts: gravity only, settle on the rubble pile
  rayBudget = 260;
  gritBudget = Math.min(3000, gritBudget + dt * 2200);
  for (let i = ghosts.length - 1; i >= 0; i--) {
    const id = ghosts[i];
    if (sBit[id]) { stepBit(id, dt); continue; }
    const p = id * 3, q = id * 4;
    sVel[p + 1] -= GRAV * dt;
    sPos[p] += sVel[p] * dt; sPos[p + 1] += sVel[p + 1] * dt; sPos[p + 2] += sVel[p + 2] * dt;
    const wx = sAng[p] * dt * 0.5, wy = sAng[p + 1] * dt * 0.5, wz = sAng[p + 2] * dt * 0.5;
    const x = sQuat[q], y = sQuat[q + 1], z = sQuat[q + 2], w = sQuat[q + 3];
    let nx = x + wx * w + wy * z - wz * y, ny = y + wy * w + wz * x - wx * z, nz = z + wz * w + wx * y - wy * x, nw = w - wx * x - wy * y - wz * z;
    const il = 1 / Math.hypot(nx, ny, nz, nw);
    sQuat[q] = nx * il; sQuat[q + 1] = ny * il; sQuat[q + 2] = nz * il; sQuat[q + 3] = nw * il;
    const thin = Math.min(sSize[p], sSize[p + 1], sSize[p + 2]);
    const gy = pileAt(sPos[p], sPos[p + 2]) + thin * 0.5;
    if (sPos[p + 1] <= gy && sVel[p + 1] < 0) land(id, gy);
    else writeMatrix(id);
  }
  if (G.playerPos) activate(G.playerPos.x, G.playerPos.z, 36, false);
  pumpActivation();
  flush();
}
// Light rubble in flight: ballistic, bounces off whatever a short ray along its path finds (walls, floors, cars)
// and off the rubble height field, skids, then stays where it stops.
const BIT_RAY = (0xffff << 16) | 0x0011;   // world + vehicles; not other debris, not the player
let bitRay = null, rayBudget = 0;
function stepBit(id, dt) {
  const p = id * 3, q = id * 4;
  let vx = sVel[p], vy = sVel[p + 1] - GRAV * dt, vz = sVel[p + 2];
  let x = sPos[p], y = sPos[p + 1], z = sPos[p + 2];
  const half = Math.min(sSize[p], sSize[p + 1], sSize[p + 2]) * 0.5;
  let hit = false, nx = 0, ny = 1, nz = 0;
  if (rayBudget > 0 && vx * vx + vy * vy + vz * vz > 4) {
    rayBudget--;
    if (!bitRay) bitRay = new G.RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    const o = bitRay.origin, d = bitRay.dir;
    o.x = x; o.y = y; o.z = z; d.x = vx; d.y = vy; d.z = vz;
    const h = G.world.castRayAndGetNormal(bitRay, dt * 1.05, true, undefined, BIT_RAY);
    if (h && h.timeOfImpact > 1e-4) {
      const t = h.timeOfImpact, n = h.normal;
      nx = n.x; ny = n.y; nz = n.z;
      x += vx * t + nx * (half + 0.01); y += vy * t + ny * (half + 0.01); z += vz * t + nz * (half + 0.01);
      hit = true;
    }
  }
  if (!hit) {
    x += vx * dt; y += vy * dt; z += vz * dt;
    const gy = pileAt(x, z) + half;
    if (y <= gy && vy < 0) { y = gy; hit = true; nx = 0; ny = 1; nz = 0; }
  }
  if (y < -20 || G.time - sBorn[id] > 14) { kill(id); return; }   // lost, or still rattling around after 14 s
  let rest = false;
  if (hit) {
    const vn = vx * nx + vy * ny + vz * nz;
    if (vn < 0) {
      // bounce: lose most of the normal speed, some of the sliding speed
      const e = 0.16 + rnd() * 0.22, f = 0.62;
      const tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
      vx = tx * f - e * vn * nx; vy = ty * f - e * vn * ny; vz = tz * f - e * vn * nz;
      sAng[p] = sAng[p] * 0.5 + (rnd() - 0.5) * 6; sAng[p + 1] = sAng[p + 1] * 0.5 + (rnd() - 0.5) * 6; sAng[p + 2] = sAng[p + 2] * 0.5 + (rnd() - 0.5) * 6;
      if (vn < -1.5 && sHits[id] < 250) sHits[id]++;
      if (ny > 0.55 && (sHits[id] > 4 || (vn > -2.4 && tx * tx + tz * tz < 4))) rest = true;
    }
  }
  sPos[p] = x; sPos[p + 1] = y; sPos[p + 2] = z;
  if (rest) {
    listRemove(ghosts, id);
    flatQuat(q, sSize[p], sSize[p + 1], sSize[p + 2], 0.7);
    sState[id] = ST.FROZEN; sNoCol[id] = 1;
    gridAdd(id);
    writeMatrix(id);
    return;
  }
  sVel[p] = vx; sVel[p + 1] = vy; sVel[p + 2] = vz;
  const wx = sAng[p] * dt * 0.5, wy = sAng[p + 1] * dt * 0.5, wz = sAng[p + 2] * dt * 0.5;
  const qx = sQuat[q], qy = sQuat[q + 1], qz = sQuat[q + 2], qw = sQuat[q + 3];
  const ax = qx + wx * qw + wy * qz - wz * qy, ay = qy + wy * qw + wz * qx - wx * qz, az = qz + wz * qw + wx * qy - wy * qx, aw = qw - wx * qx - wy * qy - wz * qz;
  const il = 1 / Math.hypot(ax, ay, az, aw);
  sQuat[q] = ax * il; sQuat[q + 1] = ay * il; sQuat[q + 2] = az * il; sQuat[q + 3] = aw * il;
  writeMatrix(id);
}
// A falling panel (ghost) reaches the rubble pile.
function land(id, gy) {
  const p = id * 3, q = id * 4;
  const sx = sSize[p], sy = sSize[p + 1], sz = sSize[p + 2];
  const x = sPos[p], z = sPos[p + 2];
  addPile(x, z, sx * sy * sz);
  if (G.fx && rnd() < 0.35) G.fx.dust(x, gy + 0.5, z, 3 + rnd() * 3, 0.9);
  if (G.audio && rnd() < 0.12) G.audio.rubble(x, gy, z, 0.45);
  listRemove(ghosts, id);
  if ((sType[id] <= T.SLAB && rnd() < 0.72) || sType[id] === T.TRIM) {
    // it breaks up where it lands: slabs and blocks of mixed sizes lying around the impact, grit thrown outward
    const R = rubbleOf(id), type = R.type, style = R.style, tint = [R.tint[0], R.tint[1], R.tint[2]];
    const far = farFromCamera(x, z, 160);
    const B = sBld[id] >= 0 ? buildings[sBld[id]] : null;
    const k = far ? 0.3 : Math.min(1, Math.max(0.35, 1400 / (B ? B.segs.length : 300)));   // big buildings: fewer pieces per panel
    const m = shatterPattern(sx, sy, sz, Math.max(2, Math.round((3 + rnd() * 4) * k)), 0.5);
    const reach = 1 + Math.max(sx, sy, sz) * 0.45;
    for (let i = 0; i < m; i++) {
      const o = i * 6;
      if (m > 2 && rnd() < 0.12) continue;
      const cx = Math.max(cut[o + 3] * (0.7 + rnd() * 0.27), 0.12), cy = Math.max(cut[o + 4] * (0.7 + rnd() * 0.27), 0.12), cz = Math.max(cut[o + 5] * (0.8 + rnd() * 0.2), 0.12);
      const px = x + (rnd() - 0.5) * 2 * reach, pz = z + (rnd() - 0.5) * 2 * reach;
      const c = allocChunk(type, px, 0, pz, rq, cx, cy, cz, pieceTint(tint), rnd(), style);
      flatQuat(c * 4, cx, cy, cz, 0.9);
      sPos[c * 3 + 1] = pileAt(px, pz) + Math.min(cx, cy, cz) * 0.5 + rnd() * 0.25;
      sState[c] = ST.FROZEN; sNoCol[c] = 1; gridAdd(c); writeMatrix(c);
    }
    if (!far) {
      tq[0] = 0; tq[1] = 0; tq[2] = 0; tq[3] = 1;
      grit(type, style, x, gy + 0.3, z, reach * 0.6, 0.2, reach * 0.6, Math.round((3 + rnd() * 5) * k), tint, sVel[p] * 0.3, 3, sVel[p + 2] * 0.3, 4.5);
    }
    sState[id] = ST.DEAD; hideMatrix(id);
    return;
  }
  // lie down flat-ish
  flatQuat(q, sx, sy, sz, 0.45);
  sPos[p + 1] = gy + rnd() * 0.25;
  sState[id] = ST.FROZEN;
  sNoCol[id] = nearPlayer(id, 1.5) || sType[id] === T.TRIM ? 1 : 0;
  gridAdd(id);
  writeMatrix(id);
}
// three.js keeps every range it is given until the buffer is next drawn; a batch that stays off-screen would
// pile them up, so past a handful they are folded into one covering range.
function addRange(attr, start, count) {
  const ur = attr.updateRanges;
  if (ur.length >= 6) {
    let lo = start, hi = start + count;
    for (const r of ur) { if (r.start < lo) lo = r.start; if (r.start + r.count > hi) hi = r.start + r.count; }
    attr.clearUpdateRanges();
    attr.addUpdateRange(lo, hi - lo);
  } else attr.addUpdateRange(start, count);
  attr.needsUpdate = true;
}
function flush() {
  for (const b of dirtyBatches) {
    b.dirty = false;
    if (b.mMax >= b.mMin) { addRange(b.mesh.instanceMatrix, (b.mMin - b.a) * 16, (b.mMax - b.mMin + 1) * 16); b.mMin = 1e9; b.mMax = -1; }
    if (b.aMax >= b.aMin) {
      const g = b.mesh.geometry.attributes, o = b.aMin - b.a, n = b.aMax - b.aMin + 1;
      addRange(g.aInfo, o * 4, n * 4); addRange(g.aUV, o * 4, n * 4); addRange(g.aWin, o * 4, n * 4); addRange(g.aTint, o * 3, n * 3);
      b.aMin = 1e9; b.aMax = -1;
    }
    if (b.bd) fitBounds(b);
  }
  dirtyBatches.length = 0;
}

// Sizes of the loose rubble lying around (longest edge, metres): for the HUD-less checks in test/verify.mjs.
export function rubbleStats() {
  const b = [0, 0, 0, 0];
  let n = 0, bits = 0, min = 1e9, max = 0;
  for (let id = nBase; id < total; id++) {
    if (sState[id] !== ST.FROZEN) continue;
    const p = id * 3, d = Math.max(sSize[p], sSize[p + 1], sSize[p + 2]);
    b[d < 0.25 ? 0 : d < 0.6 ? 1 : d < 1.2 ? 2 : 3]++;
    n++; if (sBit[id]) bits++;
    if (d < min) min = d; if (d > max) max = d;
  }
  return { pieces: n, bits, under25cm: b[0], to60cm: b[1], to120cm: b[2], over120cm: b[3], smallest: n ? +min.toFixed(2) : 0, largest: +max.toFixed(2) };
}
export function counts() {
  return { segs: nBase, dyn: dyn.length, ghosts: ghosts.length, pending: schN, fixed: nFixed, cells: onCells.length, batches: batches.length };
}
// Pose of a segment (for C4 charges stuck to it). Returns false if the segment no longer exists.
export function segPose(id, outPos, outQuat) {
  if (sState[id] === ST.DEAD) return false;
  const p = id * 3, q = id * 4;
  outPos[0] = sPos[p]; outPos[1] = sPos[p + 1]; outPos[2] = sPos[p + 2];
  outQuat[0] = sQuat[q]; outQuat[1] = sQuat[q + 1]; outQuat[2] = sQuat[q + 2]; outQuat[3] = sQuat[q + 3];
  return true;
}
export function demolish(bi) { const B = buildings[bi]; if (B) collapseFrom(B, 0, 0); }
