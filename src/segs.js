// Destructible segment store: every structural piece of every building is one instanced box.
// States: STATIC (fixed collider, costs nothing to simulate) -> DYN (pooled rigid body, max 800)
//         -> FROZEN (rubble at rest, fixed collider again) / GHOST (cheap kinematic fall for overflow) / DEAD.
// Breaking a segment yields pieces of every size: slabs and blocks (rigid bodies while the pool has room) and
// "bits", light rubble that flies, bounces and comes to rest without ever owning a rigid body.
import * as THREE from 'three';
import { G, GRP_WORLD, GRP_DEBRIS } from './ctx.js';
import { qRot } from './util.js';

export const T = { WALL: 0, PILLAR: 1, SLAB: 2, CORNICE: 3, CHUNK: 4, CHUNKC: 5, TILE: 6, AWNING: 7, CONTEXT: 8, SIGN: 9, MARQUEE: 10, METAL: 11, TRIM: 12, STONE: 13 };   // STONE: free-standing park masonry and woodwork
export const ST = { STATIC: 0, DYN: 1, GHOST: 2, FROZEN: 3, DEAD: 4 };
export const MAX_DYN = 800;
export const CHUNK_CAP = 24000;
const CHUNK_RUN = 2000;   // rubble slots per render batch
export const PIECE_CAP = 14000;   // parts of wall panels that have had holes blown in them, and wall fragments in flight
const PIECE_RUN = 2000;
export const CAP = 150000 + CHUNK_CAP + PIECE_CAP;
const HP = [60, 150, 95, 16, 1, 1, 16, 6, 1e9, 45, 70, 22, 12, 40];
// How far a charge's breach radius reaches for each kind of piece: piers and floors take a near-direct hit, the
// light things hung on a facade come away much further out.
const REACH = [1.0, 0.75, 1.25, 2.0, 1, 1, 2.5, 3.0, 0, 2.0, 1.2, 1.6, 1.6, 1.3];
// ...and the smallest breach radius that destroys each kind outright at that range; a weaker charge only weakens
// it. A rocket (1.05) takes out a brick pier but not a concrete column, which wants a satchel charge (2.3).
const HARD = [0.5, 0.9, 0.7, 0.3, 1, 1, 0.2, 0.1, 1, 0.3, 0.8, 0.4, 0.3, 0.4];
const PW = 5; // pillar structural weight (wall panel = 1)
const BRIDGE = 4; // the widest arch (in panels to a supported column either side) masonry forms high above a breach
const SLAB_SPAN = 2;
const COLLAPSE_RATIO = 0.7;   // a storey that has lost 30% of what held it up gives way, and takes the building with it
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
const sSub = new Float32Array(CAP * 4);    // part of a wall panel: left, bottom of the part within the panel, panel width, height (0: a whole panel)
const sHole = new Float32Array(CAP * 4);   // blast hole near this part: centre in panel metres, radius of the hole (0: scorch only), floor(scorch radius * 8) + shape seed
const sPanel = new Int32Array(CAP).fill(-1);   // part -> the panel it was cut from
const sVirt = new Uint8Array(CAP);         // 1: a panel that now exists only as its parts (still STATIC: it stands for its slot in the structure)
const sStamp = new Int32Array(CAP);
const sClean = new Uint8Array(CAP);       // 1: a piece cut free by the cutter: square edges, and it does not break up when it lands
const sSever = new Uint8Array(CAP);       // 1: a wall panel or column cut right through: it still stands but carries nothing

export let nSegs = 0;
let nBase = 0, chunkNext = 0, total = 0, pieceBase = 1e9;
const pieceFree = [];
const panels = new Map();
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
  sBit[id] = 0; sHits[id] = 0; sClean[id] = 0; sSever[id] = 0;
  sSub[id * 4] = sSub[id * 4 + 1] = sSub[id * 4 + 2] = sSub[id * 4 + 3] = 0; sHole[id * 4] = sHole[id * 4 + 1] = sHole[id * 4 + 2] = sHole[id * 4 + 3] = 0; sPanel[id] = -1; sVirt[id] = 0;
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
  geo.setAttribute('aSub', new THREE.InstancedBufferAttribute(sSub.subarray(a * 4, e * 4), 4).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aHole', new THREE.InstancedBufferAttribute(sHole.subarray(a * 4, e * 4), 4).setUsage(THREE.DynamicDrawUsage));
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
  pieceBase = nBase + CHUNK_CAP;
  total = pieceBase + PIECE_CAP;
  const base = new THREE.BoxGeometry(1, 1, 1);
  segBatch = new Uint16Array(total);
  for (const [a, e] of planBatches()) {
    const bi = batches.length;
    batches.push(makeBatch(base, material, a, e, true));
    for (let id = a; id < e; id++) segBatch[id] = bi;
  }
  // loose rubble: a ring of slots, drawn in runs. A run is filled within a short time, so mostly in one place.
  for (let a = nBase; a < pieceBase; a += CHUNK_RUN) {
    const e = Math.min(a + CHUNK_RUN, pieceBase), bi = batches.length;
    const b = makeBatch(base, material, a, e, true);
    b.mesh.count = 0;
    batches.push(b); chunkBatches.push(b);
    for (let id = a; id < e; id++) segBatch[id] = bi;
  }
  // wall parts: slots handed out and taken back as walls are holed and fall
  for (let a = pieceBase; a < total; a += PIECE_RUN) {
    const e = Math.min(a + PIECE_RUN, total), bi = batches.length;
    const b = makeBatch(base, material, a, e, true);
    b.mesh.count = 0;
    batches.push(b);
    for (let id = a; id < e; id++) segBatch[id] = bi;
  }
  for (let id = total - 1; id >= pieceBase; id--) pieceFree.push(id);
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
  if (id >= pieceBase) { sPanel[id] = -1; pieceFree.push(id); }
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
// a length of wall that has broken loose is drawn with torn edges (flag: the fractional part of its fourth UV slot)
function tear(id) {
  if (sType[id] !== T.WALL || sClean[id]) return;
  const q = id * 4 + 3;
  if (sUV[q] === Math.floor(sUV[q])) { sUV[q] += 0.25; markA(id); }
}
function makeDynamic(id, vx, vy, vz, wx, wy, wz) {
  if (sState[id] === ST.DEAD) return false;
  tear(id);
  if (dyn.length >= MAX_DYN - 450 * loadK) {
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
  tear(id);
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
  else if (t === T.STONE) {
    // park stonework, or painted timber
    rub.type = T.CHUNKC;
    if (sInfo[id * 4 + 2] & 1) { rub.style = 1; tint[0] = LIME[0]; tint[1] = LIME[1]; tint[2] = LIME[2]; }
    else rub.style = 2;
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
let gritBudget = 2200;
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
let RIGID_FRAGS = 400;
// 0..1: how far over budget the simulation is running on this machine (from the measured cost of a tick). As it
// rises, fewer pieces get rigid bodies, bodies settle sooner and less grit is thrown, so a big collapse costs a slow
// CPU about what it costs a fast one.
let loadK = 0;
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
      // a long pier or cornice length does not come away whole: it parts into a few blocks as it goes
      const cp3 = c * 3;
      if (Math.max(sSize[cp3], sSize[cp3 + 1], sSize[cp3 + 2]) > 1.3 && ghosts.length < 1500 && loadK < 0.6 && !farFromCamera(sPos[cp3], sPos[cp3 + 2], 120)) fracture(c, vx * 0.6, vy * 0.6, vz * 0.6, 1.5, true, 0.1);
      else makeGhost(c, vx * 0.6 + (rnd() - 0.5) * 1.5, vy * 0.6, vz * 0.6 + (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 4, (rnd() - 0.5) * 4, (rnd() - 0.5) * 4);
      continue;
    }
    if (sVirt[c]) { failPanel(panels.get(c), vx * 0.6, vy * 0.6, vz * 0.6, true); continue; }
    releaseDeps(c, vx, vy, vz);
    if (sBld[c] >= 0) { buildings[sBld[c]].lost++; G.stats.segsDestroyed++; }
    const cp3 = c * 3, ux = vx * 0.6 + (rnd() - 0.5), uy = vy * 0.6, uz = vz * 0.6 + (rnd() - 0.5);
    if (c < nBase && sType[c] === T.WALL && sSize[cp3] * sSize[cp3 + 1] > 5 && pieceFree.length > 2500 && ghosts.length < 1500 && loadK < 0.5 && !farFromCamera(sPos[cp3], sPos[cp3 + 2], 150) && splitPanel(c, ux, uy, uz, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3, dyn.length < 400)) { /* in lengths */ }
    else makeDynamic(c, ux, uy, uz, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3, (rnd() - 0.5) * 3);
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
  if (st === ST.STATIC && sPanel[id] >= 0) return;   // parts of a holed panel go when their panel does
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
      if (B.dynBudget <= 0 || dyn.length > 520 - 250 * loadK) wantDyn = false;
      else if (sType[id] === T.SLAB) wantDyn = rnd() < 0.3;
      else if (dc > 170) wantDyn = rnd() < 0.35;
      if (wantDyn) B.dynBudget--;
    }
  }
  let done = false;
  if (st === ST.STATIC && sVirt[id]) { failPanel(panels.get(id), vx, vy, vz, wantDyn); done = true; }
  else if (st === ST.STATIC) {
    releaseDeps(id, vx, vy, vz);
    onGone(id, x, y - 3, z);
    const type = sType[id];
    if (id < nBase && !farFromCamera(x, z, 150)) {
      // nothing this size comes down in one piece: a floor bay breaks up as it drops, a wall panel parts into a
      // few uneven lengths (which shatter where they land)
      if (type === T.SLAB && mode === 0 && ghosts.length < 1500) { fracture(id, vx, vy, vz, 1.5, !wantDyn, 0.12); done = true; }
      else if (type === T.WALL && sSize[p] * sSize[p + 1] > 5 && pieceFree.length > 2500 && ghosts.length < 1500 && loadK < 0.5) done = splitPanel(id, vx, vy, vz, wx, wy, wz, wantDyn);
      // a pier, a post or a run of cornice parts into two or three lengths and some loose brick
      else if ((type === T.PILLAR || type === T.CORNICE || type === T.TRIM) && Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) > 1.3 && ghosts.length < 1500 && loadK < 0.6 && rnd() < 0.85) { fracture(id, vx, vy, vz, 1.2, !wantDyn, 0.1); done = true; }
    }
  } else if (!sBit[id]) wakeAbove(id);
  if (done) { /* already in pieces */ }
  else if (wantDyn) makeDynamic(id, vx, vy, vz, wx, wy, wz);
  else makeGhost(id, vx, vy - 1, vz, wx, wy, wz);
  if (st === ST.STATIC && G.fx) {
    if (rnd() < 0.3) G.fx.dust(x, y, z, 2.2 + rnd() * 2.5, 0.8);
    if (G.audio && rnd() < 0.25) G.audio.masonry(x, y, z, 0.6);
  }
}

// ---- structural integrity ---------------------------------------------------------------------------
let tA = new Uint8Array(4096), tB = new Uint8Array(4096), tC = new Uint8Array(4096), tD = new Uint8Array(4096), tE = new Int8Array(4096), tQ = new Int32Array(4096), tG = new Uint8Array(4096);
function ensureTmp(n) {
  if (tA.length >= n) return;
  tA = new Uint8Array(n); tB = new Uint8Array(n); tC = new Uint8Array(n); tD = new Uint8Array(n); tE = new Int8Array(n); tQ = new Int32Array(n); tG = new Uint8Array(n);
}
function solve(B) {
  if (B.collapsing) return;
  const F = B.F, nS = B.ringW.length, nC = B.icol.length ? B.icol[0].length : 0, nCell = B.cellNbr.length / 4;
  ensureTmp(Math.max(nS, nC, nCell) + 4);
  const sup = tA, vs = tB, prev = tC, icS = tD, depth = tE, queue = tQ, age = tG;
  for (let j = 0; j < nS; j++) age[j] = 0;
  const baseOK = !B.parent || (B.parent.roofOK && !B.parent.collapsing);
  let fail = -1, cap = 0;
  const now = G.time;
  for (let f = 0; f < F; f++) {
    const ring = B.ring[f];
    cap = 0;
    for (let j = 0; j < nS; j++) vs[j] = sState[ring[j]] === ST.STATIC && !sSever[ring[j]] && (f === 0 ? baseOK : prev[j]) ? 1 : 0;
    for (let j = 0; j < nS; j++) {
      if (vs[j]) { sup[j] = 1; continue; }
      if (sState[ring[j]] !== ST.STATIC || sSever[ring[j]]) { sup[j] = 0; continue; }
      // Masonry arches over a gap below it, but only so far: straight above the gap just one panel's width, and a
      // panel more for each storey further up, so a wide breach brings down a stepped wedge of the wall above it.
      const br = Math.min(age[j], BRIDGE);
      let L = false, R = false;
      for (let k = 1; k <= br; k++) { const jj = (j - k + nS) % nS; if (sState[ring[jj]] !== ST.STATIC) break; if (vs[jj]) { L = true; break; } }
      for (let k = 1; k <= br && L; k++) { const jj = (j + k) % nS; if (sState[ring[jj]] !== ST.STATIC) break; if (vs[jj]) { R = true; break; } }
      sup[j] = L && R ? 1 : 0;
    }
    for (let j = 0; j < nS; j++) age[j] = sup[j] ? 0 : Math.min(age[j] + 1, 100);
    for (let j = 0; j < nS; j++) {
      const id = ring[j];
      if (sState[id] === ST.STATIC) { if (sup[j]) cap += B.ringW[j]; else if (!(sSever[id] && (f === 0 ? baseOK : prev[j]))) schedule(id, now + 0.05 + rnd() * 0.3, 0); }
    }
    if (nC) {
      const ic = B.icol[f];
      for (let c = 0; c < nC; c++) {
        const id = ic[c];
        const alive = sState[id] === ST.STATIC && !sSever[id];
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
    (B.capNow || (B.capNow = new Float32Array(F)))[f] = cap;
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
  B.dynBudget = Math.max(60, Math.min(300, MAX_DYN - dyn.length - 80)) * (1 - 0.7 * loadK);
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

// ---- holes in walls -----------------------------------------------------------------------------------
// A blast does not knock a wall panel out whole: it punches a ragged hole through it. The panel is treated as a
// grid of 0.3 m cells; the cells inside the hole are thrown out as rubble and what is left is re-cut into a few
// boxes ("parts") that stay standing, drawn as crops of the original panel so the facade carries on across them.
// The panel's own id stays STATIC but undrawn, and stands for its slot in the structural ring until too little of
// it is left to carry the wall above. The exact outline of each hole is drawn by the shader (segs GLSL: holeSD),
// which this code mirrors so that only cells wholly inside the outline are removed.
const CELL = 0.3, HOLE_M = 0.13;
const pl = [0, 0, 0], nrm = [0, 0, 0], pq = [0, 0, 0, 1];
let gridTmp = new Uint8Array(1600), gridStack = new Int32Array(1600);
function toPanel(id, x, y, z) {
  const p = id * 3, q = id * 4;
  pq[0] = -sQuat[q]; pq[1] = -sQuat[q + 1]; pq[2] = -sQuat[q + 2]; pq[3] = sQuat[q + 3];
  qRot(pq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], pl);
  pl[0] += sSize[p] * 0.5; pl[1] += sSize[p + 1] * 0.5;
  return pl;
}
const carvable = (id) => id < nBase && sType[id] === T.WALL && sBld[id] >= 0 && sSize[id * 3] >= 0.9 && sSize[id * 3 + 1] >= 0.9;
function panelRec(id, fine) {
  let r = panels.get(id);
  if (!r) {
    // a wall panel lies in its local x-y plane; a floor bay (ax 1) in x-z
    const p = id * 3, ax = sType[id] === T.SLAB ? 1 : 0, W = sSize[p], H = ax ? sSize[p + 2] : sSize[p + 1];
    const cs = fine ? (ax ? 0.15 : 0.1) : CELL, cap = fine ? 110 : 40, pier = sType[id] === T.PILLAR;
    // a wall pier is sawn across or not at all: one cell wide, a stack of short lengths
    const nx = pier ? 1 : Math.min(cap, Math.max(2, Math.round(W / cs))), ny = Math.min(cap, Math.max(2, Math.round(H / cs)));
    r = { id, ax, W, H, nx, ny, cw: W / nx, ch: H / ny, cells: new Uint8Array(nx * ny).fill(1), tag: new Uint8Array(nx * ny), holes: [], pieces: [], gone: 0, cut: false, kerf: null, kerfN: 0, lab: null };
    panels.set(id, r);
  }
  return r;
}
// the outline of a hole: a wobbly circle (same formula as holeSD in the shader)
function holeEdge(r, s, dx, dy) {
  const a = Math.atan2(dy, dx);
  return r * (0.88 + 0.14 * Math.sin(3 * a + s * 6.283) + 0.10 * Math.sin(5 * a + s * 17) + 0.06 * Math.sin(9 * a + s * 29));
}
function inHole(hx, hy, hr, hs, x, y, m) {
  const dx = x - hx, dy = y - hy, d = Math.hypot(dx, dy);
  return d < hr * 1.19 - m && (d < hr * 0.57 - m || d < holeEdge(hr, hs, dx, dy) - m);
}
function carveCells(r, h) {
  const { nx, ny, cw, ch, cells } = r, m = HOLE_M, e = h.r * 1.19;
  const x0 = Math.max(0, Math.floor((h.x - e) / cw)), x1 = Math.min(nx - 1, Math.floor((h.x + e) / cw));
  const y0 = Math.max(0, Math.floor((h.y - e) / ch)), y1 = Math.min(ny - 1, Math.floor((h.y + e) / ch));
  let n = 0;
  for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
    const i = cy * nx + cx;
    if (!cells[i]) continue;
    const ax = cx * cw, ay = cy * ch;
    if (inHole(h.x, h.y, h.r, h.s, ax + cw / 2, ay + ch / 2, m) && inHole(h.x, h.y, h.r, h.s, ax, ay, m) && inHole(h.x, h.y, h.r, h.s, ax + cw, ay, m) && inHole(h.x, h.y, h.r, h.s, ax, ay + ch, m) && inHole(h.x, h.y, h.r, h.s, ax + cw, ay + ch, m)) { cells[i] = 0; n++; }
  }
  return n;
}
// Masonry left hanging in mid-air with no path to the panel's edge comes down. Returns the number of cells dropped.
function dropIslands(r) {
  const { nx, ny, cells } = r, N = nx * ny;
  if (gridTmp.length < N) { gridTmp = new Uint8Array(N); gridStack = new Int32Array(N); }
  const mark = gridTmp, st = gridStack;
  let sp = 0, solid = 0;
  for (let i = 0; i < N; i++) {
    mark[i] = 0;
    if (!cells[i]) continue;
    solid++;
    const cx = i % nx, cy = (i / nx) | 0;
    if (cx === 0 || cy === 0 || cx === nx - 1 || cy === ny - 1) { mark[i] = 1; st[sp++] = i; }
  }
  let seen = sp;
  while (sp > 0) {
    const i = st[--sp], cx = i % nx, cy = (i / nx) | 0;
    if (cx > 0 && cells[i - 1] && !mark[i - 1]) { mark[i - 1] = 1; st[sp++] = i - 1; seen++; }
    if (cx < nx - 1 && cells[i + 1] && !mark[i + 1]) { mark[i + 1] = 1; st[sp++] = i + 1; seen++; }
    if (cy > 0 && cells[i - nx] && !mark[i - nx]) { mark[i - nx] = 1; st[sp++] = i - nx; seen++; }
    if (cy < ny - 1 && cells[i + nx] && !mark[i + nx]) { mark[i + nx] = 1; st[sp++] = i + nx; seen++; }
  }
  if (seen === solid) return 0;
  let n = 0;
  for (let i = 0; i < N; i++) if (cells[i] && !mark[i]) { cells[i] = 0; n++; }
  return n;
}
// Share of the panel's load-bearing width that still runs (nearly) unbroken from bottom to top. The strip above
// and below a window opening never carried load, so only the masonry either side of it counts.
function bearing(r) {
  const { nx, ny, cells, cw } = r, q = r.id * 4;
  const win = (sInfo[q + 2] & 1) !== 0, wx0 = sWin[q] - sWin[q + 2], wx1 = sWin[q] + sWin[q + 2];
  let b = 0, all = 0;
  for (let cx = 0; cx < nx; cx++) {
    const x = (cx + 0.5) * cw;
    if (win && x > wx0 && x < wx1) continue;
    all++;
    let c = 0;
    // a saw line takes nothing away: the wall above settles a finger's width onto it and goes on carrying
    for (let cy = 0; cy < ny; cy++) { const i = cy * nx + cx; c += cells[i] | (r.kerf ? r.kerf[i] : 0); }
    if (c >= ny * 0.8) b++;
  }
  return all ? b / all : 0;
}
function addHole(r, h) {
  const hs = r.holes;
  // the shape seed travels to the shader in the fraction of a float that also carries the scorch radius: keep
  // exactly the value the shader will see
  const w = Math.fround(Math.floor(Math.min(h.o, 30) * 8) + Math.min(h.s, 0.999));
  h.w = w; h.s = w - Math.floor(w);
  if (!(h.r > 0)) for (const o of hs) if (o.o >= h.o * 0.9 && Math.hypot(o.x - h.x, o.y - h.y) < h.o * 0.25) return false;   // already scorched here
  if (hs.length >= 14) {
    let k = hs.findIndex((o) => !(o.r > 0));
    hs.splice(k < 0 ? 0 : k, 1);
  }
  hs.push(h);
  return true;
}
// Which hole each remaining cell answers to (its outline may cross the cell, or its scorch reaches it).
function tagCells(r) {
  const { nx, ny, cw, ch, cells, tag, holes } = r;
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const i = cy * nx + cx;
    tag[i] = 0;
    if (!cells[i]) continue;
    const x = (cx + 0.5) * cw, y = (cy + 0.5) * ch;
    let bv = 1e9;
    for (let k = 0; k < holes.length; k++) {
      const h = holes[k], d = Math.hypot(x - h.x, y - h.y);
      if (d > h.o + 0.3) continue;
      const v = h.r > 0 ? d - h.r : 100 + d - h.o;
      if (v < bv) { bv = v; tag[i] = k + 1; }
    }
  }
}
function pieceOf(P, left, bot, pw, ph, W, H) {
  const p = P * 3, q = P * 4, ox = left + pw / 2 - W / 2, oy = bot + ph / 2 - H / 2, ax = sType[P] === T.SLAB;
  pq[0] = sQuat[q]; pq[1] = sQuat[q + 1]; pq[2] = sQuat[q + 2]; pq[3] = sQuat[q + 3];
  if (ax) qRot(pq, ox, 0, oy, tv); else qRot(pq, ox, oy, 0, tv);
  const id = pieceFree.pop();
  if (id === undefined) return -1;
  setSeg(id, {
    type: sType[P], bld: sBld[P], floor: sFloor[P], x: sPos[p] + tv[0], y: sPos[p + 1] + tv[1], z: sPos[p + 2] + tv[2], q: pq,
    sx: pw, sy: ax ? sSize[p + 1] : ph, sz: ax ? ph : sSize[p + 2], style: sInfo[q + 1], seed: sInfo[q + 3],
    // of a pier, only the top length keeps the capital and only the bottom one the plinth
    flags: sType[P] === T.PILLAR ? sInfo[q + 2] & ~((bot + ph < H - 0.02 ? 16 : 0) | (bot > 0.02 ? 128 : 0)) : sInfo[q + 2],
    u0: sUV[q] + ox, y0: ax ? sUV[q + 1] : sUV[q + 1] + bot, w0: ax ? sUV[q + 3] + oy : sUV[q + 3], win: [sWin[q], sWin[q + 1], sWin[q + 2], sWin[q + 3]], tint: [sTint[p], sTint[p + 1], sTint[p + 2]],
  });
  const o = id * 4;
  sUV[o + 2] = sUV[q + 2];
  if (!ax) { sSub[o] = left; sSub[o + 1] = bot; sSub[o + 2] = W; sSub[o + 3] = H; }
  const b = batches[segBatch[id]];
  if (id - b.a + 1 > b.mesh.count) b.mesh.count = id - b.a + 1;
  markA(id);
  return id;
}
// Re-cut what is left of a panel into boxes: greedy rectangles over cells that answer to the same hole.
function buildPieces(r) {
  const { nx, ny, cw, ch, cells, tag, holes, W, H } = r, N = nx * ny, P = r.id;
  if (gridTmp.length < N) { gridTmp = new Uint8Array(N); gridStack = new Int32Array(N); }
  const used = gridTmp;
  used.fill(0, 0, N);
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) {
    const i = cy * nx + cx;
    if (!cells[i] || used[i]) continue;
    const t = tag[i];
    let w = 1;
    while (cx + w < nx && cells[i + w] && !used[i + w] && tag[i + w] === t) w++;
    let hh = 1;
    grow: while (cy + hh < ny) {
      for (let k = 0; k < w; k++) { const j = (cy + hh) * nx + cx + k; if (!cells[j] || used[j] || tag[j] !== t) break grow; }
      hh++;
    }
    for (let a = 0; a < hh; a++) for (let k = 0; k < w; k++) used[(cy + a) * nx + cx + k] = 1;
    const id = pieceOf(P, cx * cw, cy * ch, w * cw, hh * ch, W, H);
    if (id < 0) return false;
    if (t) { const h = holes[t - 1], o = id * 4; sHole[o] = h.x; sHole[o + 1] = h.y; sHole[o + 2] = h.r; sHole[o + 3] = h.w; }
    sPanel[id] = P;
    gridAdd(id);
    writeMatrix(id);
    r.pieces.push(id);
  }
  return true;
}
// Bring the drawn / collidable state of a panel in line with its record.
function applyPanel(r) {
  const P = r.id;
  for (const id of r.pieces) { sPanel[id] = -1; kill(id); }
  r.pieces.length = 0;
  if (r.gone === 0 && !r.cut) {
    // not holed (yet): the whole panel just carries the nearest scorch mark
    let best = null, bv = -1e9;
    const cx = r.W / 2, cy = r.H / 2;
    for (const h of r.holes) { const v = h.o - Math.hypot(Math.max(Math.abs(h.x - cx) - cx, 0), Math.max(Math.abs(h.y - cy) - cy, 0)); if (v > bv) { bv = v; best = h; } }
    if (best) { const o = P * 4; sHole[o] = best.x; sHole[o + 1] = best.y; sHole[o + 2] = 0; sHole[o + 3] = best.w; markA(P); }
    return true;
  }
  if (!sVirt[P]) {
    sVirt[P] = 1;
    const col = sCol[P];
    if (col) { nFixed--; G.collMap.delete(col.handle); G.world.removeCollider(col, false); sCol[P] = null; }
    gridRemove(P);
    hideMatrix(P);
  }
  tagCells(r);
  return buildPieces(r);
}
const ux0 = (v) => v + (rnd() - 0.5) * 0.8;
// The panel can no longer stand: what is left of it falls, and its slot in the structure is gone.
function failPanel(r, vx, vy, vz, rigidOK) {
  const P = r.id, p = P * 3;
  panels.delete(P);
  const R0 = rubbleOf(P), type = R0.type, style = R0.style, tint = [R0.tint[0], R0.tint[1], R0.tint[2]];
  const pcs = r.pieces.slice();
  r.pieces.length = 0;
  // the part of the panel that was window is glass and air, not masonry: nothing falls from there
  const q4 = P * 4, hasWin = sType[P] === T.WALL && (sInfo[q4 + 2] & 1) !== 0 && sWin[q4 + 2] > 0;
  const wx0 = sWin[q4] - sWin[q4 + 2], wx1 = sWin[q4] + sWin[q4 + 2], wy0 = sWin[q4 + 1], wy1 = wy0 + sWin[q4 + 3];
  for (const id of pcs) {
    if (sState[id] !== ST.STATIC) continue;
    sPanel[id] = -1;
    const ip = id * 3, a = sSize[ip] * sSize[ip + 1] * sSize[ip + 2] / Math.min(sSize[ip], sSize[ip + 1], sSize[ip + 2]);
    if (hasWin) {
      const l = sSub[id * 4], bt = sSub[id * 4 + 1];
      const ov = Math.max(0, Math.min(l + sSize[ip], wx1) - Math.max(l, wx0)) * Math.max(0, Math.min(bt + sSize[ip + 1], wy1) - Math.max(bt, wy0));
      if (ov > a * 0.6) { kill(id); continue; }
    }
    if (r.kerfN && !r.holes.length && a >= 0.2) {
      // sawn, never blasted: the parts come down as they were cut
      sClean[id] = 1;
      if (!rigidOK || !makeDynamic(id, ux0(vx), vy, ux0(vz), rnd() - 0.5, rnd() * 0.4 - 0.2, rnd() - 0.5)) { if (sState[id] !== ST.GHOST) makeGhost(id, vx, vy - 1, vz, rnd() - 0.5, 0, rnd() - 0.5); }
      continue;
    }
    const ux = vx + (rnd() - 0.5) * 1.6, uy = vy + (rnd() - 0.5), uz = vz + (rnd() - 0.5) * 1.6;
    if (a < 0.2) {
      // a brick or two: one loose block
      const c = allocChunk(type, sPos[ip], sPos[ip + 1], sPos[ip + 2], randQuat(rq), sSize[ip] * 0.9, sSize[ip + 1] * 0.9, sSize[ip + 2] * (0.45 + rnd() * 0.5), pieceTint(tint), rnd(), style);
      sBit[c] = 1;
      makeGhost(c, ux, uy, uz, rnd() * 10 - 5, rnd() * 10 - 5, rnd() * 10 - 5);
      writeMatrix(c);
      kill(id);
    } else if (a < 1.0) fracture(id, ux, uy, uz, 2.5, !rigidOK, 0.3);
    else if (!rigidOK || dyn.length >= RIGID_FRAGS || !makeDynamic(id, ux, uy, uz, rnd() * 2 - 1, rnd() - 0.5, rnd() * 2 - 1)) {
      if (sState[id] !== ST.GHOST) makeGhost(id, ux, uy - 1, uz, rnd() * 2 - 1, rnd() - 0.5, rnd() * 2 - 1);
    }
  }
  if (sState[P] === ST.STATIC) {
    releaseDeps(P, vx, vy, vz);
    onGone(P, sPos[p], sPos[p + 1], sPos[p + 2]);
  }
  sVirt[P] = 0; sSever[P] = 0;
  kill(P);
}
// A whole panel coming loose breaks into a few uneven lengths of wall as it goes, each keeping its part of the facade.
function splitPanel(id, vx, vy, vz, wx, wy, wz, wantDyn) {
  const p = id * 3, o = id * 4, W = sSize[p], H = sSize[p + 1];
  const m = shatterPattern(W, H, sSize[p + 2], 2 + ((rnd() * 3) | 0), 0.9);
  if (m < 2 || pieceFree.length < m) return false;
  const parts = [];
  for (let i = 0; i < m; i++) parts.push(cut[i * 6], cut[i * 6 + 1], cut[i * 6 + 3], cut[i * 6 + 4]);
  for (let i = 0; i < m; i++) {
    const cx = parts[i * 4], cy = parts[i * 4 + 1], sx = parts[i * 4 + 2], sy = parts[i * 4 + 3];
    const c = pieceOf(id, cx - sx / 2 + W / 2, cy - sy / 2 + H / 2, sx, sy, W, H);
    if (c < 0) break;
    const co = c * 4;
    sHole[co] = sHole[o]; sHole[co + 1] = sHole[o + 1]; sHole[co + 2] = sHole[o + 2]; sHole[co + 3] = sHole[o + 3];
    const ux = vx + (rnd() - 0.5) * 1.2, uy = vy - rnd() * 0.8, uz = vz + (rnd() - 0.5) * 1.2;
    const ax = wx + (rnd() - 0.5) * 1.4, ay = wy + (rnd() - 0.5) * 0.6, az = wz + (rnd() - 0.5) * 1.4;
    if (!(wantDyn && (i === 0 || dyn.length < RIGID_FRAGS) && makeDynamic(c, ux, uy, uz, ax, ay, az)) && sState[c] !== ST.GHOST) makeGhost(c, ux, uy - 1, uz, ax, ay, az);
    writeMatrix(c);
  }
  panels.delete(id);
  kill(id);
  return true;
}
// Rubble thrown out of a fresh hole: mostly through the wall, away from the charge, with some spall coming back.
let quietCarve = false;
function spall(r, h, nCells, side, pk) {
  if (quietCarve) return;
  const P = r.id, p = P * 3, q = P * 4, th = sSize[p + 2];
  tq[0] = sQuat[q]; tq[1] = sQuat[q + 1]; tq[2] = sQuat[q + 2]; tq[3] = sQuat[q + 3];
  qRot(tq, 0, 0, 1, nrm);
  const hx = Math.min(Math.max(h.x, 0), r.W), hy = Math.min(Math.max(h.y, 0), r.H);
  qRot(tq, hx - r.W / 2, hy - r.H / 2, 0, tv);
  const cx = sPos[p] + tv[0], cy = sPos[p + 1] + tv[1], cz = sPos[p + 2] + tv[2];
  const R0 = rubbleOf(P), type = R0.type, style = R0.style, tint = [R0.tint[0], R0.tint[1], R0.tint[2]];
  const area = nCells * r.cw * r.ch, far = farFromCamera(cx, cz, 150);
  const nb = far ? 2 : Math.min(24, Math.round(2 + area * 5));
  for (let i = 0; i < nb; i++) {
    const a = rnd() * 6.283, rr = h.r * 0.85 * Math.sqrt(rnd());
    const lx = h.x + Math.cos(a) * rr, ly = h.y + Math.sin(a) * rr;
    if (lx < 0 || lx > r.W || ly < 0 || ly > r.H) continue;
    qRot(tq, lx - r.W / 2, ly - r.H / 2, (rnd() - 0.5) * th, tv);
    const s = 0.13 + rnd() * rnd() * 0.5;
    const back = rnd() < 0.22, sp = back ? 2 + rnd() * 4 : (4 + rnd() * 9) * pk, dn = back ? side : -side;
    const ox = Math.cos(a) * nrm[2], oz = -Math.cos(a) * nrm[0];   // outward from the hole centre, along the wall
    const vx = nrm[0] * dn * sp + ox * rnd() * 3 + (rnd() - 0.5) * 2.5, vy = nrm[1] * dn * sp + Math.sin(a) * rnd() * 3 + 0.5 + rnd() * 2.5, vz = nrm[2] * dn * sp + oz * rnd() * 3 + (rnd() - 0.5) * 2.5;
    const c = allocChunk(type, sPos[p] + tv[0], sPos[p + 1] + tv[1], sPos[p + 2] + tv[2], randQuat(rq), s * (0.8 + rnd() * 0.9), s * (0.5 + rnd() * 0.5), s * (0.6 + rnd() * 0.6), pieceTint(tint), rnd(), style);
    const w = 6 + rnd() * 8;
    if (!(s > 0.3 && dyn.length < RIGID_FRAGS && makeDynamic(c, vx, vy, vz, (rnd() - 0.5) * w, (rnd() - 0.5) * w, (rnd() - 0.5) * w))) {
      sBit[c] = 1;
      if (sState[c] !== ST.GHOST) makeGhost(c, vx, vy, vz, (rnd() - 0.5) * w, (rnd() - 0.5) * w, (rnd() - 0.5) * w);
    }
    writeMatrix(c);
  }
  if (!far) {
    tq[0] = sQuat[q]; tq[1] = sQuat[q + 1]; tq[2] = sQuat[q + 2]; tq[3] = sQuat[q + 3];
    grit(type, style, cx, cy, cz, h.r * 0.6, h.r * 0.6, th * 0.5, Math.round(5 + area * 11), tint, -side * nrm[0] * 5 * pk, 2, -side * nrm[2] * 5 * pk, 6);
  }
  if (G.fx) G.fx.dust(cx, cy, cz, 2 + h.r * 2, 1);
}
// One blast against one wall panel: break its glass, scorch it, and if the charge is close enough, hole it.
function carveAt(P, x, y, z, R, B, hseed, pk) {
  if (sState[P] !== ST.STATIC) return;
  const p = P * 3, W = sSize[p], H = sSize[p + 1], th = sSize[p + 2];
  toPanel(P, x, y, z);
  const lx = pl[0], ly = pl[1], lz = pl[2];
  const dzs = Math.max(Math.abs(lz) - th / 2, 0);
  const dr = Math.hypot(Math.max(-lx, 0, lx - W), Math.max(-ly, 0, ly - H));
  const d = Math.hypot(dr, dzs);
  if (sGlass[P] >= 0) {
    // a charge takes the whole sash out; a bullet leaves the frame with jagged glass in it
    if (d < R * 0.5 && B >= 0.2 && (pk >= 0.5 || quietCarve)) shatterGlass(P, x, y, z);
    else if (d < R * 2.2 && G.glass && G.glass.crack(sGlass[P], x, y, z)) G.stats.glass++;
  }
  if (d >= R) return;
  const Bm = B * (sInfo[P * 4 + 1] === 1 ? 0.75 : 1), reach = Bm * 1.15;
  const rc = dzs < reach ? Bm * Math.sqrt(1 - (dzs / reach) * (dzs / reach)) : 0;
  // how far out the wall is scorched and cracked; a strike with no heat in it (a bullet, or a hole it has sawn)
  // marks only its own rim
  const ro = pk < 0.5 ? (rc > 0.2 ? rc * 1.3 + 0.1 : 0.3) : Math.max(rc * 2.3, R * 0.3 * (1 - dzs / (R * 0.5)));
  if (rc > 0.2 && dr < rc * 1.15) {
    const r = panelRec(P), h = { x: lx, y: ly, r: rc, o: ro, s: hseed };
    addHole(r, h);
    r.cut = true;   // even a hole too small to take out a whole cell is drawn, so the panel is cut into parts for it
    let n = carveCells(r, h);
    if (n) n += dropIslands(r);
    r.gone += n;
    const side = lz >= 0 ? 1 : -1;
    // a hole narrower than a couple of bricks takes no whole cell with it, but it is a hole all the same
    if (n || rc >= 0.3) {
      spall(r, h, Math.max(n, 1), side, pk);
      G.stats.breaches = (G.stats.breaches | 0) + 1;
      // sills and lintels that sat on the part that went
      const dl = sDeps[P];
      if (dl) for (let i = 0; i < dl.length; i++) {
        const c = dl[i];
        if (sType[c] !== T.TRIM || sState[c] !== ST.STATIC) continue;
        toPanel(P, sPos[c * 3], sPos[c * 3 + 1], sPos[c * 3 + 2]);
        const cx = Math.min(r.nx - 1, Math.max(0, Math.floor(pl[0] / r.cw))), cy = Math.min(r.ny - 1, Math.max(0, Math.floor(pl[1] / r.ch)));
        if (!r.cells[cy * r.nx + cx]) makeGhost(c, (rnd() - 0.5) * 2, rnd(), (rnd() - 0.5) * 2, rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3);
      }
    }
    const fail = n > 0 && (bearing(r) < 0.45 || r.gone > r.nx * r.ny * 0.62);
    if (fail || !applyPanel(r)) {
      const q = P * 4;
      tq[0] = sQuat[q]; tq[1] = sQuat[q + 1]; tq[2] = sQuat[q + 2]; tq[3] = sQuat[q + 3];
      qRot(tq, 0, 0, 1, nrm);
      failPanel(r, -side * nrm[0] * 3 * pk, -0.5, -side * nrm[2] * 3 * pk, true);
    }
  } else if ((ro > 0.4 || (B < 0.2 && ro > 0.2)) && dr < ro) {   // (a bullet strike leaves a small chipped mark)
    const r = panelRec(P);
    if (addHole(r, { x: lx, y: ly, r: 0, o: ro, s: hseed }) && !applyPanel(r)) failPanel(r, 0, -0.5, 0, true);
  }
}
// Is this point (on a wall part's collider) inside the visible outline of a hole? Projectiles fly through those.
export function inBreach(id, x, y, z) {
  if (id === undefined || id < pieceBase || sPanel[id] < 0) return false;
  const o = id * 4;
  if (sHole[o + 2] <= 0) return false;
  toPanel(sPanel[id], x, y, z);
  return inHole(sHole[o], sHole[o + 1], sHole[o + 2], sHole[o + 3] - Math.floor(sHole[o + 3]), pl[0], pl[1], -0.04);
}
// the segment a charge stuck to this collider should ride on
export const segRoot = (id) => (sPanel[id] >= 0 ? sPanel[id] : id);
export const segGlass = (id) => id >= 0 && id < CAP && sGlass[segRoot(id)] >= 0;
export const segKind = (id) => (id >= 0 && id < CAP && sState[id] !== ST.DEAD ? sType[id] : -1);

// ---- blast damage ---------------------------------------------------------------------------------
function distBox(id, x, y, z) {
  const p = id * 3, q = id * 4;
  tq[0] = -sQuat[q]; tq[1] = -sQuat[q + 1]; tq[2] = -sQuat[q + 2]; tq[3] = sQuat[q + 3];
  qRot(tq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], tv);
  const dx = Math.max(Math.abs(tv[0]) - sSize[p] * 0.5, 0), dy = Math.max(Math.abs(tv[1]) - sSize[p + 1] * 0.5, 0), dz = Math.max(Math.abs(tv[2]) - sSize[p + 2] * 0.5, 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}
const breakList = [], carveList = [];
let blastSerial = 0;
// R: how far the blast is felt (glass, loose things, scorching). B: breach radius, the size of hole the charge
// tears in an ordinary brick wall it goes off against. P: push.
// A hole worked through one wall panel by something with no blast behind it (a long burst of heavy rounds on one
// spot). Nothing but that panel is touched. Returns whether the wall was holed.
export function pierce(id, x, y, z, B, quiet) {
  if (!(id >= 0 && id < CAP) || sType[id] !== T.WALL || (sState[id] !== ST.STATIC) || !(sPanel[id] >= 0 || carvable(id))) return false;
  const had = G.stats.breaches | 0;
  quietCarve = !!quiet;
  const P = sPanel[id] >= 0 ? sPanel[id] : id;
  // a cutting tool goes through reinforced panels as easily as through brick
  carveAt(P, x, y, z, B * 2, quiet && sInfo[P * 4 + 1] === 1 ? B / 0.75 : B, rnd(), 0.39);
  quietCarve = false;
  return (G.stats.breaches | 0) > had;
}

// ---- what the tools need -------------------------------------------------------------------------
// Cut one structural member free without any blast: a floor bay, a column, a length of cornice. It drops as it is.
export function cutLoose(id) {
  if (!(id >= 0 && id < nBase) || sState[id] !== ST.STATIC || sPanel[id] >= 0 || sVirt[id] || sType[id] === T.WALL) return false;
  const p = id * 3;
  releaseDeps(id, 0, -0.5, 0);
  onGone(id, sPos[p], sPos[p + 1] - 3, sPos[p + 2]);
  makeDynamic(id, 0, -0.4, 0, (rnd() - 0.5) * 0.3, 0, (rnd() - 0.5) * 0.3);
  return true;
}
// ---- clean cuts ------------------------------------------------------------------------------------
// The cutter saws a narrow kerf through a wall panel or a floor bay, one fine cell wide. Nothing is thrown out and
// nothing cracks: the member is simply in parts. A part with no uncut masonry joining it to the rest of the
// building (through its own panel, the panels either side, the one above, or the next floor bay) is free, and
// drops out as it was cut. A wall panel sawn right across still stands but carries nothing, and a column sawn
// through is two lengths of column: the structure is re-solved either way.
const cutDirty = new Set();
function toRec(r, x, y, z) {
  const id = r.id, p = id * 3, q = id * 4;
  pq[0] = -sQuat[q]; pq[1] = -sQuat[q + 1]; pq[2] = -sQuat[q + 2]; pq[3] = sQuat[q + 3];
  qRot(pq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], pl);
  if (r.ax) { const t = pl[1]; pl[1] = pl[2] + r.H * 0.5; pl[2] = t; } else pl[1] += r.H * 0.5;
  pl[0] += r.W * 0.5;
  return pl;
}
function fromRec(r, u, v, out) {
  const id = r.id, p = id * 3, q = id * 4;
  pq[0] = sQuat[q]; pq[1] = sQuat[q + 1]; pq[2] = sQuat[q + 2]; pq[3] = sQuat[q + 3];
  if (r.ax) qRot(pq, u - r.W * 0.5, 0, v - r.H * 0.5, out); else qRot(pq, u - r.W * 0.5, v - r.H * 0.5, 0, out);
  out[0] += sPos[p]; out[1] += sPos[p + 1]; out[2] += sPos[p + 2];
  return out;
}
function refine(r, k) {
  const nx = r.nx * k, ny = r.ny * k, c = new Uint8Array(nx * ny);
  for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) c[cy * nx + cx] = r.cells[((cy / k) | 0) * r.nx + ((cx / k) | 0)];
  r.cells = c; r.tag = new Uint8Array(nx * ny); r.nx = nx; r.ny = ny; r.cw /= k; r.ch /= k; r.gone *= k * k; r.kerf = null;
}
const sheet = (id) => id >= 0 && id < nBase && sBld[id] >= 0 && sState[id] === ST.STATIC && (sType[id] === T.SLAB ? sSize[id * 3] >= 0.9 && sSize[id * 3 + 2] >= 0.9 : sType[id] === T.PILLAR ? sSize[id * 3 + 1] >= 0.9 && memberPos(id) >= 0 : carvable(id));
const BAR = (t) => t === T.PILLAR || t === T.CORNICE || t === T.TRIM || t === T.STONE || t === T.METAL;
// What the cutter can do to the member a ray has found. 2: saw a line in it (wall, floor). 1: saw it through (a
// column, a length of cornice or kerb). 0: neither.
export function cutKind(id) {
  if (!(id >= 0 && id < CAP) || sState[id] !== ST.STATIC) return 0;
  const P = sPanel[id] >= 0 ? sPanel[id] : id;
  const r = panels.get(P);
  if (r && r.bar) return 1;
  if (sheet(P)) return 2;
  if (id === P && id < nBase && !sVirt[id] && BAR(sType[id]) && Math.max(sSize[id * 3], sSize[id * 3 + 1], sSize[id * 3 + 2]) >= 0.7) return 1;
  return 0;
}
// the two directions a floor bay runs in (its own local x and z), for the cutter to keep its lines square to
export function segAxes(id, e1, e2) {
  const P = sPanel[id] >= 0 ? sPanel[id] : id, q = P * 4;
  pq[0] = sQuat[q]; pq[1] = sQuat[q + 1]; pq[2] = sQuat[q + 2]; pq[3] = sQuat[q + 3];
  qRot(pq, 1, 0, 0, tv); e1.set(tv[0], tv[1], tv[2]);
  qRot(pq, 0, 0, 1, tv); e2.set(tv[0], tv[1], tv[2]);
}
// Saw from one point to another across the member under them (world coordinates; the line is clipped to the
// member). Returns the number of cells cut. Nothing is redrawn until cutFlush().
export function cutLine(id, x0, y0, z0, x1, y1, z1) {
  if (!(id >= 0 && id < CAP)) return 0;
  const P = sPanel[id] >= 0 ? sPanel[id] : id;
  if (!sheet(P)) return 0;
  let r = panels.get(P);
  if (r && r.bar) return 0;
  if (!r) r = panelRec(P, true);
  else if (r.nx > 1 && r.cw > 0.17 && r.nx * 3 <= 120 && r.ny * 3 <= 120) refine(r, 3);
  const { nx, ny, cw, ch, cells } = r;
  if (!r.kerf) r.kerf = new Uint8Array(nx * ny);
  toRec(r, x0, y0, z0); let ax = pl[0], ay = pl[1]; const az = pl[2];
  toRec(r, x1, y1, z1); let bx = pl[0], by = pl[1];
  if (nx === 1) {
    // a pier is sawn across, never slit down its length; and a cut on any face goes right through
    if (Math.abs(by - ay) > ch && Math.abs(by - ay) > 1.2 * Math.hypot(bx - ax, pl[2] - az)) return 0;
    if (Math.abs(pl[2]) > sSize[P * 3 + 2] * 0.5 + 0.6 || Math.min(ax, bx) > r.W + 0.6 || Math.max(ax, bx) < -0.6) return 0;
    ax = bx = r.W * 0.5;
  }
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (Math.min(cw, ch) * 0.45)));
  const q = P * 4, win = sType[P] === T.WALL && sGlass[P] >= 0;
  let m = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    const cx = Math.floor(x / cw), cy = Math.floor(y / ch);
    if (cx < 0 || cy < 0 || cx >= nx || cy >= ny) continue;
    const k = cy * nx + cx;
    if (!cells[k]) continue;
    cells[k] = 0; r.kerf[k] = 1; m++;
    if (win && Math.abs(x - sWin[q]) < sWin[q + 2] && y > sWin[q + 1] && y < sWin[q + 1] + sWin[q + 3]) { fromRec(r, x, y, tv); shatterGlass(P, tv[0], tv[1], tv[2]); }
  }
  if (m) { r.gone += m; r.kerfN += m; r.cut = true; cutDirty.add(r); }
  return m;
}
// where a member sits in its building's frame: storey * 65536 + slot
function memberPos(P) {
  const B = buildings[sBld[P]];
  if (!B) return -1;
  if (!B.pidx) {
    B.pidx = new Map();
    for (let f = 0; f < B.F; f++) {
      const ring = B.ring[f]; for (let j = 0; j < ring.length; j++) B.pidx.set(ring[j], f * 65536 + j);
      const sl = B.slab[f]; if (sl) for (let c = 0; c < sl.length; c++) B.pidx.set(sl[c], f * 65536 + c);
    }
  }
  const v = B.pidx.get(P);
  return v === undefined ? -1 : v;
}
// the members a part of P could be joined to: [left, right, above, below] for a wall, the four bays round a floor bay
const nb4 = [-1, -1, -1, -1];
function neighbours(P) {
  nb4[0] = nb4[1] = nb4[2] = nb4[3] = -1;
  const k = memberPos(P);
  if (k < 0) return nb4;
  const B = buildings[sBld[P]], f = k >> 16, j = k & 65535;
  if (sType[P] === T.SLAB) { const sl = B.slab[f]; for (let i = 0; i < 4; i++) { const c = B.cellNbr[j * 4 + i]; nb4[i] = c >= 0 ? sl[c] : -2; } }
  else {
    const ring = B.ring[f], nS = ring.length;
    nb4[0] = ring[(j + nS - 1) % nS]; nb4[1] = ring[(j + 1) % nS];
    nb4[2] = f + 1 < B.F ? B.ring[f + 1][j] : -1; nb4[3] = f > 0 ? B.ring[f - 1][j] : -1;
  }
  return nb4;
}
// Is there uncut masonry of member Q at this point? 0: no. 1: yes, and it is part of the standing building.
// 2 + n: yes, and it belongs to part n of a sawn member that is being looked at in the same pass.
function probe(Q, x, y, z) {
  if (Q < 0 || sState[Q] !== ST.STATIC) return 0;
  const o = panels.get(Q);
  if (!o || o.bar) {
    if (o && sSever[Q]) return 0;
    const p = Q * 3, q = Q * 4;
    pq[0] = -sQuat[q]; pq[1] = -sQuat[q + 1]; pq[2] = -sQuat[q + 2]; pq[3] = sQuat[q + 3];
    qRot(pq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], pl);
    return Math.abs(pl[0]) < sSize[p] * 0.5 + 0.7 && Math.abs(pl[1]) < sSize[p + 1] * 0.5 + 0.7 && Math.abs(pl[2]) < sSize[p + 2] * 0.5 + 0.7 ? 1 : 0;
  }
  toRec(o, x, y, z);
  if (pl[0] < -0.7 || pl[0] > o.W + 0.7 || pl[1] < -0.7 || pl[1] > o.H + 0.7 || Math.abs(pl[2]) > 1.1) return 0;
  const cx = Math.min(o.nx - 1, Math.max(0, Math.floor(pl[0] / o.cw))), cy = Math.min(o.ny - 1, Math.max(0, Math.floor(pl[1] / o.ch)));
  const k = cy * o.nx + cx;
  if (!o.cells[k]) return 0;
  return o.lab ? 2 + o.base + o.lab[k] - 1 : 1;
}
// label the connected parts of a sawn member; returns how many there are
function winMask(r) {
  const { nx, ny, cw, ch } = r, N = nx * ny, P = r.id, q = P * 4;
  if (r.wmask && r.wmask.length === N) return r.wmask;
  const m = r.wmask = new Uint8Array(N);
  if (sType[P] === T.WALL && (sInfo[q + 2] & 1) !== 0 && sWin[q + 2] > 0) {
    const x0 = sWin[q] - sWin[q + 2], x1 = sWin[q] + sWin[q + 2], y0 = sWin[q + 1], y1 = y0 + sWin[q + 3];
    for (let cy = 0; cy < ny; cy++) for (let cx = 0; cx < nx; cx++) { const x = (cx + 0.5) * cw, y = (cy + 0.5) * ch; if (x > x0 && x < x1 && y > y0 && y < y1) m[cy * nx + cx] = 1; }
  }
  return m;
}
function labelParts(r) {
  const { nx, ny } = r, N = nx * ny, wm = winMask(r);
  // a window opening is glass and air: it joins nothing to anything
  let cells = r.cells;
  if (r.solid && r.solid.length === N) r.solid.set(cells); else r.solid = Uint8Array.from(cells);
  cells = r.solid;
  for (let k = 0; k < N; k++) if (wm[k]) cells[k] = 0;
  if (!r.lab || r.lab.length !== N) r.lab = new Int16Array(N); else r.lab.fill(0);
  if (gridStack.length < N) { gridTmp = new Uint8Array(N); gridStack = new Int32Array(N); }
  const lab = r.lab, st = gridStack;
  let n = 0;
  for (let s0 = 0; s0 < N; s0++) {
    if (!cells[s0] || lab[s0]) continue;
    n++;
    let sp = 0; st[sp++] = s0; lab[s0] = n;
    while (sp > 0) {
      const i = st[--sp], cx = i % nx, cy = (i / nx) | 0;
      if (cx > 0 && cells[i - 1] && !lab[i - 1]) { lab[i - 1] = n; st[sp++] = i - 1; }
      if (cx < nx - 1 && cells[i + 1] && !lab[i + 1]) { lab[i + 1] = n; st[sp++] = i + 1; }
      if (cy > 0 && cells[i - nx] && !lab[i - nx]) { lab[i - nx] = n; st[sp++] = i - nx; }
      if (cy < ny - 1 && cells[i + nx] && !lab[i + nx]) { lab[i + nx] = n; st[sp++] = i + nx; }
    }
  }
  return n;
}
// the largest rectangle of cells carrying label L: fills rc = [x, y, w, h], returns its area in cells
const rc = [0, 0, 0, 0];
let hist = new Int16Array(128), hstk = new Int16Array(130);
function bigRect(r, L) {
  const { nx, ny, lab } = r;
  if (hist.length < nx + 1) { hist = new Int16Array(nx + 1); hstk = new Int16Array(nx + 2); }
  hist.fill(0);
  let best = 0;
  for (let cy = 0; cy < ny; cy++) {
    for (let cx = 0; cx < nx; cx++) hist[cx] = lab[cy * nx + cx] === L ? hist[cx] + 1 : 0;
    let sp = 0;
    for (let cx = 0; cx <= nx; cx++) {
      const h = cx < nx ? hist[cx] : 0;
      while (sp > 0 && hist[hstk[sp - 1]] >= h) {
        const hh = hist[hstk[--sp]], left = sp > 0 ? hstk[sp - 1] + 1 : 0, a = hh * (cx - left);
        if (a > best) { best = a; rc[0] = left; rc[1] = cy - hh + 1; rc[2] = cx - left; rc[3] = hh; }
      }
      hstk[sp++] = cx;
    }
  }
  return best;
}
// a free part leaves the member as a few square-cut blocks, the biggest first; slivers too small to matter are lost
function dropPart(r, L, vx, vy, vz) {
  const { nx, ny, cw, ch, cells, lab, W, H } = r, P = r.id, q4 = P * 4, wm = r.wmask;
  // a part that bordered the window takes the window with it
  if (wm && !r.winDrop) for (let k = 0; k < lab.length && !r.winDrop; k++) if (lab[k] === L) { const cx = k % nx, cy = (k / nx) | 0; if ((cx > 0 && wm[k - 1]) || (cx < nx - 1 && wm[k + 1]) || (cy > 0 && wm[k - nx]) || (cy < ny - 1 && wm[k + nx])) r.winDrop = true; }
  const hasWin = sType[P] === T.WALL && (sInfo[q4 + 2] & 1) !== 0 && sWin[q4 + 2] > 0;
  const wx0 = sWin[q4] - sWin[q4 + 2], wx1 = sWin[q4] + sWin[q4 + 2], wy0 = sWin[q4 + 1], wy1 = wy0 + sWin[q4 + 3];
  let made = 0;
  for (let it = 0; it < 14; it++) {
    const a = bigRect(r, L);
    if (a < 1) break;
    const x = rc[0], y = rc[1], w = rc[2], h = rc[3];
    for (let cy = y; cy < y + h; cy++) for (let cx = x; cx < x + w; cx++) { const k = cy * nx + cx; lab[k] = 0; cells[k] = 0; }
    r.gone += a;
    const pw = w * cw, ph = h * ch;
    if (pw * ph < 0.05 || Math.min(pw, ph) < 0.11) { if (it > 3) break; continue; }
    if (hasWin) { const ov = Math.max(0, Math.min(x * cw + pw, wx1) - Math.max(x * cw, wx0)) * Math.max(0, Math.min(y * ch + ph, wy1) - Math.max(y * ch, wy0)); if (ov > pw * ph * 0.6) continue; }
    const id = pieceOf(P, x * cw, y * ch, pw, ph, W, H);
    if (id < 0) break;
    sClean[id] = 1;
    writeMatrix(id);
    const k = it === 0 ? 1 : 0.7;
    if (!(dyn.length < MAX_DYN - 40 && makeDynamic(id, vx * k, vy, vz * k, (rnd() - 0.5) * 0.5, (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.5)) && sState[id] !== ST.GHOST) makeGhost(id, vx, vy - 1, vz, rnd() - 0.5, 0, rnd() - 0.5);
    writeMatrix(id);
    made++;
  }
  // whatever is left of the part is crumbs
  for (let k = 0; k < lab.length; k++) if (lab[k] === L) { lab[k] = 0; cells[k] = 0; r.gone++; }
  return made;
}
// Settle everything sawn since the last call: free parts drop (pushed gently along vx, vz), severed panels stop
// carrying, and what is left standing is redrawn. Returns the number of blocks that came free.
export function cutFlush(vx, vz) {
  if (!cutDirty.size) return 0;
  const S = [];
  for (const r of cutDirty) if (panels.get(r.id) === r && sState[r.id] === ST.STATIC) S.push(r);
  cutDirty.clear();
  const nDirty = S.length, seen = new Set(S.map((r) => r.id));
  // sawn neighbours a part may be hanging from are looked at in the same pass
  for (let i = 0; i < S.length && S.length < 60; i++) {
    const nb = neighbours(S[i].id);
    for (let k = 0; k < 4; k++) { const o = nb[k] >= 0 ? panels.get(nb[k]) : null; if (o && o.kerfN && !o.bar && !seen.has(o.id) && sState[o.id] === ST.STATIC) { seen.add(o.id); S.push(o); } }
  }
  let total = 0;
  for (const r of S) { r.base = total; r.nParts = labelParts(r); total += r.nParts; }
  const anch = new Uint8Array(total), links = [];
  const mark = (r, k, res) => { const me = r.base + r.lab[k] - 1; if (res === 1) anch[me] = 1; else if (res >= 2 && res - 2 !== me) links.push(me, res - 2); };
  for (const r of S) {
    const { nx, ny, cw, ch, lab } = r, P = r.id, nb = neighbours(P).slice(), E = 0.14;
    const flat = r.ax === 1;
    for (let cy = 0; cy < ny; cy++) {
      const v = (cy + 0.5) * ch;
      let k = cy * nx;
      if (lab[k]) { if (nb[0] === -2) mark(r, k, 1); else { fromRec(r, -E, v, tv); const x = tv[0], y = tv[1], z = tv[2]; mark(r, k, probe(nb[0], x, y, z) || (flat ? 0 : probe(nb[1], x, y, z))); } }
      k = cy * nx + nx - 1;
      if (lab[k]) { if (nb[1] === -2) mark(r, k, 1); else { fromRec(r, r.W + E, v, tv); const x = tv[0], y = tv[1], z = tv[2]; mark(r, k, probe(nb[1], x, y, z) || (flat ? 0 : probe(nb[0], x, y, z))); } }
    }
    for (let cx = 0; cx < nx; cx++) {
      const u = (cx + 0.5) * cw;
      let k = (ny - 1) * nx + cx;
      if (lab[k]) { const Q = flat ? nb[3] : nb[2]; if (Q === -2) mark(r, k, 1); else { fromRec(r, u, r.H + E, tv); mark(r, k, probe(Q, tv[0], tv[1], tv[2])); } }
      k = cx;
      if (flat && lab[k]) { if (nb[2] === -2) mark(r, k, 1); else { fromRec(r, u, -E, tv); mark(r, k, probe(nb[2], tv[0], tv[1], tv[2])); } }
      // the foot of a pier stands on the pier below it, or on the ground
      else if (lab[k] && sType[P] === T.PILLAR) { if (nb[3] < 0) { if (sFloor[P] === 0) mark(r, k, 1); } else { fromRec(r, u, -E, tv); mark(r, k, probe(nb[3], tv[0], tv[1], tv[2])); } }
    }
    if (flat) {
      // a column under a corner of the bay holds whatever part of the floor sits on it
      const B = buildings[sBld[P]], pos = memberPos(P);
      if (pos >= 0) {
        const f = pos >> 16, ac = B.cellAnchC[pos & 65535], ic = B.icol[f];
        if (ac && ic) for (let i = 0; i < ac.length; i++) {
          const c = ic[ac[i]];
          if (sState[c] !== ST.STATIC || sSever[c]) continue;
          toRec(r, sPos[c * 3], sPos[c * 3 + 1], sPos[c * 3 + 2]);
          const cx = Math.min(nx - 1, Math.max(0, Math.floor(pl[0] / cw))), cy = Math.min(ny - 1, Math.max(0, Math.floor(pl[1] / ch)));
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < nx && y < ny && lab[y * nx + x]) anch[r.base + lab[y * nx + x] - 1] = 1; }
        }
      }
    }
  }
  // what a held part is joined to is held too
  for (let again = true; again; ) { again = false; for (let i = 0; i < links.length; i += 2) { const a = links[i], b = links[i + 1]; if (anch[a] !== anch[b]) { anch[a] = anch[b] = 1; again = true; } } }
  let freed = 0;
  for (let i = 0; i < S.length; i++) {
    const r = S[i], P = r.id, p = P * 3;
    let dropped = 0;
    for (let L = 1; L <= r.nParts; L++) if (!anch[r.base + L - 1]) {
      const flat = r.ax === 1;
      dropped += dropPart(r, L, flat ? 0 : vx, flat ? -0.6 : -0.2, flat ? 0 : vz) || 1;
    }
    r.lab = null;
    if (r.winDrop && r.wmask) {
      let n = 0;
      for (let k = 0; k < r.cells.length; k++) if (r.wmask[k] && r.cells[k]) { r.cells[k] = 0; n++; }
      r.gone += n; r.winDrop = false; r.wmask.fill(0);
      shatterGlass(P, sPos[p], sPos[p + 1], sPos[p + 2]);
    }
    if (!dropped && i >= nDirty) continue;
    freed += dropped;
    if (dropped) {
      if (G.audio) G.audio.masonry(sPos[p], sPos[p + 1], sPos[p + 2], 0.45);
      // whatever was fixed to, or stood on, the part that went
      const dl = sDeps[P];
      if (dl) for (let k = 0; k < dl.length; k++) {
        const c = dl[k];
        if (sState[c] !== ST.STATIC) continue;
        toRec(r, sPos[c * 3], sPos[c * 3 + 1], sPos[c * 3 + 2]);
        const cx = Math.min(r.nx - 1, Math.max(0, Math.floor(pl[0] / r.cw))), cy = Math.min(r.ny - 1, Math.max(0, Math.floor(pl[1] / r.ch)));
        if (r.cells[cy * r.nx + cx]) continue;
        if (sType[c] === T.TRIM) makeGhost(c, (rnd() - 0.5) * 2, rnd(), (rnd() - 0.5) * 2, rnd() * 6 - 3, rnd() * 6 - 3, rnd() * 6 - 3);
        else if (sVirt[c]) failPanel(panels.get(c), 0, -0.5, 0, true);
        else { releaseDeps(c, 0, -0.5, 0); makeDynamic(c, (rnd() - 0.5) * 0.6, -0.3, (rnd() - 0.5) * 0.6, rnd() - 0.5, rnd() - 0.5, rnd() - 0.5); }
      }
      if (sBld[P] >= 0) dirtyB.add(sBld[P]);
    }
    let left = 0;
    for (let k = 0; k < r.cells.length; k++) left += r.cells[k];
    if (!left) { failPanel(r, 0, -0.5, 0, true); continue; }
    if (!r.ax) { const sev = bearing(r) < 0.45 ? 1 : 0; if (sev !== sSever[P]) { sSever[P] = sev; if (sBld[P] >= 0) dirtyB.add(sBld[P]); } }
    if (!applyPanel(r)) failPanel(r, 0, -0.5, 0, true);
  }
  return freed;
}
// Saw a column or a run of stonework through at a point. The lower length of a column stays where it is and the
// upper comes away; of anything else the shorter end comes away. A column cut through carries nothing.
export function cutBar(id, x, y, z, vx, vz) {
  if (cutKind(id) !== 1 || pieceFree.length < 4) return false;
  let P = id, r = panels.get(sPanel[id] >= 0 ? sPanel[id] : id);
  if (sPanel[id] >= 0) P = sPanel[id];
  const p = id * 3, q = id * 4, sz = [sSize[p], sSize[p + 1], sSize[p + 2]];
  const a = sz[1] >= sz[0] && sz[1] >= sz[2] ? 1 : sz[0] >= sz[2] ? 0 : 2, L = sz[a];
  if (L < 0.7) return false;
  pq[0] = -sQuat[q]; pq[1] = -sQuat[q + 1]; pq[2] = -sQuat[q + 2]; pq[3] = sQuat[q + 3];
  qRot(pq, x - sPos[p], y - sPos[p + 1], z - sPos[p + 2], pl);
  const c = Math.min(L / 2 - 0.22, Math.max(-L / 2 + 0.22, pl[a])), g = 0.035;
  const part = (lo, hi) => {
    const n = pieceFree.pop(), off = (lo + hi) / 2, o = [0, 0, 0], s2 = sz.slice();
    o[a] = off; s2[a] = hi - lo;
    pq[0] = sQuat[q]; pq[1] = sQuat[q + 1]; pq[2] = sQuat[q + 2]; pq[3] = sQuat[q + 3];
    qRot(pq, o[0], o[1], o[2], tv);
    let fl = sInfo[q + 2];
    if (sType[id] === T.PILLAR && a === 1) fl = lo > -L / 2 + 1e-3 ? fl & ~128 : fl & ~16;   // only the top length keeps the capital, only the bottom one the plinth
    setSeg(n, {
      type: sType[id], bld: sBld[id], floor: sFloor[id], x: sPos[p] + tv[0], y: sPos[p + 1] + tv[1], z: sPos[p + 2] + tv[2], q: pq,
      sx: s2[0], sy: s2[1], sz: s2[2], style: sInfo[q + 1], flags: fl, seed: sInfo[q + 3],
      u0: sUV[q] + (a === 0 ? off : 0), y0: sUV[q + 1] + (a === 1 ? lo + L / 2 : 0), w0: sUV[q + 3], win: [sWin[q], sWin[q + 1], sWin[q + 2], sWin[q + 3]], tint: [sTint[p], sTint[p + 1], sTint[p + 2]],
    });
    sUV[n * 4 + 2] = sUV[q + 2];
    const b = batches[segBatch[n]];
    if (n - b.a + 1 > b.mesh.count) b.mesh.count = n - b.a + 1;
    markA(n);
    return n;
  };
  const lo = part(-L / 2, c - g), hi = part(c + g, L / 2);
  if (!r) {
    r = { id: P, bar: true, pieces: [], holes: [], kerfN: 1, cells: null };
    panels.set(P, r);
    sVirt[P] = 1;
    const col = sCol[P];
    if (col) { nFixed--; G.collMap.delete(col.handle); G.world.removeCollider(col, false); sCol[P] = null; }
    gridRemove(P);
    hideMatrix(P);
    if (sType[P] === T.PILLAR) { sSever[P] = 1; if (sBld[P] >= 0) dirtyB.add(sBld[P]); }
  } else {
    const i = r.pieces.indexOf(id);
    if (i >= 0) r.pieces.splice(i, 1);
    sPanel[id] = -1; kill(id);
  }
  // which end stays: the foot of anything upright, otherwise the longer end
  const up = a === 1 && Math.abs(sQuat[q]) < 0.2 && Math.abs(sQuat[q + 2]) < 0.2;
  const keep = up || c > 0 ? lo : hi, go = keep === lo ? hi : lo;
  sPanel[keep] = P; gridAdd(keep); writeMatrix(keep); r.pieces.push(keep);
  sClean[go] = 1; writeMatrix(go);
  if (!makeDynamic(go, (vx || 0) * 0.7 + (rnd() - 0.5) * 0.3, -0.2, (vz || 0) * 0.7 + (rnd() - 0.5) * 0.3, (rnd() - 0.5) * 0.4, 0, (rnd() - 0.5) * 0.4) && sState[go] !== ST.GHOST) makeGhost(go, vx || 0, -1, vz || 0, rnd() - 0.5, 0, rnd() - 0.5);
  writeMatrix(go);
  return true;
}
// the direction a wall panel or a floor bay faces (through its thickness)
export function segNormal(id, out) {
  const P = sPanel[id] >= 0 ? sPanel[id] : id, q = P * 4;
  pq[0] = sQuat[q]; pq[1] = sQuat[q + 1]; pq[2] = sQuat[q + 2]; pq[3] = sQuat[q + 3];
  if (sType[P] === T.SLAB) qRot(pq, 0, 1, 0, tv); else qRot(pq, 0, 0, 1, tv);
  out.set(tv[0], tv[1], tv[2]);
}
export const segSevered = (id) => (id >= 0 && id < CAP ? sSever[id] : 0);
// The loose piece a ray found, as a rigid body that can be carried: one already tumbling, or one at rest that is
// picked up again. Returns null for anything still part of a building.
let heldId = -1;
export function grabSeg(id) {
  if (!(id >= 0 && id < CAP)) return null;
  const st = sState[id];
  if (st === ST.FROZEN) { wakeAbove(id); makeDynamic(id, 0, 0.6, 0, 0, 0, 0); }
  else if (st === ST.GHOST) { makeDynamic(id, sVel[id * 3], sVel[id * 3 + 1], sVel[id * 3 + 2], 0, 0, 0); }
  return sState[id] === ST.DYN ? sBody[id] : null;
}
export function setHeld(id) { heldId = id; }
export const segBody = (id) => (id >= 0 && id < CAP && sState[id] === ST.DYN ? sBody[id] : null);
// nearest loose piece worth picking up within r of a point (rubble at rest has no collider for a ray to find)
export function nearestLoose(x, y, z, r) {
  const l = gridQuery(x, z, r);
  let best = -1, bd = r;
  for (let i = 0; i < l.length; i++) {
    const o = l[i], op = o * 3;
    if (sState[o] !== ST.FROZEN || sPend[o]) continue;
    const big = Math.max(sSize[op], sSize[op + 1], sSize[op + 2]);
    if (big < 0.3 || big > 4.5) continue;
    const d = Math.hypot(sPos[op] - x, sPos[op + 1] - y, sPos[op + 2] - z) - big * 0.3;
    if (d < bd) { bd = d; best = o; }
  }
  if (best >= 0) return best;
  for (let i = 0; i < dyn.length; i++) {
    const o = dyn[i], op = o * 3;
    const d = Math.hypot(sPos[op] - x, sPos[op + 1] - y, sPos[op + 2] - z);
    if (d < bd) { bd = d; best = o; }
  }
  return best;
}
// Loose debris passing through a pair of linked gates. Each gate: { p, n, u, v, hw, hh } (centre, outward normal,
// across, up). A piece moving into one comes out of the other with its speed turned to match.
export function throughGates(g0, g1) {
  let moved = 0;
  for (let k = 0; k < 2; k++) {
    const a = k ? g1 : g0, b = k ? g0 : g1;
    for (let i = dyn.length - 1; i >= 0; i--) {
      const id = dyn[i]; if (id === heldId) continue;
      const p = id * 3;
      if (Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) > a.hh * 2.1) continue;
      const lx = sPos[p] - a.p.x, ly = sPos[p + 1] - a.p.y, lz = sPos[p + 2] - a.p.z;
      const dn = lx * a.n.x + ly * a.n.y + lz * a.n.z;
      if (dn < -0.1 || dn > 0.9) continue;
      const du = lx * a.u.x + ly * a.u.y + lz * a.u.z, dv = lx * a.v.x + ly * a.v.y + lz * a.v.z;
      if (Math.abs(du) > a.hw || Math.abs(dv) > a.hh) continue;
      const body = sBody[id], vel = body.linvel();
      const vn = vel.x * a.n.x + vel.y * a.n.y + vel.z * a.n.z;
      if (vn > -0.6) continue;
      const vu = vel.x * a.u.x + vel.y * a.u.y + vel.z * a.u.z, vv = vel.x * a.v.x + vel.y * a.v.y + vel.z * a.v.z;
      const o = 0.35 + Math.min(sSize[p], sSize[p + 1], sSize[p + 2]) * 0.5;
      body.setTranslation({ x: b.p.x - b.u.x * du + b.v.x * dv + b.n.x * o, y: b.p.y - b.u.y * du + b.v.y * dv + b.n.y * o, z: b.p.z - b.u.z * du + b.v.z * dv + b.n.z * o }, true);
      body.setLinvel({ x: -b.u.x * vu + b.v.x * vv - b.n.x * vn, y: -b.u.y * vu + b.v.y * vv - b.n.y * vn, z: -b.u.z * vu + b.v.z * vv - b.n.z * vn }, true);
      sBorn[id] = G.time; sPrevSp[id] = 0; moved++;
    }
    for (let i = ghosts.length - 1; i >= 0; i--) {
      const id = ghosts[i], p = id * 3;
      const lx = sPos[p] - a.p.x, ly = sPos[p + 1] - a.p.y, lz = sPos[p + 2] - a.p.z;
      const dn = lx * a.n.x + ly * a.n.y + lz * a.n.z;
      if (dn < -0.1 || dn > 0.9) continue;
      const du = lx * a.u.x + ly * a.u.y + lz * a.u.z, dv = lx * a.v.x + ly * a.v.y + lz * a.v.z;
      if (Math.abs(du) > a.hw || Math.abs(dv) > a.hh) continue;
      const vx = sVel[p], vy = sVel[p + 1], vz = sVel[p + 2];
      const vn = vx * a.n.x + vy * a.n.y + vz * a.n.z;
      if (vn > -0.6) continue;
      const vu = vx * a.u.x + vy * a.u.y + vz * a.u.z, vv = vx * a.v.x + vy * a.v.y + vz * a.v.z;
      sPos[p] = b.p.x - b.u.x * du + b.v.x * dv + b.n.x * 0.4; sPos[p + 1] = b.p.y - b.u.y * du + b.v.y * dv + b.n.y * 0.4; sPos[p + 2] = b.p.z - b.u.z * du + b.v.z * dv + b.n.z * 0.4;
      sVel[p] = -b.u.x * vu + b.v.x * vv - b.n.x * vn; sVel[p + 1] = -b.u.y * vu + b.v.y * vv - b.n.y * vn; sVel[p + 2] = -b.u.z * vu + b.v.z * vv - b.n.z * vn;
      moved++;
    }
  }
  return moved;
}
// Masonry coming down hard: cb(x, y, z, volume) for every fragment of some size falling faster than 4 m/s,
// whether it is a rigid body or one of the cheaper ones
export function fallingHeavy(cb) {
  for (let i = 0; i < dyn.length; i++) {
    const id = dyn[i], b = sBody[id], p = id * 3;
    if (!b) continue;
    const vol = sSize[p] * sSize[p + 1] * sSize[p + 2];
    if (vol < 0.03) continue;
    if (b.linvel().y > -4) continue;
    const t = b.translation();
    cb(t.x, t.y, t.z, vol);
  }
  for (let i = 0; i < ghosts.length; i++) {
    const id = ghosts[i], p = id * 3;
    if (sVel[p + 1] > -4) continue;
    const vol = sSize[p] * sSize[p + 1] * sSize[p + 2];
    if (vol >= 0.03) cb(sPos[p], sPos[p + 1], sPos[p + 2], vol);
  }
}
// Paving and sub-base thrown out of a crater of radius r: lumps of asphalt and clods of fill
// A torn-off piece of a wrecked car (style 3: burnt sheet steel, or rubber when the tint is black). Big pieces are
// real bodies that can be pushed about and picked up; the small ones just fly and settle.
export function scrap(x, y, z, q, sx, sy, sz, tint, vx, vy, vz, solid) {
  if (!solid && ghosts.length > 1500) return -1;
  const c = allocChunk(T.CHUNKC, x, y, z, q || randQuat(rq), sx, sy, sz, tint, rnd(), 3);
  const wx = rnd() * 10 - 5, wy = rnd() * 10 - 5, wz = rnd() * 10 - 5;
  if (solid) makeDynamic(c, vx, vy, vz, wx, wy, wz); else { if (Math.max(sx, sy, sz) < 0.4) sBit[c] = 1; makeGhost(c, vx, vy, vz, wx, wy, wz); }
  writeMatrix(c);
  return c;
}
export function spoil(x, z, r) {
  if (ghosts.length > 1500) return;
  const n = Math.round((7 + r * 13) * (1 - 0.6 * loadK));
  for (let i = 0; i < n; i++) {
    const a = rnd() * 6.283, d = r * (0.15 + rnd() * 0.85), s = (0.10 + rnd() * rnd() * 0.42) * Math.min(1.3, 0.6 + r * 0.5);
    // slabs of the wearing course, dark on the face and grey where they broke, and clods of the fill under it
    const tint = rnd() < 0.6 ? [0.085 + rnd() * 0.02, 0.085 + rnd() * 0.02, 0.09 + rnd() * 0.02] : [0.27, 0.22, 0.16];
    const c = allocChunk(T.CHUNKC, x + Math.cos(a) * d, 0.12 + rnd() * 0.3, z + Math.sin(a) * d, randQuat(rq), s * (0.8 + rnd() * 0.8), s * (0.7 + rnd() * 0.6), s * (0.28 + rnd() * 0.3), tint, rnd(), 1);
    if (s < 0.3) sBit[c] = 1;
    const out = 2.5 + rnd() * 6.5;
    makeGhost(c, Math.cos(a) * out, 4 + rnd() * 9, Math.sin(a) * out, rnd() * 12 - 6, rnd() * 12 - 6, rnd() * 12 - 6);
    writeMatrix(c);
  }
}
export function blast(x, y, z, R, P, B) {
  if (!(B > 0)) B = R * 0.1;
  const Rg = R * 2.2;
  activate(x, z, Rg + 8, true);
  const l = gridQuery(x, z, Rg + 6).slice();
  breakList.length = 0; carveList.length = 0;
  const serial = ++blastSerial;
  for (let i = 0; i < l.length; i++) {
    const id = l[i];
    const st = sState[id];
    if (st !== ST.STATIC && st !== ST.FROZEN) continue;
    const p = id * 3;
    if (Math.abs(sPos[p + 1] - y) > Rg + 6) continue;
    const type = sType[id];
    if (st === ST.STATIC && type === T.WALL && (sPanel[id] >= 0 || carvable(id))) {
      // wall panels are holed, not knocked out whole (each panel once, however many parts it is in)
      const par = sPanel[id] >= 0 ? sPanel[id] : id;
      if (sStamp[par] !== serial) { sStamp[par] = serial; carveList.push(par); }
      continue;
    }
    const d = distBox(id, x, y, z);
    if (st === ST.FROZEN) {
      if (d < Math.min(R * 0.9, B * 4 + 2.5)) breakList.push(id, d);
      continue;
    }
    if (d < Rg && sGlass[id] >= 0 && G.glass && G.glass.crack(sGlass[id], x, y, z)) G.stats.glass++;
    if (d >= R) continue;
    const f = 1 - d / R;
    if (type === T.CONTEXT) { sUV[id * 4 + 2] = Math.min(1, sUV[id * 4 + 2] + f * 0.8); markA(id); continue; }
    if (B < 0.2 && (type === T.AWNING || type === T.MARQUEE || type === T.SIGN)) continue;   // a bullet goes through canvas and sheet metal and leaves it hanging
    // hard structure: destroyed inside its breach distance if the charge is big enough for it, weakened out to
    // twice that distance or by a smaller charge, only scorched beyond
    // (the towers are concrete-framed; the old blocks stand on brick piers and timber or cast-iron posts under
    // timber floors, with a concrete deck only at the roof)
    let hard = HARD[type], reach = REACH[type];
    if (type === T.PILLAR && sInfo[id * 4 + 1] === 1) hard = 1.6;
    else if (type === T.SLAB && (sInfo[id * 4 + 1] === 1 || (sInfo[id * 4 + 2] & 16))) { hard = 1.2; reach = 0.9; }
    const Rb = B * reach, xd = Math.max(d - 0.25, 0) / Rb;
    if (xd < 2) {
      const q = Math.min(1, B / hard);
      sHp[id] -= HP[type] * q * q * (xd < 1 ? 1.01 : 0.6 * (2 - xd) * (2 - xd));
    }
    if (sHp[id] <= 0) breakList.push(id, d);
    else if (xd < 2 || f > 0.35) { sUV[id * 4 + 2] = Math.min(1, sUV[id * 4 + 2] + (xd < 2 ? 0.25 + f * 0.5 : (f - 0.35) * 0.6) * (B < 0.2 ? 0.12 : 1)); markA(id); }
  }
  const pk = Math.sqrt(P / 260);
  const hseed = rnd();
  for (let i = 0; i < carveList.length; i++) carveAt(carveList[i], x, y, z, R, B, hseed, pk);
  for (let i = 0; i < breakList.length; i += 2) {
    const id = breakList[i], d = breakList[i + 1];
    const st = sState[id];
    if (st !== ST.STATIC && st !== ST.FROZEN) continue;
    const p = id * 3;
    let dx = sPos[p] - x, dy = sPos[p + 1] - y, dz = sPos[p + 2] - z;
    const dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy = dy / dl + 0.3; dz /= dl;
    const f = Math.max(1 - d / R, 0);
    const sp = (4 + 15 * f) * pk;
    const vx = dx * sp, vy = dy * sp, vz = dz * sp;
    const type = sType[id];
    if (st === ST.FROZEN) {
      const Rr = Math.min(R * 0.9, B * 4 + 2.5);
      wakeAbove(id);
      if (sBit[id]) {
        // loose grit is thrown again, or vaporised next to the charge
        if (d < Rr * 0.2 && rnd() < 0.4) { kill(id); continue; }
        const k = 0.5 + rnd() * 0.9;
        makeGhost(id, vx * k, Math.abs(vy) * k * 0.7 + 2 + rnd() * 4, vz * k, rnd() * 16 - 8, rnd() * 16 - 8, rnd() * 16 - 8);
        continue;
      }
      if (sNoCol[id] && d > Rr * 0.45) makeGhost(id, vx * 0.4, Math.abs(vy) * 0.5 + 2, vz * 0.4, rnd() * 4 - 2, rnd() * 4 - 2, rnd() * 4 - 2);
      else if (d < Rr * 0.28 && rnd() < 0.5) { if (G.fx) G.fx.dust(sPos[p], sPos[p + 1], sPos[p + 2], 2, 0.8); kill(id); }
      else if (d < Rr * 0.6 && (type <= T.SLAB || type === T.CHUNK || type === T.CHUNKC) && Math.max(sSize[p], sSize[p + 1], sSize[p + 2]) > 0.9) fracture(id, vx * 0.8, vy * 0.8 + 2, vz * 0.8, 4 * pk + 2, false, 0.5);   // rubble breaks down further
      else makeDynamic(id, vx * 0.8, vy * 0.8 + 2, vz * 0.8, rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4);
      continue;
    }
    if (sPanel[id] >= 0) { const pr = panels.get(sPanel[id]); if (pr) failPanel(pr, vx * 0.4, vy * 0.4, vz * 0.4, true); continue; }
    if (type === T.TRIM) { fracture(id, vx, vy, vz, 4 * pk + 2, true, 0.35); continue; }
    releaseDeps(id, vx, vy, vz);
    onGone(id, x, y, z);
    sUV[id * 4 + 2] = Math.min(1, 0.35 + f * 0.6); markA(id);
    if (type === T.CORNICE || type === T.AWNING || type === T.TILE || type === T.METAL || type === T.SIGN || type === T.MARQUEE) {
      makeDynamic(id, vx, vy, vz, rnd() * 8 - 4, rnd() * 8 - 4, rnd() * 8 - 4);
    } else {
      // piers, floors and odd bits of wall inside the breach are broken small
      if (G.fx && d < B) G.fx.dust(sPos[p], sPos[p + 1], sPos[p + 2], 3.5, 1);
      fracture(id, vx, vy, vz, 5 * pk + 2, false, d < B ? 0.95 : 0.6);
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
  // when a tick of the simulation costs more than a few milliseconds, less of what breaks off becomes a colliding
  // body (the rest falls as cheap free-flying rubble) and a collapse is fed out over more frames
  loadK = Math.min(1, Math.max(0, ((G.simLoad || 0) - 4) / 6));
  RIGID_FRAGS = 400 - 330 * loadK;
  // due structural releases (rate-limited so a tower collapse cascades over many frames)
  let budget = 150 - 100 * loadK;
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
  const crowded = dyn.length > 520 - 320 * loadK;
  for (let i = dyn.length - 1; i >= 0; i--) {
    const id = dyn[i], body = sBody[id];
    const t = body.translation(), r = body.rotation();
    const p = id * 3, q = id * 4;
    sPos[p] = t.x; sPos[p + 1] = t.y; sPos[p + 2] = t.z;
    sQuat[q] = r.x; sQuat[q + 1] = r.y; sQuat[q + 2] = r.z; sQuat[q + 3] = r.w;
    if (t.y < -30) { kill(id); continue; }
    activate(t.x, t.z, 5, true);
    if (id === heldId) { sBorn[id] = now; sPrevSp[id] = 0; writeMatrix(id); continue; }   // carried: never settles or breaks
    const age = now - sBorn[id];
    const v = body.linvel();
    const sp = Math.hypot(v.x, v.y, v.z);
    // settle rubble back into cheap fixed geometry; sooner when the pool is crowded
    if (body.isSleeping() || (age > (crowded ? 2.2 : 4.5) && sp < (crowded ? 0.9 : 0.45)) || age > 16) { freeze(id); continue; }
    const type = sType[id];
    const prev = sPrevSp[id];
    if (prev > 5 && sp < prev * 0.55 && age > 0.15) {
      // slammed into something
      const whole = type <= T.SLAB && !sClean[id];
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
  gritBudget = Math.min(2200, gritBudget + dt * 1700 * (1 - 0.8 * loadK));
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
  if ((sType[id] <= T.SLAB && rnd() < 0.93) || sType[id] === T.TRIM) {
    // it breaks up where it lands: slabs and blocks of mixed sizes lying around the impact, grit thrown outward
    const R = rubbleOf(id), type = R.type, style = R.style, tint = [R.tint[0], R.tint[1], R.tint[2]];
    const far = farFromCamera(x, z, 160);
    const B = sBld[id] >= 0 ? buildings[sBld[id]] : null;
    const k = far ? 0.3 : Math.min(1, Math.max(0.35, 1400 / (B ? B.segs.length : 300)));   // big buildings: fewer pieces per panel
    const m = shatterPattern(sx, sy, sz, Math.max(3, Math.round((4 + rnd() * 6) * k)), 0.4);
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
    if (id >= pieceBase) { sPanel[id] = -1; pieceFree.push(id); }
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
      addRange(g.aInfo, o * 4, n * 4); addRange(g.aUV, o * 4, n * 4); addRange(g.aWin, o * 4, n * 4); addRange(g.aTint, o * 3, n * 3); addRange(g.aSub, o * 4, n * 4); addRange(g.aHole, o * 4, n * 4);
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
