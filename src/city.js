// City generation: turns map data (OSM or fallback) into ground, rails and destructible buildings.
import * as THREE from 'three';
import { G, MAP_EXT, CODE_GROUND, GRP_WORLD } from './ctx.js';
import { rng, hashInt, clamp, polyArea, polyCentroid, pointInPoly, distSeg, simplifyRing, qYaw, qMul, qAxis } from './util.js';
import { RADIUS } from './map.js';
import { T, addSeg, addDep, setGlass, buildings } from './segs.js';
import { makeGroundMaterial, makeGlassMaterial, SUN_DIR } from './materials.js';
import { SIGN_ROWS, ROW, PLACES, findPlace } from './abilene.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const lin = (r, g, b) => { const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };
const ROADW = { motorway: 16, trunk: 16, primary: 15, secondary: 14, tertiary: 13, residential: 11, unclassified: 11, living_street: 9, service: 5.5, pedestrian: 6, track: 4 };
const FOOT = { footway: 2.4, path: 2.0, cycleway: 2.4, steps: 2.2 };

export const city = { roads: [], streets: [], rails: [], blds: [], landmarks: {}, intersections: [], context: [], parks: [], signs: { board: 0, letters: 0, hang: 0, blade: 0, neon: 0, awning: 0, real: 0 } };
export function inContext(x, z, m = 2) {
  for (const c of city.context) if (Math.abs(x - c[0]) < c[2] + m && Math.abs(z - c[1]) < c[3] + m) return true;
  return false;
}

// ---------------------------------------------------------------------------------------------------
// spatial helpers
// ---------------------------------------------------------------------------------------------------
const RC = 48;
const roadHash = new Map();
const bldHash = new Map();
const hk = (x, z) => Math.floor(x / RC) * 4096 + Math.floor(z / RC);
function hashSeg(map, ax, az, bx, bz, pad, item) {
  const x0 = Math.floor((Math.min(ax, bx) - pad) / RC), x1 = Math.floor((Math.max(ax, bx) + pad) / RC);
  const z0 = Math.floor((Math.min(az, bz) - pad) / RC), z1 = Math.floor((Math.max(az, bz) + pad) / RC);
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
    const k = x * 4096 + z;
    let a = map.get(k);
    if (!a) map.set(k, (a = []));
    a.push(item);
  }
}
// distance to nearest road centreline of given kinds; returns {d, s} (s = segment) or null
export function nearestRoad(x, z, streetsOnly) {
  const a = roadHash.get(hk(x, z));
  if (!a) return null;
  let best = null, bd = 1e9;
  for (const s of a) {
    if (streetsOnly && s.kind !== 'street') continue;
    const d = distSeg(x, z, s.ax, s.az, s.bx, s.bz);
    if (d < bd) { bd = d; best = s; }
  }
  return best ? { d: bd, s: best } : null;
}
export function onRoad(x, z, margin = 0) {
  const a = roadHash.get(hk(x, z));
  if (!a) return false;
  for (const s of a) {
    if (s.kind === 'foot') continue;
    if (distSeg(x, z, s.ax, s.az, s.bx, s.bz) < s.w / 2 + margin) return true;
  }
  return false;
}
export function onRail(x, z, margin = 0) {
  for (const r of city.rails) for (let i = 0; i < r.length - 1; i++) {
    if (distSeg(x, z, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1]) < 2.2 + margin) return true;
  }
  return false;
}
export function insideBuilding(x, z, margin = 0, except = null) {
  const a = bldHash.get(hk(x, z));
  if (!a) return null;
  for (const b of a) {
    if (b === except) continue;
    if (x < b.minx - margin || x > b.maxx + margin || z < b.minz - margin || z > b.maxz + margin) continue;
    if (pointInPoly(x, z, b.poly)) return b;
    if (margin > 0) {
      const p = b.poly;
      for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; if (distSeg(x, z, p[i][0], p[i][1], q[0], q[1]) < margin) return b; }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------
// parks: a lawn with brick walks crossing at a small plaza, shade trees, benches and lamps, and something to look
// at in the middle (a bandstand in the largest, a fountain in the others)
// ---------------------------------------------------------------------------------------------------
export function inPark(x, z, m = 0) {
  for (const p of city.parks) if (x > p.minx - m && x < p.maxx + m && z > p.minz - m && z < p.maxz + m && (m > 0 || pointInPoly(x, z, p.pts))) return p;
  return null;
}
function planParks(map) {
  const list = [];
  for (const src of map.parks || []) {
    let pts = simplifyRing(src.pts, 0.5);
    if (pts.length < 3) continue;
    let area = polyArea(pts);
    if (area < 0) { pts = pts.slice().reverse(); area = -area; }
    if (area < 220 || area > 26000) continue;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const q of pts) { minx = Math.min(minx, q[0]); maxx = Math.max(maxx, q[0]); minz = Math.min(minz, q[1]); maxz = Math.max(maxz, q[1]); }
    let [cx, cz] = polyCentroid(pts);
    if (!pointInPoly(cx, cz, pts)) { cx = (minx + maxx) / 2; cz = (minz + maxz) / 2; if (!pointInPoly(cx, cz, pts)) continue; }
    if (Math.hypot(cx, cz) > RADIUS + 60 || Math.min(maxx - minx, maxz - minz) < 9) continue;
    list.push({ pts, name: src.name || '', area, minx, maxx, minz, maxz, cx, cz });
  }
  list.sort((a, b) => b.area - a.area);
  city.parks = list.slice(0, 6);
  city.parks.forEach((P, i) => {
    const R = rng(7001 + i * 37);
    const W = P.maxx - P.minx, D = P.maxz - P.minz, alongX = W >= D;
    const pr = clamp(Math.min(W, D) * 0.22, 3, 6);
    P.plaza = { x: P.cx, z: P.cz, r: pr };
    P.feature = i === 0 && pr >= 4.5 ? 'bandstand' : 'fountain';
    const long = alongX ? [[P.minx, P.cz], [P.maxx, P.cz]] : [[P.cx, P.minz], [P.cx, P.maxz]];
    const cross = alongX ? [[P.cx, P.minz], [P.cx, P.maxz]] : [[P.minx, P.cz], [P.maxx, P.cz]];
    P.paths = [{ pts: long, w: 2.6 }, { pts: cross, w: 2.2 }];
    const onPath = (x, z, m) => Math.hypot(x - P.cx, z - P.cz) < pr + m || P.paths.some((q) => distSeg(x, z, q.pts[0][0], q.pts[0][1], q.pts[1][0], q.pts[1][1]) < q.w / 2 + m);
    const inside = (x, z, m) => pointInPoly(x - m, z - m, P.pts) && pointInPoly(x + m, z - m, P.pts) && pointInPoly(x - m, z + m, P.pts) && pointInPoly(x + m, z + m, P.pts);
    P.trees = []; P.benches = []; P.lamps = []; P.bins = [];
    for (let gx = P.minx + 3.5; gx < P.maxx - 2; gx += 8.5) for (let gz = P.minz + 3.5; gz < P.maxz - 2; gz += 8.5) {
      const x = gx + (R() - 0.5) * 3.4, z = gz + (R() - 0.5) * 3.4;
      if (R() < 0.18 || !inside(x, z, 2.2) || onPath(x, z, 2.4) || insideBuilding(x, z, 3)) continue;
      P.trees.push([x, z]);
    }
    // benches and lamps along the main walk, on opposite sides, facing it
    const a = long[0], b = long[1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L;
    let k = 0;
    for (let t = 5; t < L - 4; t += 9, k++) {
      const x0 = a[0] + ex * t, z0 = a[1] + ez * t, sd = k % 2 ? 1 : -1;
      if (Math.hypot(x0 - P.cx, z0 - P.cz) < pr + 2.4) continue;
      const bx = x0 - ez * sd * 2.1, bz = z0 + ex * sd * 2.1;
      if (inside(bx, bz, 1.1)) P.benches.push({ x: bx, z: bz, yaw: Math.atan2(x0 - bx, z0 - bz) });
      if (k % 2 === 0) { const lx = x0 + ez * sd * 1.9, lz = z0 - ex * sd * 1.9; if (inside(lx, lz, 0.5)) P.lamps.push({ x: lx, z: lz, yaw: 0 }); }
    }
    // round the plaza: benches facing the middle between the walks, a litter bin by the way in
    for (let q = 0; q < 4; q++) {
      const an = Math.PI / 4 + q * Math.PI / 2, rr = P.feature === 'fountain' ? pr - 0.75 : pr + 0.9;
      const bx = P.cx + Math.cos(an) * rr, bz = P.cz + Math.sin(an) * rr;
      if (inside(bx, bz, 1.1)) P.benches.push({ x: bx, z: bz, yaw: Math.atan2(P.cx - bx, P.cz - bz) });
    }
    const bn = [P.cx + ex * (pr + 0.5) - ez * 1.9, P.cz + ez * (pr + 0.5) + ex * 1.9];
    if (inside(bn[0], bn[1], 0.5)) P.bins.push({ x: bn[0], z: bn[1], yaw: 0 });
  });
}
const WHITE = lin(0.86, 0.85, 0.80), PARKGREEN = lin(0.16, 0.25, 0.19);
function buildParks(scene) {
  for (const P of city.parks) {
    const x = P.plaza.x, z = P.plaza.z, pr = P.plaza.r;
    const stone = (o) => addSeg(Object.assign({ type: T.STONE, flags: 1, seed: Math.random(), tint: [1, 1, 1], q: [0, 0, 0, 1] }, o));
    const wood = (o, tint) => addSeg(Object.assign({ type: T.STONE, flags: 2, seed: Math.random(), tint: tint || WHITE, q: [0, 0, 0, 1] }, o));
    if (P.feature === 'fountain') {
      // a round stone basin with a pedestal and bowl in the middle
      const rb = Math.min(pr - 1.5, 2.7), n = 12, len = 2 * rb * Math.tan(Math.PI / n) + 0.12;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        stone({ x: x + Math.cos(a) * rb, y: 0.26, z: z + Math.sin(a) * rb, q: qYaw(Math.PI / 2 - a), sx: len, sy: 0.52, sz: 0.34 });
      }
      const ped = stone({ x, y: 0.75, z, sx: 0.5, sy: 1.5, sz: 0.5 });
      addDep(ped, stone({ x, y: 1.58, z, q: qYaw(Math.PI / 4), sx: 1.5, sy: 0.16, sz: 1.5 }));
      addDep(ped, stone({ x, y: 1.92, z, sx: 0.26, sy: 0.52, sz: 0.26 }));
      const wg = new THREE.CircleGeometry(rb - 0.1, 28); wg.rotateX(-Math.PI / 2);
      const water = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x21434a, roughness: 0.06, metalness: 0.35 }));
      water.position.set(x, 0.36, z); water.receiveShadow = true; scene.add(water);
    } else {
      // an eight-sided bandstand: stone base, white posts and rails, a flat boarded roof
      const ap = Math.min(pr - 1.5, 3.3), side = 2 * ap * Math.tan(Math.PI / 8), rp = ap / Math.cos(Math.PI / 8) - 0.22;
      for (let k = 0; k < 4; k++) stone({ x, y: 0.27 - k * 0.003, z, q: qYaw(k * Math.PI / 4), sx: 2 * ap, sy: 0.54 - k * 0.006, sz: side });
      const posts = [];
      for (let i = 0; i < 8; i++) {
        const a = Math.PI / 8 + (i / 8) * Math.PI * 2;
        posts.push(wood({ x: x + Math.cos(a) * rp, y: 0.54 + 1.35, z: z + Math.sin(a) * rp, q: qYaw(-a), sx: 0.16, sy: 2.7, sz: 0.16 }));
      }
      const alongX = P.maxx - P.minx >= P.maxz - P.minz;
      for (let i = 0; i < 8; i++) {
        const a0 = Math.PI / 8 + (i / 8) * Math.PI * 2, am = a0 + Math.PI / 8;
        const mx = x + Math.cos(am) * ap * 0.955, mz = z + Math.sin(am) * ap * 0.955, yaw = Math.PI / 2 - am;
        // the two sides on the main walk are left open as the way in
        const open = Math.abs(alongX ? Math.sin(am) : Math.cos(am)) < 0.2;
        if (!open) {
          addDep(posts[i], wood({ x: mx, y: 0.54 + 0.92, z: mz, q: qYaw(yaw), sx: side - 0.2, sy: 0.07, sz: 0.07 }));
          addDep(posts[i], wood({ x: mx, y: 0.54 + 0.48, z: mz, q: qYaw(yaw), sx: side - 0.2, sy: 0.74, sz: 0.03 }));
        } else stone({ x: x + Math.cos(am) * (ap + 0.3), y: 0.14, z: z + Math.sin(am) * (ap + 0.3), q: qYaw(yaw), sx: side * 0.8, sy: 0.28, sz: 0.6 });
        addDep(posts[i], wood({ x: mx, y: 0.54 + 2.6, z: mz, q: qYaw(yaw), sx: side - 0.1, sy: 0.24, sz: 0.12 }));
      }
      for (let k = 0; k < 4; k++) {
        const roof = wood({ x, y: 0.54 + 2.84 - k * 0.004, z, q: qYaw(k * Math.PI / 4), sx: 2 * ap + 0.7, sy: 0.14 - k * 0.008, sz: side + 0.29 }, PARKGREEN);
        addDep(posts[k * 2], roof);
      }
      const cap = wood({ x, y: 0.54 + 3.11, z, q: qYaw(Math.PI / 8), sx: 1.5, sy: 0.4, sz: 1.5 }, PARKGREEN);
      addDep(posts[1], cap);
    }
  }
}

// ---------------------------------------------------------------------------------------------------
// preparation
// ---------------------------------------------------------------------------------------------------
function prepare(map) {
  planParks(map);
  for (const r of map.roads) {
    const hw = r.tags.highway;
    let kind, w;
    if (FOOT[hw]) { kind = 'foot'; w = FOOT[hw]; }
    else if (ROADW[hw]) { kind = hw === 'service' || hw === 'track' || hw === 'pedestrian' ? 'service' : 'street'; w = ROADW[hw]; }
    else if (/_link$/.test(hw)) { kind = 'street'; w = 8; }
    else continue;
    const tw = parseFloat(r.tags.width);
    if (tw > 2 && tw < 40) w = tw;
    else if (kind === 'street' && r.tags.lanes) w = clamp(parseFloat(r.tags.lanes) * 3.5 + 4, 9, 22);
    const pts = r.pts;
    const road = { pts, kind, w, name: r.tags.name || '' };
    city.roads.push(road);
    for (let i = 0; i < pts.length - 1; i++) {
      const s = { ax: pts[i][0], az: pts[i][1], bx: pts[i + 1][0], bz: pts[i + 1][1], w, kind, name: road.name, road };
      hashSeg(roadHash, s.ax, s.az, s.bx, s.bz, 40, s);
    }
  }
  city.streets = city.roads.filter((r) => r.kind === 'street');
  for (const r of map.rails) {
    // clip to a generous radius
    const pts = r.pts.filter((p) => Math.hypot(p[0], p[1]) < 1900);
    if (pts.length >= 2) city.rails.push(pts);
  }
  let idx = 0;
  for (const b of map.buildings) {
    let poly = simplifyRing(b.pts, 0.5);
    if (poly.length > 28) poly = simplifyRing(poly, 1.6);
    if (poly.length < 3) continue;
    let area = polyArea(poly);
    if (area < 0) { poly.reverse(); area = -area; }
    if (area < 16) continue;
    const [cx, cz] = polyCentroid(poly);
    if (Math.hypot(cx, cz) > RADIUS + 150) continue;
    let minx = 1e9, maxx = -1e9, minz = 1e9, maxz = -1e9;
    for (const p of poly) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
    if (maxx - minx < 3 || maxz - minz < 3) continue;
    if (inPark(cx, cz) && !b.tags.name) { idx++; continue; }   // the lot is a park now; later buildings keep their order, and with it their seed
    const B = { id: b.id, tags: b.tags || {}, poly, area, cx, cz, minx, maxx, minz, maxz, order: idx++ };
    city.blds.push(B);
    hashSeg(bldHash, minx, minz, maxx, maxz, 4, B);
  }
}

// intersections of named streets (for signals, crosswalks, parking exclusion)
function findIntersections() {
  const seen = new Map();
  const S = city.streets;
  const segs = [];
  for (const r of S) for (let i = 0; i < r.pts.length - 1; i++) segs.push({ r, a: r.pts[i], b: r.pts[i + 1] });
  const out = [];
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s = segs[i], t = segs[j];
    if (s.r === t.r) continue;
    if (s.r.name && s.r.name === t.r.name) continue;
    const d1x = s.b[0] - s.a[0], d1z = s.b[1] - s.a[1], d2x = t.b[0] - t.a[0], d2z = t.b[1] - t.a[1];
    const den = d1x * d2z - d1z * d2x;
    const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z);
    if (Math.abs(den) < 0.25 * l1 * l2) continue; // near-parallel
    const u = ((t.a[0] - s.a[0]) * d2z - (t.a[1] - s.a[1]) * d2x) / den;
    const v = ((t.a[0] - s.a[0]) * d1z - (t.a[1] - s.a[1]) * d1x) / den;
    const e1 = 1.5 / l1, e2 = 1.5 / l2;
    if (u < -e1 || u > 1 + e1 || v < -e2 || v > 1 + e2) continue;
    const x = s.a[0] + d1x * u, z = s.a[1] + d1z * u;
    if (Math.abs(x) > MAP_EXT || Math.abs(z) > MAP_EXT) continue;
    const key = Math.round(x / 9) + ',' + Math.round(z / 9);
    if (seen.has(key)) continue;
    const it = { x, z, d1: [d1x / l1, d1z / l1], w1: s.r.w, d2: [d2x / l2, d2z / l2], w2: t.r.w, n1: s.r.name, n2: t.r.name };
    seen.set(key, it);
    out.push(it);
  }
  city.intersections = out;
}
export function nearIntersection(x, z, r) {
  for (const it of city.intersections) if (Math.abs(it.x - x) < r && Math.abs(it.z - z) < r) return it;
  return null;
}

// ---------------------------------------------------------------------------------------------------
// ground
// ---------------------------------------------------------------------------------------------------
function buildGround(scene, map, renderer) {
  const maxT = renderer.capabilities.maxTextureSize || 4096;
  const N = Math.min(4096, maxT);
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d');
  const s = N / (2 * MAP_EXT);
  const X = (x) => (x + MAP_EXT) * s, Z = (z) => (z + MAP_EXT) * s;
  c.fillStyle = '#000'; c.fillRect(0, 0, N, N);
  c.lineJoin = 'round';
  const path = (pts, close) => { c.beginPath(); pts.forEach((p, i) => (i ? c.lineTo(X(p[0]), Z(p[1])) : c.moveTo(X(p[0]), Z(p[1])))); if (close) c.closePath(); };
  const stroke = (pts, w, col, cap) => { c.lineCap = cap || 'butt'; c.strokeStyle = col; c.lineWidth = w * s; path(pts, false); c.stroke(); };
  const fill = (pts, col, grow) => { c.fillStyle = col; path(pts, true); c.fill(); if (grow) { c.strokeStyle = col; c.lineWidth = grow * 2 * s; c.stroke(); } };
  // rail ballast bed (merged corridor reads as one gravel strip)
  for (const r of city.rails) stroke(r, 5.6, '#00f');
  for (const b of city.blds) fill(b.poly, '#0f0', 2.4);
  for (const p of map.parking) { const q = polyCentroid(p.pts); if (!inPark(q[0], q[1])) fill(p.pts, '#f00', 0); }
  for (const r of city.roads) if (r.kind === 'street') stroke(r.pts, r.w + 6.8, '#0f0', 'round');
  for (const r of city.roads) if (r.kind === 'foot') stroke(r.pts, r.w, '#0f0', 'round');
  for (const r of city.roads) if (r.kind === 'service') stroke(r.pts, r.w, '#f00', 'butt');
  for (const r of city.roads) if (r.kind === 'street') stroke(r.pts, r.w, '#f00', 'round');
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  const geo = new THREE.PlaneGeometry(9000, 9000, 1, 1);
  geo.rotateX(-Math.PI / 2);
  // soft occlusion round every footprint: stacked outlines of decreasing width add up towards the wall, so the
  // ground darkens over the last few metres and the buildings sit on it instead of meeting it on a hard line
  const N2 = 2048, cv2 = document.createElement('canvas');
  cv2.width = cv2.height = N2;
  const OE = 420, c2 = cv2.getContext('2d'), s2 = N2 / (2 * OE);   // downtown only, for finer texels
  c2.fillStyle = '#000'; c2.fillRect(0, 0, N2, N2);
  c2.lineJoin = 'round'; c2.globalCompositeOperation = 'lighter';
  for (const b of city.blds) {
    c2.beginPath(); b.poly.forEach((p, i) => (i ? c2.lineTo((p[0] + OE) * s2, (p[1] + OE) * s2) : c2.moveTo((p[0] + OE) * s2, (p[1] + OE) * s2))); c2.closePath();
    c2.strokeStyle = 'rgb(40,0,0)';
    for (const k of [3.6, 2.8, 2.1, 1.5, 1.0, 0.6]) { c2.lineWidth = k * 2 * s2; c2.stroke(); }
    c2.fillStyle = '#f00'; c2.fill();
  }
  // the same texture carries the parks: green = lawn, blue = brick walks and plaza
  for (const P of city.parks) {
    const X2 = (v) => (v + OE) * s2;
    c2.save();
    c2.beginPath(); P.pts.forEach((p, i) => (i ? c2.lineTo(X2(p[0]), X2(p[1])) : c2.moveTo(X2(p[0]), X2(p[1])))); c2.closePath();
    c2.fillStyle = 'rgb(0,255,0)'; c2.fill();
    c2.clip();
    c2.strokeStyle = c2.fillStyle = 'rgb(0,0,255)'; c2.lineCap = 'butt';
    for (const q of P.paths) { c2.lineWidth = q.w * s2; c2.beginPath(); c2.moveTo(X2(q.pts[0][0]), X2(q.pts[0][1])); c2.lineTo(X2(q.pts[1][0]), X2(q.pts[1][1])); c2.stroke(); }
    c2.beginPath(); c2.arc(X2(P.plaza.x), X2(P.plaza.z), P.plaza.r * s2, 0, Math.PI * 2); c2.fill();
    c2.restore();
  }
  const occ = new THREE.CanvasTexture(cv2);
  occ.flipY = false; occ.colorSpace = THREE.NoColorSpace; occ.minFilter = THREE.LinearMipmapLinearFilter; occ.magFilter = THREE.LinearFilter; occ.generateMipmaps = true;
  const mesh = new THREE.Mesh(geo, makeGroundMaterial(tex, MAP_EXT, occ, OE));
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;   // after buildings and props: most of the ground is hidden behind them
  scene.add(mesh);
  const GS = 100, GT = 15;
  // The ground is a grid of 100 m slabs rather than one 9 km box: collision tests lose precision against a shape that
  // large, enough for the walking code to see a wall where there is none and stop the player dead.
  for (let ix = -GT; ix <= GT; ix++) for (let iz = -GT; iz <= GT; iz++) {
    const col = G.world.createCollider(G.RAPIER.ColliderDesc.cuboid(GS / 2, 10, GS / 2).setTranslation(ix * GS, -10, iz * GS).setCollisionGroups(GRP_WORLD).setFriction(0.9));
    G.collMap.set(col.handle, CODE_GROUND);
  }
}

// ---------------------------------------------------------------------------------------------------
// rails: steel rails, wooden ties (ballast is painted into the ground mask)
// ---------------------------------------------------------------------------------------------------
function buildRails(scene) {
  let pos = [], colr = [], idx = [];
  const railBuf = [pos, colr, idx], deckBuf = [[], [], []];
  const steelTop = lin(0.78, 0.76, 0.74), rust = lin(0.33, 0.20, 0.14);
  const ties = [];
  const pushQuad = (a, b, c2, d, col) => {
    const n = pos.length / 3;
    pos.push(...a, ...b, ...c2, ...d);
    for (let i = 0; i < 4; i++) colr.push(...col);
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  // Grade crossing: where a street (and its sidewalks) crosses the track, an asphalt hump ramps up to rail height
  // and timber planks fill the space between and beside the rails, which stay just proud of the deck.
  const DR = rng(4242);
  const deck = (ax, az, ex, ez, nx, nz, t0, t1) => {
    [pos, colr, idx] = deckBuf;
    const p = (t, o, y) => [ax + ex * t + nx * o, y, az + ez * t + nz * o];
    const H = 0.277, asph = lin(0.37, 0.37, 0.375), edge = lin(0.21, 0.20, 0.19);   // the ramps match the street's asphalt
    pushQuad(p(t0, -3.1, 0.01), p(t0, -1.3, H), p(t1, -1.3, H), p(t1, -3.1, 0.01), asph);
    pushQuad(p(t0, 1.3, H), p(t0, 3.1, 0.01), p(t1, 3.1, 0.01), p(t1, 1.3, H), asph);
    for (let k = 0; k < 10; k++) {
      const o0 = -1.3 + k * 0.26, o1 = o0 + 0.245, j = 0.8 + DR() * 0.4;
      pushQuad(p(t0, o0, H), p(t0, o1, H), p(t1, o1, H), p(t1, o0, H), lin(0.37 * j, 0.29 * j, 0.22 * j));
    }
    pushQuad(p(t0, -1.3, H - 0.012), p(t0, 1.3, H - 0.012), p(t1, 1.3, H - 0.012), p(t1, -1.3, H - 0.012), edge);   // dark gaps between the planks
    for (const t of [t0, t1]) pushQuad(p(t, -3.1, 0.0), p(t, -1.3, H), p(t, 1.3, H), p(t, 3.1, 0.0), edge);
    [pos, colr, idx] = railBuf;
  };
  for (const r of city.rails) {
    let acc = 0;
    for (let i = 0; i < r.length - 1; i++) {
      const ax = r[i][0], az = r[i][1], bx = r[i + 1][0], bz = r[i + 1][1];
      const L = Math.hypot(bx - ax, bz - az);
      if (L < 0.01) continue;
      const ex = (bx - ax) / L, ez = (bz - az) / L, nx = -ez, nz = ex;
      for (const side of [-0.7175, 0.7175]) {
        const y0 = 0.14, y1 = 0.30, hw = 0.036;
        const p = (t, o, y) => [ax + ex * t + nx * (side + o), y, az + ez * t + nz * (side + o)];
        pushQuad(p(0, -hw, y1), p(0, hw, y1), p(L, hw, y1), p(L, -hw, y1), steelTop);
        pushQuad(p(0, hw, y0), p(L, hw, y0), p(L, hw, y1), p(0, hw, y1), rust);
        pushQuad(p(L, -hw, y0), p(0, -hw, y0), p(0, -hw, y1), p(L, -hw, y1), rust);
      }
      // crossings
      let c0 = -1;
      for (let t = 0; t <= L + 0.25; t += 0.25) {
        const on = t <= L && Math.hypot(ax + ex * t, az + ez * t) < 560 && onRoad(ax + ex * t, az + ez * t, 3.2);
        if (on && c0 < 0) c0 = t;
        else if (!on && c0 >= 0) { if (t - c0 > 2) deck(ax, az, ex, ez, nx, nz, c0, t - 0.25); c0 = -1; }
      }
      // ties
      const step = 0.62;
      let t = step - (acc % step);
      for (; t < L; t += step) {
        const x = ax + ex * t, z = az + ez * t;
        if (Math.abs(x) > 560 || Math.abs(z) > 560) continue;
        if (onRoad(x, z, 3.2)) continue;   // grade crossings: no ties across the roadway or its sidewalks
        ties.push(x, z, Math.atan2(ex, ez));
      }
      acc += L;
    }
  }
  if (pos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colr, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.75, side: THREE.DoubleSide }));
    m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m);
  }
  if (deckBuf[0].length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(deckBuf[0], 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(deckBuf[1], 3));
    g.setIndex(deckBuf[2]);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide }));
    m.receiveShadow = true; m.frustumCulled = false;
    scene.add(m);
  }
  const n = ties.length / 3;
  if (n) {
    const g = new THREE.BoxGeometry(0.23, 0.17, 2.6);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color();
    const R = rng(77);
    // ties come in track order, so runs of them are compact: one culled mesh per run
    const RUN = 240;
    for (let a = 0; a < n; a += RUN) {
      const cnt = Math.min(RUN, n - a);
      const im = new THREE.InstancedMesh(g, mat, cnt);
      for (let k = 0; k < cnt; k++) {
        const i = a + k;
        q.setFromAxisAngle(up, ties[i * 3 + 2] + Math.PI / 2 + (R() - 0.5) * 0.04);   // box is long in Z: turn it square to the rails
        m4.compose(new THREE.Vector3(ties[i * 3], 0.06, ties[i * 3 + 1]), q, new THREE.Vector3(1, 1, 1 + (R() - 0.5) * 0.06));
        im.setMatrixAt(k, m4);
        const j = 0.75 + R() * 0.5;
        c3.setRGB(0.30 * j, 0.21 * j, 0.15 * j, THREE.SRGBColorSpace);
        im.setColorAt(k, c3);
      }
      im.receiveShadow = true;   // 17 cm tall: their own shadows are not worth a second pass
      im.computeBoundingSphere();
      im.matrixAutoUpdate = false;
      scene.add(im);
    }
  }
  city.tieCount = n;
}

// ---------------------------------------------------------------------------------------------------
// painted road markings (instanced decal quads with polygon offset: no z-fighting)
// ---------------------------------------------------------------------------------------------------
function buildMarkings(scene) {
  const items = []; // x,z,yaw,len,wid,colorIdx
  const R = rng(5);
  for (const r of city.streets) {
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 6) continue;
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L, yaw = Math.atan2(ex, ez);
      for (let t = 3; t < L - 3; t += 9) {
        const x = a[0] + ex * (t + 1.5), z = a[1] + ez * (t + 1.5);
        if (Math.abs(x) > 520 || Math.abs(z) > 520) continue;
        if (nearIntersection(x, z, 13)) continue;
        if (onRail(x, z, 2)) continue;
        items.push(x, z, yaw, 3.2, 0.14, 1);
      }
      // kerb-side parking bay ticks
      if (r.w >= 12) for (let t = 4; t < L - 4; t += 6.4) for (const side of [-1, 1]) {
        const x = a[0] + ex * t - ez * side * (r.w / 2 - 1.25), z = a[1] + ez * t + ex * side * (r.w / 2 - 1.25);
        if (Math.abs(x) > 420 || Math.abs(z) > 420) continue;
        if (nearIntersection(x, z, 16) || onRail(x, z, 4)) continue;
        items.push(x, z, yaw + Math.PI / 2, 2.4, 0.1, 0);
      }
    }
  }
  for (const it of city.intersections) {
    if (Math.hypot(it.x, it.z) > 470) continue;
    for (const [d, w, wo] of [[it.d1, it.w1, it.w2], [it.d2, it.w2, it.w1]]) {
      for (const sgn of [-1, 1]) {
        const off = wo / 2 + 2.4;
        const cx = it.x + d[0] * off * sgn, cz = it.z + d[1] * off * sgn;
        if (!onRoad(cx, cz, 0)) continue;
        const yaw = Math.atan2(d[0], d[1]);
        const nS = Math.floor((w - 1.5) / 1.1);
        for (let k = 0; k < nS; k++) {
          const o = (k - (nS - 1) / 2) * 1.1;
          items.push(cx - d[1] * o, cz + d[0] * o, yaw, 2.6, 0.5, 0);
        }
        items.push(cx + d[0] * 2.3 * sgn, cz + d[1] * 2.3 * sgn, yaw + Math.PI / 2, w * 0.46, 0.35, 0);
      }
    }
  }
  const n = items.length / 6;
  if (!n) return;
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6, transparent: true, opacity: 0.82, depthWrite: false });
  const im = new THREE.InstancedMesh(g, mat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const o = i * 6;
    q.setFromAxisAngle(up, items[o + 2]);
    m4.compose(new THREE.Vector3(items[o], 0.012, items[o + 1]), q, new THREE.Vector3(items[o + 4], 1, items[o + 3]));
    im.setMatrixAt(i, m4);
    const k = 0.7 + R() * 0.3;
    if (items[o + 5]) c3.setRGB(0.92 * k, 0.72 * k, 0.16 * k, THREE.SRGBColorSpace);
    else c3.setRGB(0.88 * k, 0.87 * k, 0.82 * k, THREE.SRGBColorSpace);
    im.setColorAt(i, c3);
  }
  im.receiveShadow = true; im.frustumCulled = false; im.renderOrder = 1;
  scene.add(im);
}

// ---------------------------------------------------------------------------------------------------
// street iron and wear: manhole lids, kerb inlets and the darker strip traffic leaves down each lane. One instanced
// decal mesh reading three tiles of a drawn atlas.
// ---------------------------------------------------------------------------------------------------
function buildStreetIron(scene) {
  const R = rng(91), items = [];   // x, z, yaw, width, length, tile, shade
  for (const r of city.streets) {
    const lane = r.w >= 12 ? 1.75 : r.w / 4;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i], b = r.pts[i + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 6) continue;
      const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L, yaw = Math.atan2(ex, ez);
      const ok = (x, z) => Math.abs(x) < 430 && Math.abs(z) < 430 && !onRail(x, z, 4.5);
      // lane wear, in 8 m lengths that stop short of the junctions
      const nW = Math.floor(L / 8), lw = L / Math.max(nW, 1);
      for (let k = 0; k < nW; k++) for (const side of [-1, 1]) {
        const t = (k + 0.5) * lw, x = a[0] + ex * t - ez * side * lane, z = a[1] + ez * t + ex * side * lane;
        if (!ok(x, z) || nearIntersection(x, z, 10)) continue;
        items.push(x, z, yaw, 1.7, lw, 2, 0.55 + R() * 0.45);
      }
      for (let t = 6 + R() * 24; t < L - 5; t += 32 + R() * 34) {
        const off = (R() < 0.5 ? -1 : 1) * (0.5 + R() * Math.max(Math.min(r.w / 2 - 2.2, 2.4), 0.2));
        const x = a[0] + ex * t - ez * off, z = a[1] + ez * t + ex * off;
        if (ok(x, z)) items.push(x, z, R() * 6.283, 0.92, 0.92, 0, 0.8 + R() * 0.3);
      }
      for (const side of [-1, 1]) for (let t = 9 + R() * 16; t < L - 8; t += 44 + R() * 22) {
        const off = side * (r.w / 2 - 0.62);
        const x = a[0] + ex * t - ez * off, z = a[1] + ez * t + ex * off;
        if (ok(x, z) && !nearIntersection(x, z, 10)) items.push(x, z, yaw + (side > 0 ? Math.PI : 0), 0.62, 1.05, 1, 0.8 + R() * 0.3);
      }
    }
  }
  const n = items.length / 7;
  if (!n) return;
  const T = 256, cv = document.createElement('canvas'); cv.width = T * 3; cv.height = T;
  const c = cv.getContext('2d');
  // manhole lid: a tar collar, the cast frame, then a lid with a raised stud pattern and two pick holes
  c.save(); c.translate(T / 2, T / 2);
  c.fillStyle = 'rgba(38,38,40,0.85)'; c.beginPath(); c.arc(0, 0, 118, 0, 6.3); c.fill();
  c.fillStyle = '#6f6a63'; c.beginPath(); c.arc(0, 0, 104, 0, 6.3); c.fill();
  c.fillStyle = '#1b1a19'; c.beginPath(); c.arc(0, 0, 92, 0, 6.3); c.fill();
  c.fillStyle = '#7d776f'; c.beginPath(); c.arc(0, 0, 88, 0, 6.3); c.fill();
  c.fillStyle = '#5b5650';
  for (let y = -80; y <= 80; y += 16) for (let x = -80; x <= 80; x += 16) if (Math.hypot(x, y) < 76 && Math.hypot(x, y) > 22) c.fillRect(x - 5, y - 5, 10, 10);
  c.strokeStyle = '#2c2a28'; c.lineWidth = 5; c.beginPath(); c.arc(0, 0, 20, 0, 6.3); c.stroke();
  c.fillStyle = '#0c0c0c'; c.fillRect(-64, -5, 14, 10); c.fillRect(50, -5, 14, 10);
  c.restore();
  // kerb inlet: a cast frame with slots across it, and a damp apron on the street side
  c.save(); c.translate(T + T / 2, T / 2);
  c.fillStyle = 'rgba(30,30,32,0.55)'; c.fillRect(-112, -116, 224, 232);
  c.fillStyle = '#716c65'; c.fillRect(-92, -108, 184, 216);
  c.fillStyle = '#080808'; for (let y = -94; y < 90; y += 27) c.fillRect(-76, y, 152, 15);
  c.fillStyle = '#716c65'; c.fillRect(-7, -108, 14, 216);
  c.restore();
  // lane wear: a soft dark band down the middle of the tile, mottled along its length (which repeats cleanly)
  const img = c.getImageData(T * 2, 0, T, T), d = img.data;
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const u = (x - T / 2) / (T / 2), g = Math.exp(-u * u * 4.5) * (1 - Math.pow(Math.abs(u), 6));
    const m = 0.72 + 0.28 * Math.sin((y / T) * 6.283 * 3 + Math.sin((y / T) * 6.283 * 2 + x * 0.05) * 1.4);
    const o = (y * T + x) * 4; d[o] = d[o + 1] = d[o + 2] = 14; d[o + 3] = Math.round(255 * 0.34 * g * m);
  }
  c.putImageData(img, T * 2, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  const tiles = new Float32Array(n);
  const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, transparent: true, depthWrite: false });
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTile;').replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv=vec2((aTile+uv.x)/3.,uv.y);');
  };
  const im = new THREE.InstancedMesh(g, mat, n);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const o = i * 7;
    q.setFromAxisAngle(up, items[o + 2]);
    m4.compose(new THREE.Vector3(items[o], 0.008, items[o + 1]), q, new THREE.Vector3(items[o + 3], 1, items[o + 4]));
    im.setMatrixAt(i, m4);
    tiles[i] = items[o + 5];
    c3.setScalar(items[o + 6]); im.setColorAt(i, c3);
  }
  g.setAttribute('aTile', new THREE.InstancedBufferAttribute(tiles, 1));
  im.receiveShadow = true; im.frustumCulled = false; im.renderOrder = 0.5;
  scene.add(im);
}

// ---------------------------------------------------------------------------------------------------
// building styling
// ---------------------------------------------------------------------------------------------------
const RED = [[0.52, 0.21, 0.15], [0.45, 0.17, 0.12], [0.58, 0.26, 0.18], [0.41, 0.19, 0.14], [0.49, 0.25, 0.18], [0.37, 0.22, 0.16]];
const BUFF = [[0.72, 0.58, 0.40], [0.76, 0.65, 0.48], [0.66, 0.50, 0.34]];
const PAINT = [[0.84, 0.79, 0.66], [0.78, 0.76, 0.70], [0.70, 0.64, 0.52], [0.62, 0.66, 0.64], [0.80, 0.70, 0.55]];

function inferLevels(B, R) {
  const t = B.tags, name = (t.name || '').toLowerCase();
  if (B.place && B.place.levels) return B.place.levels;
  let lv = parseFloat(t['building:levels']);
  if (lv > 0) return clamp(Math.round(lv), 1, 22);
  const h = parseFloat(t.height);
  if (h > 2) return clamp(Math.round(h / 3.8), 1, 22);
  if (/wooten/.test(name)) return 16;
  if (/enterprise|first financial|tower/.test(name)) return 14;
  if (/windsor/.test(name)) return 10;
  if (/paramount/.test(name)) return 3;
  if (/grace/.test(name)) return 4;
  if (/depot|station/.test(name) || t.building === 'train_station') return 1;
  if (/courthouse|city hall/.test(name)) return 5;
  if (/^(house|residential|garage|garages|shed|roof|carport|hut|detached|kiosk)$/.test(t.building || '')) return 1;
  if (/^(warehouse|industrial|retail|supermarket)$/.test(t.building || '')) return 1 + (R() < 0.3 ? 1 : 0);
  const a = B.area;
  if (a < 90) return 1;
  if (a > 2800) return 1 + Math.floor(R() * 2.4);
  // mid-century high-rises punctuate the historic 2-4 storey fabric
  const tallBias = /hotel|bank|building|plaza|center|centre|office/.test(name) ? 0.3 : 0.07;
  if (a > 330 && a < 2600 && R() < tallBias) return 8 + Math.floor(R() * 9);
  const r = R();
  return r < 0.10 ? 1 : r < 0.48 ? 2 : r < 0.83 ? 3 : 4;
}

function pickStyle(B, F, R) {
  const t = B.tags, name = (t.name || '').toLowerCase();
  const pick = (a) => lin(...a[Math.floor(R() * a.length)]);
  if (B.isDepot) return { type: 3, tint: lin(0.55, 0.22, 0.15), arch: 2, groundH: 5.4, floorH: 4.0, parapet: 0, cornice: false, storefront: false, awning: false, belt: false, ps: 0.78, panelW: 3.7, tile: true };
  if (B.isTheater) return { type: 4, tint: lin(0.74, 0.60, 0.42), arch: 2, groundH: 4.8, floorH: 4.2, parapet: 1.0, cornice: true, storefront: true, awning: false, belt: true, ps: 0.8, panelW: 3.4 };
  const pl = B.place;
  if (pl && pl.look === 'tower') return { type: 1, tint: lin(...pl.tint), arch: 0, groundH: 5.0, floorH: 3.6, parapet: 1.2, cornice: false, storefront: true, awning: false, belt: false, ps: 0.95, panelW: 3.4 };
  if (pl && pl.look === 'plain') return { type: 2, tint: lin(...pl.tint), arch: 0, groundH: 4.2, floorH: 3.6, parapet: 0.55, cornice: false, storefront: false, awning: false, belt: false, ps: 0.55, panelW: 4.2 };
  if (pl && pl.look === 'brick') {
    const tint = pl.tint ? lin(...pl.tint) : pick(RED), ar = R();
    return { type: 0, tint, arch: pl.stone ? 0 : ar < 0.4 ? 0 : ar < 0.75 ? 1 : 2, groundH: 4.4, floorH: 3.8, parapet: 1.0, cornice: true, storefront: !pl.stone && pl.id !== 'nccil' && pl.id !== 'elks', awning: true, belt: true, ps: 0.72, panelW: 3.5 };
  }
  if (F >= 7) return { type: 1, tint: pick([...BUFF, RED[3], RED[5], [0.60, 0.42, 0.30]]), arch: 0, groundH: 5.0, floorH: 3.6, parapet: 1.2, cornice: false, storefront: true, awning: false, belt: false, ps: 0.95, panelW: 3.4 };
  const util = /^(warehouse|industrial|garage|garages|shed|roof|retail|supermarket|carport|service)$/.test(t.building || '') || B.area < 70 || B.area > 3200;
  if (util || R() < 0.13) return { type: 2, tint: pick(PAINT), arch: 0, groundH: F === 1 ? 5.0 : 4.2, floorH: 3.6, parapet: 0.55, cornice: false, storefront: R() < 0.35, awning: false, belt: false, ps: 0.55, panelW: 4.2 };
  const r = R();
  const tint = r < 0.72 ? pick(RED) : r < 0.9 ? pick(BUFF) : pick(PAINT);
  const ar = R();
  return { type: 0, tint, arch: ar < 0.38 ? 0 : ar < 0.74 ? 1 : 2, groundH: 4.4, floorH: 3.8, parapet: 1.0, cornice: true, storefront: true, awning: R() < 0.55, belt: R() < 0.6, ps: 0.72, panelW: 3.5 };
}

// classify each footprint edge: 0 = faces a street, 1 = open side / alley, 2 = party wall
function classifyEdges(B) {
  const p = B.poly, n = p.length, cls = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const ex = (b[0] - a[0]) / L, ez = (b[1] - a[1]) / L, nx = ez, nz = -ex;
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (insideBuilding(mx + nx * 0.9, mz + nz * 0.9, 0, B)) { cls[i] = 2; continue; }
    cls[i] = 1;
    for (let k = 3; k <= 27; k += 3) {
      const qx = mx + nx * k, qz = mz + nz * k;
      if (insideBuilding(qx, qz, 0, B)) break;
      const r = nearestRoad(qx, qz, true);
      if (r && r.d < r.s.w / 2 + 1.5) { cls[i] = 0; break; }
    }
  }
  // a building known for the sign painted on its side wall keeps that wall blind: its longest open side that is
  // not the street front
  if (B.place && GHOST_OWN[B.place.id]) {
    const len = (i) => Math.hypot(p[(i + 1) % n][0] - p[i][0], p[(i + 1) % n][1] - p[i][1]);
    let front = -1, best = -1, bv = 0;
    for (let i = 0; i < n; i++) if (cls[i] === 0 && (front < 0 || len(i) > len(front))) front = i;
    for (let i = 0; i < n; i++) {
      if (cls[i] === 2 || i === front) continue;
      const a = p[i], b = p[(i + 1) % n], L = len(i);
      const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, nx = (b[1] - a[1]) / L, nz = -(b[0] - a[0]) / L;
      const v = L + ((i + 1) % n === front || (front + 1) % n === i ? 100 : 0);   // a side wall, seen from the street, before the back
      if (L > 8 && v > bv && !insideBuilding(mx + nx * 4, mz + nz * 4, 0, B)) { bv = v; best = i; }
    }
    if (best >= 0) { cls[best] = 2; B.ghostEdge = best; }
  }
  return cls;
}

// ---------------------------------------------------------------------------------------------------
// glass panes
// ---------------------------------------------------------------------------------------------------
const glassM = [], glassA = [];
// Shop names and the kind of interior each gets behind its window (see abilene.js): 0 shelves of goods, 1 clothing,
// 2 food counter, 3 plain office or parlour.
const SHOP_TRADE = SIGN_ROWS.map((r) => r[1]);
// A lot nobody has named takes the invented name whose nearest other use is furthest away, so the same shop does not
// turn up twice in one view of a street.
const shopSigns = [];
function pickShop(x, z, salt) {
  let best = ROW.GENERIC0, bv = -1;
  for (let r = ROW.GENERIC0; r < ROW.GENERIC1; r++) {
    let d = 1e6;
    for (let i = 0; i < shopSigns.length; i += 3) if (shopSigns[i + 2] === r) { const e = Math.hypot(shopSigns[i] - x, shopSigns[i + 1] - z); if (e < d) d = e; }
    const v = Math.min(d, 400) + (hashInt(salt * 31 + r * 17) % 100) * 0.3;
    if (v > bv) { bv = v; best = r; }
  }
  shopSigns.push(x, z, best);
  return best;
}
// The sign sheet: every row is 768 x 64 px. Lettering is measured once so a sign can be cut to the width of its
// own words (rowSpan gives the part of the row a name occupies, as fractions of the row).
const SIGN_FONTS = ['900 50px "Arial Black", "Helvetica Neue", Arial, sans-serif', '700 50px Georgia, "Times New Roman", serif', 'italic 700 50px Georgia, "Times New Roman", serif',
  '700 50px "Courier New", Courier, monospace', '800 50px "Trebuchet MS", "Helvetica Neue", Arial, sans-serif', '900 50px Impact, "Arial Narrow", "Arial Black", sans-serif'];
const SERIF_ROWS = new Set([ROW.POST, ROW.GRACE_MUSEUM, ROW.ELKS, ROW.CYPRESS_BLDG, ROW.MIMS, ROW.ALEXANDER, ROW.GRANT]);
const signFont = (r) => (r < 15 || (r >= 27 && r < 32) ? SIGN_FONTS[SERIF_ROWS.has(r) ? 1 : 0] : r >= 64 ? SIGN_FONTS[[0, 4, 5][r % 3]] : SIGN_FONTS[(r * 7 + 3) % SIGN_FONTS.length]);   // the later rows keep to the heavy faces, which stay whole at a distance
let signW = null;
function rowSpan(r) {
  if (!signW) {
    const c = document.createElement('canvas').getContext('2d');
    signW = SIGN_ROWS.map((row, i) => { c.font = signFont(i); return Math.min(700, c.measureText(row[0]).width) / 768; });
  }
  const w = signW[r] / 2 + 0.012;
  return [0.5 - w, 0.5 + w];
}
// how long a sign has to be for lettering `h` metres tall
const signLen = (r, h) => { const sp = rowSpan(r); return (sp[1] - sp[0]) * 768 / 64 * h * 1.04; };
// board and awning colours a tenant picks from
const AWN = [[0.16, 0.30, 0.20], [0.45, 0.10, 0.10], [0.10, 0.16, 0.30], [0.10, 0.10, 0.11], [0.62, 0.42, 0.14], [0.26, 0.36, 0.40], [0.50, 0.24, 0.12]].map((c) => lin(c[0], c[1], c[2]));
function addGlass(host, x, y, z, yaw, w, h, type, seed) {
  const gi = glassA.length / 4;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  glassM.push(c * w, 0, -s * w, 0, 0, h, 0, 0, s, 0, c, 0, x, y, z, 1);
  glassA.push(w, h, type, seed);
  setGlass(host, gi);
  return gi;
}
function finishGlass(scene) {
  const n = glassA.length / 4;
  // Which panes get direct sun: walk from each pane towards the sun over the building footprints. A lit pane gets
  // +1 on its seed; the shader then lets the sun into the room and onto the sash, and draws the glint.
  for (let gi = 0; gi < n; gi++) {
    const o = gi * 16, nx = glassM[o + 8], nz = glassM[o + 10];
    if (nx * SUN_DIR.x + nz * SUN_DIR.z < 0.05) continue;
    const x = glassM[o + 12] + nx * 0.7, y = glassM[o + 13], z = glassM[o + 14] + nz * 0.7;
    let lit = 1;
    for (let t = 2; t < 170; t += 2.5) {
      const b = insideBuilding(x + SUN_DIR.x * t, z + SUN_DIR.z * t);
      if (b && (b.topY || 0) > y + SUN_DIR.y * t) { lit = 0; break; }
    }
    glassA[gi * 4 + 3] += lit;
  }
  const g = new THREE.PlaneGeometry(1, 1);
  g.setAttribute('aG', new THREE.InstancedBufferAttribute(new Float32Array(glassA), 4));
  const im = new THREE.InstancedMesh(g, makeGlassMaterial(), Math.max(n, 1));
  im.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(glassM.length ? glassM : new Array(16).fill(0)), 16);
  im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  im.count = n;
  im.frustumCulled = false;
  scene.add(im);
  const arr = im.instanceMatrix.array, aG = g.attributes.aG;
  aG.setUsage(THREE.DynamicDrawUsage);
  const broken = new Uint8Array(Math.max(n, 1));
  let dmin = 1e9, dmax = -1, bmin = 1e9, bmax = -1;
  G.glass = {
    mesh: im,
    count: n,
    shatter(gi, bx, by, bz) {
      const o = gi * 16;
      const x = arr[o + 12], y = arr[o + 13], z = arr[o + 14];
      const w = glassA[gi * 4], h = glassA[gi * 4 + 1];
      const nx = arr[o + 8], nz = arr[o + 10];
      for (let i = 0; i < 12; i++) arr[o + i] = 0;
      arr[o + 13] = -1000;
      if (gi < dmin) dmin = gi; if (gi > dmax) dmax = gi;
      if (!broken[gi]) {
        if (G.fx) G.fx.glass(x, y, z, w, h, nx, nz, bx, by, bz);
        if (G.audio) G.audio.glass(x, y, z);
      }
    },
    // the glass goes but the wall stands: the pane stays as an open, jagged frame onto the room behind it
    crack(gi, bx, by, bz) {
      if (broken[gi]) return false;
      broken[gi] = 1;
      aG.array[gi * 4 + 2] += 8;
      if (gi < bmin) bmin = gi; if (gi > bmax) bmax = gi;
      const o = gi * 16;
      if (G.fx) G.fx.glass(arr[o + 12], arr[o + 13], arr[o + 14], glassA[gi * 4], glassA[gi * 4 + 1], arr[o + 8], arr[o + 10], bx, by, bz);
      if (G.audio) G.audio.glass(arr[o + 12], arr[o + 13], arr[o + 14]);
      return true;
    },
    flush() {
      if (bmax >= bmin) { aG.addUpdateRange(bmin * 4, (bmax - bmin + 1) * 4); aG.needsUpdate = true; bmin = 1e9; bmax = -1; }
      if (dmax >= dmin) { im.instanceMatrix.addUpdateRange(dmin * 16, (dmax - dmin + 1) * 16); im.instanceMatrix.needsUpdate = true; dmin = 1e9; dmax = -1; }
    },
  };
}

// ---------------------------------------------------------------------------------------------------
// building generator
// ---------------------------------------------------------------------------------------------------
const TH = 0.38, PROT = 0.14;
const ROOM_PAINT = [[0.80, 0.76, 0.66], [0.70, 0.76, 0.68], [0.72, 0.75, 0.80], [0.82, 0.74, 0.62], [0.78, 0.78, 0.74]].map((c) => lin(c[0], c[1], c[2]));
const ROOM_WOOD = [[0.36, 0.23, 0.13], [0.50, 0.34, 0.19], [0.25, 0.17, 0.11], [0.42, 0.44, 0.45], [0.30, 0.36, 0.33], [0.55, 0.50, 0.42]].map((c) => lin(c[0], c[1], c[2]));

function genBuilding(src, poly, baseY, F, st, cls, parent, R) {
  const n = poly.length;
  const B = {
    idx: buildings.length, name: src.tags.name || '', src, poly, cx: 0, cz: 0, baseY, F, parent, children: [],
    ring: [], ringW: null, ringX: null, ringZ: null, icol: [], slab: [], cellNbr: new Int32Array(0), cellAnch: [], cellAnchC: [],
    origCap: new Float32Array(F), collapsing: false, roofOK: true, lost: 0, leanX: 0, leanZ: 0, failFloor: 0, dynBudget: 0, dustUntil: 0, segs: null, style: st,
  };
  buildings.push(B);
  if (parent) parent.children.push(B);
  const [cx, cz] = polyCentroid(poly);
  B.cx = cx; B.cz = cz;
  let rad = 0;
  for (const p of poly) rad = Math.max(rad, Math.hypot(p[0] - cx, p[1] - cz));
  B.rad = rad;
  const segIds = [];
  const add = (o) => { o.bld = B.idx; const id = addSeg(o); if (id >= 0) segIds.push(id); return id; };
  const seed = R();
  const floorH = [], floorY = [];
  let yy = 0;
  for (let f = 0; f < F; f++) { floorY.push(yy); const h = f === 0 && !parent ? st.groundH : st.floorH; floorH.push(h); yy += h; }
  const roofY = baseY + yy;
  B.height = yy + st.parapet; B.topY = roofY + st.parapet;
  src.topY = Math.max(src.topY || 0, B.topY);   // for sun tests against the footprint
  const ps = st.ps;

  // ---- perimeter slots (corner pillars, bay pillars, wall panels) ----
  const E = [];
  for (let i = 0; i < n; i++) {
    const a = poly[i], b = poly[(i + 1) % n];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    E.push({ a, b, L, ex: (b[0] - a[0]) / L, ez: (b[1] - a[1]) / L, nx: (b[1] - a[1]) / L, nz: -(b[0] - a[0]) / L });
  }
  const slots = [];
  // how far piers stand proud of a face: nothing on party walls (they would poke into the neighbour and fight its
  // faces for the same pixels), and a touch different per building so abutting fronts are never coplanar
  const protB = PROT + ((B.idx * 0.6180339) % 1 - 0.5) * 0.03;
  const prot = (i) => (cls[i] === 2 ? -0.02 : protB);
  let perim = 0;
  for (let i = 0; i < n; i++) {
    const e = E[i], ep = E[(i + n - 1) % n];
    const dot = ep.nx * e.nx + ep.nz * e.nz;
    // the pier stands proud of each street face by that face's projection, and stays inside a party wall
    const pa = ps / 2 - prot((i + n - 1) % n), pb = ps / 2 - prot(i), det = 1 - dot * dot;
    let ka, kb;
    if (det > 0.25) { ka = (pa - pb * dot) / det; kb = (pb - pa * dot) / det; }
    else ka = kb = Math.max(pa, pb) / Math.max(1 + dot, 0.35);
    slots.push({ P: 1, corner: 1, x: e.a[0] - ep.nx * ka - e.nx * kb, z: e.a[1] - ep.nz * ka - e.nz * kb, yaw: Math.atan2(e.nx, e.nz), w: ps, nx: e.nx, nz: e.nz, cls: Math.min(cls[i], cls[(i + n - 1) % n]), s: perim, edge: i });
    const s0 = ps - prot((i + n - 1) % n) - 0.02;
    const usable = e.L - s0 - (ps - prot((i + 1) % n) - 0.02);
    if (usable >= 0.7) {
      const nb = usable > 13 ? Math.max(1, Math.round(usable / 10.5)) : 1;
      const bay = (usable - (nb - 1) * ps) / nb;
      for (let kb = 0; kb < nb; kb++) {
        const start = s0 + kb * (bay + ps);
        const np = Math.max(1, Math.round(bay / st.panelW));
        const pw = bay / np;
        for (let p = 0; p < np; p++) {
          const sc = start + (p + 0.5) * pw;
          slots.push({ P: 0, x: e.a[0] + e.ex * sc - e.nx * TH / 2, z: e.a[1] + e.ez * sc - e.nz * TH / 2, yaw: Math.atan2(e.nx, e.nz), w: pw, nx: e.nx, nz: e.nz, cls: cls[i], s: perim + sc, edge: i, k: slots.length, first: p === 0, last: p === np - 1 });
        }
        if (kb < nb - 1) {
          const sc = start + bay + ps / 2;
          slots.push({ P: 1, corner: 0, x: e.a[0] + e.ex * sc - e.nx * (ps / 2 - prot(i)), z: e.a[1] + e.ez * sc - e.nz * (ps / 2 - prot(i)), yaw: Math.atan2(e.nx, e.nz), w: ps, nx: e.nx, nz: e.nz, cls: cls[i], s: perim + sc, edge: i });
        }
      }
    }
    perim += e.L;
  }
  const nS = slots.length;
  B.ringW = new Float32Array(nS); B.ringX = new Float32Array(nS); B.ringZ = new Float32Array(nS);
  slots.forEach((s, j) => { B.ringW[j] = s.P ? 5 : 1; B.ringX[j] = s.x; B.ringZ[j] = s.z; });
  const archBits = st.arch * 2;
  const isTall = st.type === 1;
  // Projecting trim: a real box standing proud of wall panel `host`, covering panel-local u0..u1 (metres along the
  // wall) and v0..v1 (above the panel's foot), `d` deep. It hangs on the panel and comes away with it.
  // fl: 1 dressed stone, 2 soldier-course joints, 4 concrete, 8 fluted
  const headStone = st.type !== 0 || (seed * 7.31) % 1 >= 0.42;
  const dark = [st.tint[0] * 0.6, st.tint[1] * 0.6, st.tint[2] * 0.6];
  const trim = (host, s, f, y0, u0, u1, v0, v1, d, fl, tint) => {
    if (u1 - u0 < 0.08 || v1 - v0 < 0.04) return;
    const uc = (u0 + u1) / 2 - s.w / 2, o = TH / 2 + d / 2 - 0.02;
    const id = addSeg({ type: T.TRIM, bld: B.idx, floor: f, x: s.x + s.nz * uc + s.nx * o, y: y0 + (v0 + v1) / 2, z: s.z - s.nx * uc + s.nz * o, q: qYaw(s.yaw), sx: u1 - u0, sy: v1 - v0, sz: d + 0.04, style: st.type, flags: fl, seed, u0: -s.s + uc, y0: y0 + v0, tint: tint || st.tint });
    addDep(host, id);
  };
  const addTrims = (host, s, f, y0, h, flags, win, top) => {
    const w = s.w, party = flags & 64, store = flags & 8;
    if (party) return;
    if (st.type === 1) {
      // tower: limestone piers between the window bays, a sill under each window
      const ph = top ? h - 1.5 : h;
      if (s.last) trim(host, s, f, y0, 0, 0.46, 0, ph, 0.16, 1 | 8);
      else trim(host, s, f, y0, -0.46, 0.46, 0, ph, 0.16, 1 | 8);
      if (s.first) trim(host, s, f, y0, w - 0.46, w, 0, ph, 0.16, 1 | 8);
      if (win && !store) trim(host, s, f, y0, 0.46, w - 0.46, win[1] - 0.07, win[1], 0.09, 1);
      return;
    }
    if (st.type === 2) {
      if (win && !store) {
        // painted surround standing proud of the stucco: sill, head and jambs
        const fc = [st.tint[0] * 0.66, st.tint[1] * 0.66, st.tint[2] * 0.66];
        const a = win[0] - win[2], b = win[0] + win[2], y1 = win[1] + win[3];
        trim(host, s, f, y0, a - 0.14, b + 0.14, win[1] - 0.10, win[1], 0.10, 0, fc);
        trim(host, s, f, y0, a - 0.10, b + 0.10, y1, y1 + 0.10, 0.06, 0, fc);
        trim(host, s, f, y0, a - 0.10, a, win[1], y1, 0.06, 0, fc);
        trim(host, s, f, y0, b, b + 0.10, win[1], y1, 0.06, 0, fc);
      }
      if (top) trim(host, s, f, y0, 0, w, h - 0.14, h, 0.07, 4);
      return;
    }
    if (flags & 32) trim(host, s, f, y0, 0, w, 0, 0.2, 0.07, 1);
    if (!win) return;
    const cx = win[0], yb = win[1], hw = win[2], wh = win[3], arch = (flags >> 1) & 3;
    if (store) { trim(host, s, f, y0, 0, w, yb + wh + 0.82, yb + wh + 0.93, 0.15, 1); return; }
    trim(host, s, f, y0, cx - hw - 0.14, cx + hw + 0.14, yb - 0.15, yb, 0.11, 1);
    if (arch === 0) trim(host, s, f, y0, cx - hw - 0.17, cx + hw + 0.17, yb + wh, yb + wh + 0.25, 0.07, headStone ? 1 : 2, headStone ? null : dark);
    else trim(host, s, f, y0, cx - 0.12, cx + 0.12, yb + wh - 0.05, yb + wh + 0.32, 0.11, 1);
  };
  // faded painted signs on blind brick walls: at most one per party wall, kept inside a single bay so no pier cuts
  // through the lettering, and above the ground floor where a lower neighbour leaves it in view
  const ghost = new Map();   // edge -> [left edge in wall coordinates, foot, width, height, sign number]
  const pid = src.place ? src.place.id : '';
  if ((st.type === 0 || st.type === 3) && F >= 2 && !parent) {
    for (let i = 0; i < n; i++) {
      if (cls[i] !== 2 || (GHOST_OWN[pid] ? src.ghostEdge !== undefined && src.ghostEdge !== i : hashInt(B.idx * 31 + i * 7) % 10 >= 7)) continue;
      let best = null, cur = null;
      for (const s of slots) {
        if (s.P || s.edge !== i) continue;
        if (s.first) cur = { a: s.s - s.w / 2, b: 0 };
        cur.b = s.s + s.w / 2;
        if (s.last && (!best || cur.b - cur.a > best.b - best.a)) best = cur;
      }
      const own = !!GHOST_OWN[pid];   // the sign a building is known for is painted however narrow the bay
      if (!best || best.b - best.a < (own ? 4.2 : 7.5)) continue;
      const lo = baseY + st.groundH + 0.35, hi = roofY - 0.45;
      const H = Math.min(hi - lo, (best.b - best.a - 0.9) / 2), W = Math.min(best.b - best.a - 0.9, H * 2.3);
      if (H < (own ? 1.5 : 2.4)) continue;
      ghost.set(i, [-((best.a + best.b) / 2 + W / 2), hi - H, W, H, GHOST_OWN[pid] || GHOST_ANY[hashInt(B.idx * 57 + i * 13) % GHOST_ANY.length]]);
      const e = E[i], sc = (best.a + best.b) / 2 - slots.find((s) => s.edge === i).s;
      (B.ghostAt = B.ghostAt || []).push({ x: e.a[0] + e.ex * sc, z: e.a[1] + e.ez * sc, nx: e.nx, nz: e.nz, y: hi - H / 2, w: W });
    }
  }
  // ---- who trades behind each storefront bay, and how they say so ----
  // A shop takes one to three bays. Its name goes over the middle one, in one of the ways a main street does it: a
  // painted signboard, letters fixed to the wall, or a board or blade hung out over the pavement; some add an awning.
  // A building that is one institution has its name on the building, not over each bay.
  const tenantOf = new Map(), tenants = [];
  if (!parent && st.storefront) {
    const pl = src.place, whole = !!pl && pl.tenant !== undefined;
    for (let i = 0; i < n; i++) {
      if (cls[i] !== 0) continue;
      const bays = [];
      slots.forEach((s, j) => { if (!s.P && s.edge === i && s.w >= 2.0) bays.push(j); });
      for (let k = 0; k < bays.length;) {
        const left = bays.length - k;
        let size = pl ? left : Math.min(left, 1 + (hashInt(B.idx * 77 + i * 13 + k * 5) % 3));
        if (left - size === 1) size++;
        const js = bays.slice(k, k + size); k += size;
        const mid = js[(js.length - 1) >> 1], sm = slots[mid], h = hashInt(B.idx * 131 + mid * 17 + 5);
        let row = ROW.HOTEL, sv = 3;
        if (!pl || whole) {
          row = whole ? pl.tenant : pickShop(sm.x, sm.z, src.order * 131 + mid);
          const m = h % 100, t = { js, mid, row, sv: 0, hang: 0, aw: null, neon: SHOP_TRADE[row] === 2 && (h >> 16) % 2 === 0, stripe: (h >> 20) % 3 === 0 };
          if (st.type === 1) t.sv = m < 60 ? 1 : 0;
          else if (whole && pl.blade !== undefined) { t.hang = 3; t.neon = true; }
          else if (m < 40) t.sv = 0;
          else if (m < 62) t.sv = 1;
          else { t.sv = m < 88 ? 2 : 0; t.hang = F >= 2 && (h >> 8) % 3 === 0 ? 2 : 1; if (F < 2 && t.sv === 0) t.hang = 0; }   // on one storey a hanging sign would hang in front of the board
          if (st.type === 0 && t.sv === 1) {
            // separate letters do not climb over a pier: a name too long for its bay goes on a board instead
            const a = slots[js[0]], b = slots[js[js.length - 1]], c = (a.s - a.w / 2 + b.s + b.w / 2) / 2;
            const Wt = Math.min(b.s + b.w / 2 - (a.s - a.w / 2) - 0.7, signLen(row, 0.58));
            for (let q = js[0] + 1; q < js[js.length - 1]; q++) if (slots[q].P && Math.abs(slots[q].s - c) < Wt / 2 + 0.3) { t.sv = 0; break; }
          }
          if (st.type === 0 && (h >> 12) % 100 < 42) t.aw = AWN[(h >> 4) % AWN.length];
          sv = t.sv; tenants.push(t);
        }
        for (const j of js) tenantOf.set(j, { row, sv: 3 });   // the frieze itself is bare: boards and letters are fixed over it
      }
    }
  }
  const topRing = [];
  const groundPanels = [];
  for (let f = 0; f < F; f++) {
    const ring = new Int32Array(nS);
    const top = f === F - 1, ground = f === 0 && !parent;
    const fh = floorH[f];
    const h = fh + (top ? st.parapet : 0);
    const y0 = baseY + floorY[f];
    for (let j = 0; j < nS; j++) {
      const s = slots[j];
      let flags = (top ? 16 : 0) | (ground ? 128 : 0);
      if (s.P) {
        if (ground && s.cls === 0 && st.storefront) flags |= 8;
        ring[j] = add({ type: T.PILLAR, floor: f, x: s.x, y: y0 + h / 2, z: s.z, q: qYaw(s.yaw), sx: ps, sy: h, sz: ps, style: st.type, flags, seed, u0: -s.s, y0, tint: st.tint });
      } else {
        let win = null, gtype = 0, srow = 0;
        // towers clear their neighbours after a few storeys, so blind party walls only run that high
        if (s.cls === 2 && !(isTall && f >= 3)) flags |= 64;
        else if (ground && s.cls === 0 && st.storefront && s.w >= 2.0) {
          const door = hashInt(src.order * 131 + j) % 9 === 0;
          const sill = door ? 0.1 : isTall ? 0.5 : 0.55;
          win = [s.w / 2, sill, s.w / 2 - (isTall ? 0.5 : 0.24), fh - sill - (isTall ? 1.0 : 1.05)];
          flags |= 1 | 8;
          // the room behind the glass is fitted out for the trade on the signboard
          const tn = tenantOf.get(j) || { row: ROW.HOTEL, sv: 3 };
          srow = tn.row + 128 * tn.sv;
          gtype = 1 + 16 * SHOP_TRADE[tn.row];
        } else if (s.w >= 1.9 && (!ground || s.cls === 0 || (j % 2 === 0 && st.type !== 2) || (st.type === 2 && j % 3 === 0)) && !(st.type === 2 && !ground && j % 2 === 1 && s.cls !== 0)) {
          if (isTall) { const sill = 1.0; win = [s.w / 2, sill, Math.min((s.w - 1.25) / 2, 1.35), fh - sill - 0.55]; gtype = 2; flags |= 1; }
          else if (st.type === 3) { win = [s.w / 2, 1.05, Math.min(0.8, (s.w - 1.2) / 2), Math.min(fh - 2.0, 3.0)]; flags |= 1 | archBits; }
          else if (st.type === 2) { win = [s.w / 2, 1.1, clamp((s.w - 1.6) / 2, 0.4, 1.0), Math.min(fh - 1.1 - 0.9, 1.5)]; flags |= 1; gtype = 2; }
          else { const hw = clamp((s.w - 1.5) / 2, 0.42, s.w > 4.3 ? 0.95 : 0.74); win = [s.w / 2, 0.95, hw, Math.min(fh - 0.95 - 0.8, 2.25)]; flags |= 1 | archBits; }
        }
        if (st.belt && f >= 1) flags |= 32;
        const gs = (flags & 64) ? ghost.get(s.edge) : null;   // a blind wall has no window, so its window slot carries the sign's rectangle
        const id = add({ type: T.WALL, floor: f, x: s.x, y: y0 + h / 2, z: s.z, q: qYaw(s.yaw), sx: s.w, sy: h, sz: TH, style: st.type, flags, seed, u0: -s.s, y0, w0: gs ? gs[4] : srow, win: win || gs, tint: st.tint });
        ring[j] = id;
        if (id >= 0) addTrims(id, s, f, y0, h, flags, win, top);
        if (win && id >= 0) {
          const off = TH / 2 - 0.2;
          addGlass(id, s.x + s.nx * off, y0 + win[1] + win[3] / 2, s.z + s.nz * off, s.yaw, win[2] * 2, win[3], gtype, R());
          if (ground && (flags & 8)) groundPanels.push({ id, s, win, j });
        }
      }
      if (top) topRing.push(ring[j]);
    }
    B.ring.push(ring);
  }
  // ---- cornice on the parapet ----
  if (st.cornice) {
    const cj = ((B.idx * 0.7548777) % 1 - 0.5) * 0.05;   // per building, so neighbouring cornices never share a plane
    const cy = B.topY - 0.5 + cj;
    const ct = [st.tint[0] * 0.5 + 0.3, st.tint[1] * 0.5 + 0.28, st.tint[2] * 0.5 + 0.22];
    for (let j = 0; j < nS; j++) {
      const s = slots[j], host = B.ring[F - 1][j];
      let id;
      if (s.P && s.corner) id = add({ type: T.CORNICE, floor: F - 1, x: s.x, y: cy, z: s.z, q: qYaw(s.yaw), sx: ps + 0.74 + cj, sy: 0.46, sz: ps + 0.74 + cj, seed, u0: -s.s, tint: ct });
      else {
        const o = (s.P ? ps / 2 - prot(s.edge) : TH / 2) + 0.21 + cj * 0.5;
        id = add({ type: T.CORNICE, floor: F - 1, x: s.x + s.nx * o, y: cy, z: s.z + s.nz * o, q: qYaw(s.yaw), sx: s.w, sy: 0.42, sz: 0.42, seed, u0: -s.s, tint: ct });
      }
      addDep(host, id);
    }
  }
  // ---- each tenant's awning and hanging sign ----
  for (const t of tenants) {
    const sc = city.signs;
    if (t.sv === 0) sc.board++; else if (t.sv === 1) sc.letters++;
    if (t.hang === 1) sc.hang++; else if (t.hang) sc.blade++;
    if (t.hang && t.neon) sc.neon++;
    if (t.aw) sc.awning++;
    if (t.row < ROW.GENERIC0 || t.row >= ROW.GENERIC1) sc.real++;
    if (t.aw) for (const gp of groundPanels) {
      if (!t.js.includes(gp.j)) continue;
      const s = gp.s, a = 0.4, d = 1.5;
      const yTop = baseY + gp.win[1] + gp.win[3] + 0.14;
      const o = TH / 2 + Math.cos(a) * d / 2 + 0.03;
      const id = add({ type: T.AWNING, floor: 0, x: s.x + s.nx * o, y: yTop - Math.sin(a) * d / 2, z: s.z + s.nz * o, q: qMul(qYaw(s.yaw), qAxis(1, 0, 0, a)), sx: s.w - 0.08, sy: 0.06, sz: d, seed, flags: t.stripe ? 3 : 1, u0: -s.s, tint: t.aw });
      addDep(gp.id, id);
      // scalloped valance hanging from the front edge
      const of = TH / 2 + Math.cos(a) * d + 0.03;
      const vid = add({ type: T.AWNING, style: 1, floor: 0, x: s.x + s.nx * of, y: yTop - Math.sin(a) * d - 0.10, z: s.z + s.nz * of, q: qYaw(s.yaw), sx: s.w - 0.08, sy: 0.26, sz: 0.03, seed, flags: t.stripe ? 3 : 1, u0: -s.s, tint: t.aw });
      addDep(gp.id, vid);
    }
    if (t.sv < 2 && B.ring[0][t.mid] >= 0) {
      // the name over the shop, as wide as the shop: a painted board (0) or separate letters on the wall (1)
      const s = slots[t.mid], a = slots[t.js[0]], b = slots[t.js[t.js.length - 1]];
      const span = b.s + b.w / 2 - (a.s - a.w / 2), uc = -((a.s - a.w / 2 + b.s + b.w / 2) / 2 - s.s);
      const hL = t.sv ? 0.58 : 0.5, full = signLen(t.row, hL), Wt = Math.min(span - (t.sv ? 0.7 : 1.0), full), kk = Wt / full;
      const W = t.sv ? Wt : clamp(Wt + 1.0, Math.min(span - 0.3, 3.2), span - 0.3), H = t.sv ? hL * kk : 0.8;
      const o = TH / 2 + 0.2, fh = floorH[0], t2 = st.tint, pale = t2[0] * 0.3 + t2[1] * 0.5 + t2[2] * 0.2 > 0.2;
      const id = add({ type: T.SIGN, style: t.sv ? 3 : 5, floor: 0, x: s.x + s.nz * uc + s.nx * o, y: baseY + fh - 0.55, z: s.z - s.nx * uc + s.nz * o, q: qYaw(s.yaw), sx: W, sy: H, sz: 0.06, seed, w0: t.row,
        win: [...rowSpan(t.row), hL * kk / 0.8, Wt / W], tint: t.sv ? (pale ? lin(0.13, 0.11, 0.09) : lin(0.90, 0.86, 0.74)) : AWN[t.row % AWN.length] });
      addDep(B.ring[0][t.mid], id);
    }
    if (t.hang && B.ring[0][t.mid] >= 0) {
      // 1: a board hung out over the pavement, lettered on both faces. 2: a narrow blade read from top to bottom.
      // 3: a tall neon blade up the front of the building.
      const s = slots[t.mid], f = F >= 2 ? 1 : 0, up = t.hang >= 2;
      const sy = t.hang === 3 ? Math.min(7.5, (F - 1) * st.floorH - 0.8) : up ? Math.min(3.0, st.floorH - 0.5) : 0.66;
      const len = t.hang === 3 ? 1.05 : up ? 0.78 : clamp(signLen(t.row, 0.42), 1.1, 1.9);
      const y = F >= 2 ? baseY + st.groundH + (up ? sy / 2 + 0.15 : 0.62) : baseY + st.groundH - 0.75;
      const uc = s.w / 2, o = TH / 2 + len / 2 + 0.1;
      const id = add({ type: T.SIGN, style: up ? 2 : 1, floor: f, x: s.x + s.nz * uc + s.nx * o, y, z: s.z - s.nx * uc + s.nz * o, q: qYaw(s.yaw), sx: 0.12, sy, sz: len, seed, w0: t.row, flags: t.neon ? 1 : 0, win: [...rowSpan(t.row), 0, 0], tint: t.aw || AWN[t.row % AWN.length] });
      addDep(B.ring[f][t.mid], id);
    }
  }
  // ---- floor slabs + interior columns on a grid aligned to the longest edge ----
  let le = E[0];
  for (const e of E) if (e.L > le.L) le = e;
  const ux = le.ex, uz = le.ez, vx = -uz, vz = ux;
  const toU = (p) => p[0] * ux + p[1] * uz, toV = (p) => p[0] * vx + p[1] * vz;
  const maxCell = clamp(Math.sqrt(polyArea(poly)) / 4.5, 4.5, 9);
  const lines = (vals) => {
    vals.sort((a, b) => a - b);
    const m = [vals[0]];
    for (const v of vals) if (v - m[m.length - 1] > 1.6) m.push(v);
    m[m.length - 1] = vals[vals.length - 1];
    const out = [];
    for (let i = 0; i < m.length - 1; i++) {
      const k = Math.max(1, Math.ceil((m[i + 1] - m[i]) / maxCell));
      for (let j = 0; j < k; j++) out.push(m[i] + ((m[i + 1] - m[i]) * j) / k);
    }
    out.push(m[m.length - 1]);
    return out;
  };
  const us = lines(poly.map(toU)), vs = lines(poly.map(toV));
  const nu = us.length - 1, nv = vs.length - 1;
  const cellIdx = new Int32Array(nu * nv).fill(-1);
  const cells = [];
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    const uc = (us[i] + us[i + 1]) / 2, vc = (vs[j] + vs[j + 1]) / 2;
    if (pointInPoly(uc * ux + vc * vx, uc * uz + vc * vz, poly)) { cellIdx[i * nv + j] = cells.length; cells.push({ i, j }); }
  }
  const nC = cells.length;
  const gyaw = Math.atan2(-uz, ux);
  B.cellNbr = new Int32Array(nC * 4).fill(-1);
  const cget = (i, j) => (i < 0 || j < 0 || i >= nu || j >= nv ? -1 : cellIdx[i * nv + j]);
  const slotUV = slots.map((s) => [s.x * ux + s.z * uz, s.x * vx + s.z * vz]);
  // interior columns at grid nodes fully surrounded by floor
  const cols = [], colAt = new Map();
  const stride = maxCell >= 7 ? 1 : 2;
  for (let i = 1; i < nu; i++) for (let j = 1; j < nv; j++) {
    if ((i % stride) || (j % stride)) continue;
    if (cget(i - 1, j - 1) < 0 || cget(i, j - 1) < 0 || cget(i - 1, j) < 0 || cget(i, j) < 0) continue;
    colAt.set(i * 1000 + j, cols.length);
    cols.push({ u: us[i], v: vs[j] });
  }
  for (let f = 0; f < F; f++) {
    const ic = new Int32Array(cols.length);
    const y0 = baseY + floorY[f];
    cols.forEach((c, k) => {
      ic[k] = add({ type: T.PILLAR, floor: f, x: c.u * ux + c.v * vx, y: y0 + floorH[f] / 2, z: c.u * uz + c.v * vz, q: qYaw(gyaw), sx: 0.6, sy: floorH[f], sz: 0.6, style: st.type, flags: 256, seed, y0, tint: st.tint });
    });
    B.icol.push(ic);
  }
  cells.forEach((c, k) => {
    const L = cget(c.i - 1, c.j), Rr = cget(c.i + 1, c.j), D = cget(c.i, c.j - 1), U = cget(c.i, c.j + 1);
    B.cellNbr[k * 4] = L; B.cellNbr[k * 4 + 1] = Rr; B.cellNbr[k * 4 + 2] = D; B.cellNbr[k * 4 + 3] = U;
    const ins = 0.2;
    c.u0 = us[c.i] + (L < 0 ? ins : 0); c.u1 = us[c.i + 1] - (Rr < 0 ? ins : 0);
    c.v0 = vs[c.j] + (D < 0 ? ins : 0); c.v1 = vs[c.j + 1] - (U < 0 ? ins : 0);
    const an = [];
    for (let s = 0; s < nS; s++) {
      const p = slotUV[s];
      if (p[0] > us[c.i] - 1.4 && p[0] < us[c.i + 1] + 1.4 && p[1] > vs[c.j] - 1.4 && p[1] < vs[c.j + 1] + 1.4) an.push(s);
    }
    B.cellAnch.push(Int32Array.from(an));
    const ac = [];
    for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) { const q = colAt.get((c.i + di) * 1000 + (c.j + dj)); if (q !== undefined) ac.push(q); }
    B.cellAnchC.push(Int32Array.from(ac));
  });
  for (let f = 0; f < F; f++) {
    const ids = new Int32Array(nC);
    const level = baseY + floorY[f] + floorH[f];
    const roof = f === F - 1;
    cells.forEach((c, k) => {
      const uc = (c.u0 + c.u1) / 2, vc = (c.v0 + c.v1) / 2;
      ids[k] = add({ type: T.SLAB, floor: f, x: uc * ux + vc * vx, y: level - 0.165, z: uc * uz + vc * vz, q: qYaw(gyaw), sx: c.u1 - c.u0, sy: 0.3, sz: c.v1 - c.v0, style: st.type, flags: roof ? 16 : 0, seed, u0: uc, w0: vc, tint: st.tint });
    });
    B.slab.push(ids);
  }
  for (let f = 0; f < F; f++) {
    let cap = cols.length * 5;
    for (let j = 0; j < nS; j++) cap += B.ringW[j];
    B.origCap[f] = cap;
  }
  // ---- rooftop mechanical units ----
  if (!st.tile && nC > 2 && R() < 0.7 && !B.noRoofUnits) {
    const k = 1 + Math.floor(R() * Math.min(3, nC / 4));
    for (let i = 0; i < k; i++) {
      const ci = Math.floor(R() * nC), c = cells[ci];
      const w = Math.min(1.4 + R() * 2.2, (c.u1 - c.u0) * 0.7), d = Math.min(1.2 + R() * 2.0, (c.v1 - c.v0) * 0.7), h = 1.0 + R() * 1.4;
      const uc = (c.u0 + c.u1) / 2, vc = (c.v0 + c.v1) / 2;
      const id = add({ type: T.METAL, floor: F - 1, x: uc * ux + vc * vx, y: roofY + h / 2 - 0.015, z: uc * uz + vc * vz, q: qYaw(gyaw), sx: w, sy: h, sz: d, seed: R(), tint: lin(0.6, 0.6, 0.58) });
      addDep(B.slab[F - 1][ci], id);
    }
  }
  // ---- interiors: partitions between rooms and a few pieces of furniture on every storey, so a floor that is
  // blown open shows rooms instead of an empty deck. Each piece rides on the slab below it and falls with it.
  {
    const Ri = rng(7000 + B.idx * 13);
    const dens = F >= 7 ? 0.3 : F >= 4 ? 0.55 : 0.8;
    for (let f = 0; f < F; f++) {
      const y0 = baseY + floorY[f], H = floorH[f] - 0.34;
      const paint = ROOM_PAINT[(Ri() * ROOM_PAINT.length) | 0];
      cells.forEach((c, k) => {
        const host = f > 0 ? B.slab[f - 1][k] : -1;
        const put = (o) => { o.type = T.METAL; o.floor = f; o.q = qYaw(gyaw); o.seed = Ri(); const id = add(o); if (host >= 0) addDep(host, id); };
        const du = c.u1 - c.u0, dv = c.v1 - c.v0, cu = (c.u0 + c.u1) / 2, cv = (c.v0 + c.v1) / 2;
        if (cget(c.i + 1, c.j) >= 0 && dv > 2.2 && Ri() < 0.36 * dens) { const u = us[c.i + 1]; put({ style: 5, x: u * ux + cv * vx, y: y0 + H / 2, z: u * uz + cv * vz, sx: 0.12, sy: H, sz: dv - 0.9, tint: paint }); }
        if (cget(c.i, c.j + 1) >= 0 && du > 2.2 && Ri() < 0.24 * dens) { const v = vs[c.j + 1]; put({ style: 5, x: cu * ux + v * vx, y: y0 + H / 2, z: cu * uz + v * vz, sx: du - 0.9, sy: H, sz: 0.12, tint: paint }); }
        const nf = Ri() < 0.45 * dens ? (Ri() < 0.4 ? 2 : 1) : 0;
        for (let i = 0; i < nf; i++) {
          const kd = Ri(); let w, h, d;
          if (kd < 0.4) { w = 1.3 + Ri() * 0.5; h = 0.76; d = 0.7; }                    // desk / table
          else if (kd < 0.7) { w = 0.9 + Ri() * 0.5; h = 1.5 + Ri() * 0.5; d = 0.42; }  // cabinet / shelves
          else { w = 1.6 + Ri() * 1.2; h = 0.95; d = 0.6; }                             // counter
          if (Ri() < 0.5) { const t = w; w = d; d = t; }
          if (w > du - 0.9 || d > dv - 0.9) continue;
          const u = c.u0 + 0.45 + w / 2 + Ri() * (du - 0.9 - w), v = c.v0 + 0.45 + d / 2 + Ri() * (dv - 0.9 - d);
          put({ style: 6, x: u * ux + v * vx, y: y0 + h / 2, z: u * uz + v * vz, sx: w, sy: h, sz: d, tint: ROOM_WOOD[(Ri() * ROOM_WOOD.length) | 0] });
        }
      });
    }
  }
  B.frame = { ux, uz, vx, vz, us, vs, gyaw };
  B.slots = slots; B.roofY = roofY; B.floorH = floorH; B.floorY = floorY; B.E = E;
  B.addSeg = add;
  B.segIds = segIds;
  return B;
}

// Spanish Revival roof: terracotta barrel tiles on a low gable with stepped mission parapets.
function addTileRoof(B, R) {
  const { ux, uz, vx, vz, us, vs, gyaw } = B.frame;
  const u0 = us[0], u1 = us[us.length - 1], v0 = vs[0], v1 = vs[vs.length - 1];
  const L = u1 - u0 + 1.2, W = v1 - v0 + 2.0;
  const uc = (u0 + u1) / 2, vc = (v0 + v1) / 2;
  const pitch = 0.44, rise = (W / 2) * Math.tan(pitch), slope = W / 2 / Math.cos(pitch);
  const eave = B.roofY + 0.18;
  const nL = Math.max(2, Math.round(L / 3.3)), rows = 2;
  const top = B.ring[B.F - 1];
  const nearestTop = (x, z) => { let b = -1, bd = 1e9; B.slots.forEach((s, j) => { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; b = top[j]; } }); return b; };
  const tint = lin(0.72, 0.36, 0.2);
  for (const side of [-1, 1]) {
    const yawS = side > 0 ? gyaw : gyaw + Math.PI;
    for (let i = 0; i < nL; i++) for (let r = 0; r < rows; r++) {
      const along = uc - L / 2 + ((i + 0.5) * L) / nL;
      const a = ((r + 0.5) * (W / 2)) / rows;
      const v = vc + side * a;
      const y = eave + rise * (1 - a / (W / 2));
      const x = along * ux + v * vx, z = along * uz + v * vz;
      const id = B.addSeg({ type: T.TILE, floor: B.F - 1, x, y, z, q: qMul(qYaw(yawS), qAxis(1, 0, 0, pitch)), sx: L / nL, sy: 0.16, sz: slope / rows + 0.02, seed: R(), u0: along * side, w0: a / Math.cos(pitch), tint });
      addDep(nearestTop(x, z), id);
    }
  }
  // stepped mission gables at both ends + a cross gable over the entrance
  const gable = (cu, cv, yaw, width, height) => {
    const steps = [[1.0, 0.42], [0.68, 0.34], [0.36, 0.34]];
    let y = B.roofY;
    for (const [wk, hk2] of steps) {
      const h = height * hk2;
      const x = cu * ux + cv * vx, z = cu * uz + cv * vz;
      const id = B.addSeg({ type: T.WALL, floor: B.F - 1, x, y: y + h / 2, z, q: qYaw(yaw), sx: width * wk, sy: h, sz: 0.42, style: 3, flags: 16, seed: 0.3, u0: 0, y0: y, tint: B.style.tint });
      addDep(nearestTop(x, z), id);
      y += h;
    }
  };
  const gh = rise + 1.5;
  gable(u0 + 0.2, vc, gyaw - Math.PI / 2, v1 - v0, gh);
  gable(u1 - 0.2, vc, gyaw + Math.PI / 2, v1 - v0, gh);
  // which long side faces the street? put the cross gable there (both if unknown)
  for (const side of [-1, 1]) gable(uc, side > 0 ? v1 - 0.2 : v0 + 0.2, side > 0 ? gyaw : gyaw + Math.PI, Math.min(9, (u1 - u0) * 0.22), gh * 0.9);
}

// the face a building shows the town: its longest street edge, Cypress Street first where it has one
function frontEdge(B) {
  let best = null, bl = 0;
  B.E.forEach((e, i) => {
    if (B.cls[i] !== 0) return;
    const mx = (e.a[0] + e.b[0]) / 2 + e.nx * 8, mz = (e.a[1] + e.b[1]) / 2 + e.nz * 8;
    const r = nearestRoad(mx, mz, true);
    const bonus = r && /cypress/i.test(r.s.name) ? 100 : 0;
    if (e.L + bonus > bl) { bl = e.L + bonus; best = e; }
  });
  if (!best) { best = B.E[0]; for (const e of B.E) if (e.L > best.L) best = e; }
  return best;
}
const hostAt = (B, f, x, z) => { let b = -1, bd = 1e9; B.slots.forEach((s, j) => { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; b = B.ring[Math.min(f, B.F - 1)][j]; } }); return b; };

// The Paramount: a three-sided marquee over the pavement (a programme board on each face under the name in neon,
// bulbs under the canopy) and a tall vertical sign that rises past the roofline.
function addTheaterSign(B, scene) {
  const e = frontEdge(B);
  const mx = (e.a[0] + e.b[0]) / 2, mz = (e.a[1] + e.b[1]) / 2;
  const yaw = Math.atan2(e.nx, e.nz), ux = e.nz, uz = -e.nx;
  const mw = Math.min(e.L - 1.5, 10.5), md = 3.2, wf = mw * 0.42, pH = 1.7;
  const my = B.baseY + B.floorH[0] - 0.35;
  const host = hostAt(B, 0, mx, mz);
  const slab = (w, d) => addDep(host, B.addSeg({ type: T.MARQUEE, floor: 0, x: mx + e.nx * (d / 2 + 0.08), y: my - 0.55, z: mz + e.nz * (d / 2 + 0.08), q: qYaw(yaw), sx: w, sy: 0.4, sz: d, seed: 0.5, flags: 1, tint: [1, 1, 1] }));
  slab(wf, md - 0.1); slab(mw - (mw - wf) * 0.5, md * 0.5);
  const spP = rowSpan(ROW.PROGRAMME), spN = rowSpan(ROW.PARAMOUNT);
  const panel = (cu, cd, w, turn) => {
    const id = B.addSeg({ type: T.MARQUEE, style: 1, floor: 0, x: mx + ux * cu + e.nx * cd, y: my, z: mz + uz * cu + e.nz * cd, q: qYaw(yaw + turn), sx: w, sy: pH, sz: 0.16, seed: 0.5, w0: ROW.PROGRAMME, win: [spP[0], spP[1], spN[0], spN[1]], tint: [1, 1, 1] });
    addDep(host, id);
    return id;
  };
  const mId = panel(0, md + 0.08, wf + 0.1, 0);
  const sl = Math.hypot((mw - wf) / 2, md), sa = Math.atan2(md, (mw - wf) / 2);
  for (const sgn of [-1, 1]) panel(sgn * (mw + wf) / 4, md / 2 + 0.08, sl + 0.12, sgn * sa);
  const bot = my + pH / 2 + 0.3, top = B.topY + 3.4, sh = top - bot, sd = 1.9, sy = (top + bot) / 2;
  const sId = B.addSeg({ type: T.SIGN, floor: 1, x: mx + e.nx * (sd / 2 + 0.14), y: sy, z: mz + e.nz * (sd / 2 + 0.14), q: qYaw(yaw), sx: 0.6, sy: sh, sz: sd, seed: 0.7, tint: [1, 1, 1] });
  addDep(hostAt(B, 1, mx, mz), sId);
  const light = new THREE.PointLight(0xffb060, 0, 34, 1.6);
  light.position.set(mx + e.nx * 3.4, my - 1.6, mz + e.nz * 3.4);
  scene.add(light);
  city.landmarks.theater = { x: mx, z: mz, nx: e.nx, nz: e.nz, name: B.name, bld: B.idx, signSeg: sId, marqueeSeg: mId, light, signY: sy, signH: sh };
}

// A name in separate letters fixed to the wall over the entrance: bronze on pale stone, gilt on dark brick.
function addWallLetters(B, row) {
  const e = frontEdge(B);
  let h = clamp(e.L / 34, B.style.type === 1 ? 0.6 : 0.52, 0.85);   // a long front carries bigger letters
  h = Math.min(0.85, h * Math.max(1, 3.4 / signLen(row, h)));   // a short name is cut larger
  const full = signLen(row, h), W = Math.min(e.L - 2.4, full), H = h * W / full;
  if (W < 1) return;
  const mx = (e.a[0] + e.b[0]) / 2, mz = (e.a[1] + e.b[1]) / 2, t = B.style.tint;
  const pale = t[0] * 0.3 + t[1] * 0.5 + t[2] * 0.2 > 0.2;
  const id = B.addSeg({ type: T.SIGN, style: 3, floor: 0, x: mx + e.nx * 0.2, y: B.baseY + B.floorH[0] - 0.55, z: mz + e.nz * 0.2, q: qYaw(Math.atan2(e.nx, e.nz)), sx: W, sy: H, sz: 0.05, seed: 0.3, w0: row, win: [...rowSpan(row), 0, 0], tint: pale ? lin(0.17, 0.13, 0.10) : lin(0.86, 0.74, 0.46) });
  addDep(hostAt(B, 0, mx, mz), id);
  (city.landmarks.lettered = city.landmarks.lettered || []).push({ name: B.name, row, x: mx, z: mz, nx: e.nx, nz: e.nz, y: B.baseY + B.floorH[0] - 0.55 });
}

// An open-frame rooftop sign: neon letters on a steel lattice, one word to a line, facing the street (or, with
// `tri`, three faces round a triangle so it reads from anywhere in town).
function addRoofSign(B, top, lines, tri) {
  const e = frontEdge(B), yaw0 = Math.atan2(e.nx, e.nz);
  let half = 1e9, along = 0;
  for (const p of top.poly) { half = Math.min(half, Math.abs((p[0] - top.cx) * e.nx + (p[1] - top.cz) * e.nz)); along = Math.max(along, Math.abs((p[0] - top.cx) * e.nz - (p[1] - top.cz) * e.nx)); }
  const H = tri ? clamp(along * 0.26, 2.0, 3.4) : clamp(along * 0.32, 1.8, 4.2);
  let Wmax = 0;
  for (const [row] of lines) Wmax = Math.max(Wmax, signLen(row, H));
  const k = Math.min(1, (tri ? Math.min(half, along) * 1.5 : along * 2 - 1.5) / Wmax);
  const faces = tri ? [0, 2.0944, 4.1888] : [0];
  const host = hostAt(top, top.F - 1, top.cx + e.nx * half, top.cz + e.nz * half);
  for (const fa of faces) {
    const yaw = yaw0 + fa, nx = Math.sin(yaw), nz = Math.cos(yaw);
    const off = tri ? Wmax * k / (2 * Math.sqrt(3)) + 0.1 : Math.max(half - 1.1, 0);
    let y = top.topY - 0.25;
    for (let i = lines.length - 1; i >= 0; i--) {
      const [row, colr] = lines[i], hh = H * k, W = signLen(row, hh), lg = i === lines.length - 1 ? 1.3 : 0.3;
      const id = top.addSeg({ type: T.SIGN, style: 4, floor: top.F - 1, x: top.cx + nx * off, y: y + (hh + lg) / 2, z: top.cz + nz * off, q: qYaw(yaw), sx: tri ? Wmax * k : W, sy: hh + lg, sz: 0.16, seed: 0.37 + i * 0.21, flags: tri ? 1 : 0, w0: row, win: [...rowSpan(row), lg / (hh + lg), tri ? W / (Wmax * k) : 1], tint: colr });
      addDep(host, id);
      y += hh + lg;
    }
  }
  (city.landmarks.roofSigns = city.landmarks.roofSigns || []).push({ name: B.name, x: top.cx, z: top.cz, y: top.topY + 2, nx: e.nx, nz: e.nz });
}

// Dino Bob: the green dinosaur in a red cap who stands on the roof of the picture-book museum's garage holding a
// small orange car. Built of painted blocks, so he comes apart like everything else when the roof under him goes.
function addDino(B) {
  const e = frontEdge(B), yaw = Math.atan2(e.nx, e.nz), ux = e.nz, uz = -e.nx;
  const bx0 = (e.a[0] + e.b[0]) / 2 - e.nx * 1.5, bz0 = (e.a[1] + e.b[1]) / 2 - e.nz * 1.5, y0 = B.roofY;
  const host = hostAt(B, B.F - 1, bx0 + e.nx * 1.5, bz0 + e.nz * 1.5);
  const GREEN = lin(0.24, 0.52, 0.20), DARK = lin(0.16, 0.38, 0.15), REDC = lin(0.78, 0.10, 0.08), ORANGE = lin(0.93, 0.46, 0.08), BLACK = lin(0.06, 0.06, 0.06), WHITE = lin(0.9, 0.9, 0.86);
  const box = (u, v, w, su, sv, sw, tint) => addDep(host, B.addSeg({ type: T.STONE, floor: B.F - 1, x: bx0 + ux * u + e.nx * w, y: y0 + v, z: bz0 + uz * u + e.nz * w, q: qYaw(yaw), sx: su, sy: sv, sz: sw, seed: 0.41, flags: 0, tint }));
  for (const u of [-0.9, 0.9]) for (const w of [-0.45, 0.45]) box(u, 0.5, w, 0.55, 1.0, 0.55, DARK);
  box(0, 1.85, 0, 3.2, 1.7, 1.5, GREEN);
  box(1.45, 3.5, 0, 0.8, 2.0, 0.8, GREEN);
  box(1.95, 4.75, 0, 1.7, 0.85, 0.95, GREEN);
  box(2.45, 4.9, 0.49, 0.22, 0.22, 0.04, WHITE); box(2.45, 4.9, -0.49, 0.22, 0.22, 0.04, WHITE);
  box(1.8, 5.3, 0, 1.15, 0.3, 1.0, REDC); box(2.6, 5.2, 0, 0.6, 0.1, 0.96, REDC);
  box(-2.2, 1.7, 0, 1.4, 0.9, 1.0, GREEN); box(-3.4, 1.3, 0, 1.3, 0.6, 0.7, GREEN); box(-4.5, 1.0, 0, 1.1, 0.4, 0.45, DARK);
  box(2.1, 2.6, 0.55, 1.4, 0.35, 0.35, DARK);
  box(3.3, 3.1, 0.55, 1.9, 0.6, 0.95, ORANGE); box(3.25, 3.62, 0.55, 1.0, 0.48, 0.85, ORANGE);
  box(2.7, 2.78, 0.55, 0.45, 0.45, 1.02, BLACK); box(3.9, 2.78, 0.55, 0.45, 0.45, 1.02, BLACK);
  city.landmarks.dino = { x: bx0, z: bz0, y: y0 + 3, nx: e.nx, nz: e.nz, bld: B.idx };
}

function makeSignTexture(maxSize = 4096) {
  const cv = document.createElement('canvas');
  // drawn on a 2048 grid and scaled: twice that where the graphics card is a desktop one, so lettering stays crisp
  // from across the street
  const S = maxSize >= 8192 ? 2 : 1;
  cv.width = 2048 * S; cv.height = 2048 * S;
  const c = cv.getContext('2d');
  c.scale(S, S);
  c.fillStyle = '#000'; c.fillRect(0, 0, 2048, 2048);
  c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
  // the theatre's vertical sign: one letter to a cell down the left-hand column
  const word = 'PARAMOUNT';
  c.font = '900 168px "Arial Black", Impact, "Helvetica Neue", Arial, sans-serif';
  const top = 50, cell = (2048 - 2 * top) / word.length;
  for (let i = 0; i < word.length; i++) { const k = Math.min(1, 196 / c.measureText(word[i]).width); c.save(); c.translate(128, top + cell * (i + 0.5) + 8); c.scale(k, 1); c.fillText(word[i], 0, 0); c.restore(); }
  // rows of lettering, 768 x 64 px each, in two columns to the right of it: the first sixty-four in the red channel
  // and the next sixty-four over the same ground in the green one
  c.globalCompositeOperation = 'lighter';
  for (let r = 0; r < SIGN_ROWS.length; r++) {
    c.font = signFont(r);
    c.fillStyle = r < 64 ? '#f00' : '#0f0';
    const k = Math.min(1, 700 / c.measureText(SIGN_ROWS[r][0]).width);
    const q = r % 64, col = q < 32 ? 0 : 1, row = q - col * 32;
    c.save(); c.translate(256 + col * 768 + 384, row * 64 + 35); c.scale(k, 1); c.fillText(SIGN_ROWS[r][0], 0, 0); c.restore();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.format = THREE.RGFormat;   // only the two channels the lettering is in
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.onUpdate = () => { tex.onUpdate = null; cv.width = cv.height = 1; };   // the drawing is not needed once it is on the card
  return tex;
}
// eight painted wall signs, two across and four down, lettering and border in white on black
// Two of the painted wall signs belong to buildings that are really there (the motor company's on the Fulwiler
// Building and the photographer's on the Roberts Studio Building, now the bookshop); the other six name a trade and
// no firm, and go on any blind wall.
const GHOST_OWN = { fulwiler: 6, sevenone: 4 }, GHOST_ANY = [1, 2, 3, 5, 7, 8];
function makeGhostTexture() {
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 1024;
  const c = cv.getContext('2d');
  c.fillStyle = '#000'; c.fillRect(0, 0, 1024, 1024);
  c.fillStyle = '#fff'; c.strokeStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
  const SL = '"Arial Black", Impact, "Helvetica Neue", Arial, sans-serif', SF = 'Georgia, "Times New Roman", serif';
  const signs = [
    [['CIGARS', 84, SL], ['TOBACCO', 74, SL], ['NEWS \u00b7 MAGAZINES', 32, SF]],
    [['HARDWARE', 70, SL], ['FEED & SEED', 60, SF], ['WHOLESALE', 34, SL]],
    [['HOTEL', 104, SL], ['ROOMS $1 UP', 48, SF], ['FIREPROOF', 30, SL]],
    [['ROBERTS', 78, SF], ['STUDIO', 82, SL], ['PORTRAITS', 32, SF]],
    [['GARAGE', 84, SL], ['AUTO REPAIRS', 56, SF], ['TIRES \u00b7 BATTERIES', 32, SL]],
    [['FULWILER', 76, SL], ['MOTOR CO.', 62, SF], ['SALES \u00b7 SERVICE', 30, SL]],
    [['STORAGE', 84, SL], ['& TRANSFER', 56, SF], ['FIREPROOF WAREHOUSE', 30, SL]],
    [['ABILENE', 84, SL], ['THE KEY CITY', 58, SF], ['OF WEST TEXAS', 32, SL]],
  ];
  signs.forEach((lines, k) => {
    const x0 = (k % 2) * 512, y0 = Math.floor(k / 2) * 256;
    c.lineWidth = 8; c.strokeRect(x0 + 14, y0 + 14, 484, 228);
    c.lineWidth = 2; c.strokeRect(x0 + 27, y0 + 27, 458, 202);
    const raw = lines.reduce((a, l) => a + l[1] * 1.08, 0), fit = Math.min(1, 172 / raw), total = raw * fit;
    let y = y0 + 128 - total / 2;
    for (const [t, p0, fam] of lines) {
      const px = Math.round(p0 * fit);
      c.font = (fam === SF ? '700 ' : '900 ') + px + 'px ' + fam;
      const w = c.measureText(t).width, sc = Math.min(1, 420 / w);
      c.save(); c.translate(x0 + 256, y + px * 0.56); c.scale(sc, 1); c.fillText(t, 0, 0); c.restore();
      y += px * 1.08;
    }
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.NoColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  return tex;
}
export { makeSignTexture, makeGhostTexture };

// Inset a convex-ish quad footprint for a tower's stepped crown.
function insetPoly(poly, d) {
  const n = poly.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = poly[(i + n - 1) % n], b = poly[i], c = poly[(i + 1) % n];
    const e1x = b[0] - a[0], e1z = b[1] - a[1], e2x = c[0] - b[0], e2z = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1z), l2 = Math.hypot(e2x, e2z);
    const n1x = e1z / l1, n1z = -e1x / l1, n2x = e2z / l2, n2z = -e2x / l2;
    const k = d / Math.max(1 + n1x * n2x + n1z * n2z, 0.4);
    out.push([b[0] - (n1x + n2x) * k, b[1] - (n1z + n2z) * k]);
  }
  return out;
}

function buildBuildings(scene) {
  const lm = city.landmarks;
  // landmark detection (by name, else by proximity to the real-world location)
  let depot = city.blds.find((b) => !/freight|warehouse/i.test(b.tags.name || '') && /texas (and|&) pacific|\bt ?& ?p\b|(railway|railroad|train|passenger|abilene) (depot|station)|^(the )?depot$/i.test(b.tags.name || '') || b.tags.building === 'train_station' || b.tags.railway === 'station');
  let theater = city.blds.find((b) => /paramount/i.test(b.tags.name || '')) || city.blds.find((b) => b.tags.amenity === 'theatre' || b.tags.amenity === 'cinema');
  if (!theater) {
    // closest mid-size building fronting Cypress Street
    let bd = 1e9;
    for (const b of city.blds) {
      if (b.area < 250 || b.area > 2500) continue;
      const r = nearestRoad(b.cx, b.cz, true);
      const onCy = r && /cypress/i.test(r.s.name);
      const d = Math.hypot(b.cx - (-20), b.cz - (-300)) - (onCy ? 400 : 0);
      if (d < bd) { bd = d; theater = b; }
    }
  }
  if (!depot) {
    // closest long building next to the rail corridor north side
    let bd = 1e9;
    for (const b of city.blds) {
      if (b === theater) continue;
      const w = b.maxx - b.minx, d = b.maxz - b.minz;
      if (Math.max(w, d) < 28 || b.area > 1600) continue;
      let rd = 1e9;
      for (const r of city.rails) for (let i = 0; i < r.length - 1; i++) rd = Math.min(rd, distSeg(b.cx, b.cz, r[i][0], r[i][1], r[i + 1][0], r[i + 1][1]));
      const sc = rd + Math.hypot(b.cx + 90, b.cz + 20) * 0.15;
      if (rd < 60 && sc < bd) { bd = sc; depot = b; }
    }
  }
  for (const b of city.blds) b.place = findPlace(b.tags);
  if (theater && !theater.place) theater.place = PLACES.find((p) => p.id === 'paramount');
  if (depot && !depot.place) depot.place = PLACES.find((p) => p.id === 'depot');
  if (depot) depot.isDepot = true;
  if (theater && theater !== depot) theater.isTheater = true;

  // rough segment budget so absurdly dense data cannot blow the instance cap
  let est = 0;
  for (const b of city.blds) {
    let per = 0;
    for (let i = 0; i < b.poly.length; i++) { const q = b.poly[(i + 1) % b.poly.length]; per += Math.hypot(q[0] - b.poly[i][0], q[1] - b.poly[i][1]); }
    b.per = per;
    est += (per / 3.5 + b.poly.length) * 3 + (b.area / 36) * 3;
  }
  const scale = est > 105000 ? est / 105000 : 1;

  for (const b of city.blds) {
    const R = rng(hashInt((b.id | 0) ^ 0x9e3779b9) + b.order * 7919);
    let F = inferLevels(b, R);
    if (b.isDepot) F = 1;
    if (b.isTheater) F = Math.max(F, 3);
    const st = pickStyle(b, F, R);
    if (scale > 1) st.panelW *= Math.min(scale, 2.2);
    const cls = classifyEdges(b);
    b.levels = F;
    // tall towers step back near the top
    let crown = 0;
    if (F >= 8 && b.poly.length === 4 && Math.min(b.maxx - b.minx, b.maxz - b.minz) > 17) crown = Math.max(1, Math.round(F * 0.16));
    const B = genBuilding(b, b.poly, 0, F - crown, st, cls, null, R);
    B.cls = cls;
    let topB = B;
    if (crown) {
      const st2 = Object.assign({}, st, { parapet: 1.2 });
      const C = topB = genBuilding(b, insetPoly(b.poly, 3.2), B.roofY, crown, st2, new Uint8Array(4).fill(1), B, R);
      C.cls = new Uint8Array(4).fill(1);
      B.totalHeight = C.topY;
    } else B.totalHeight = B.topY;
    if (st.tile) addTileRoof(B, R);
    if (b.isTheater) addTheaterSign(B, scene);
    const pl = b.place;
    if (pl) {
      if (pl.wall !== undefined) addWallLetters(B, pl.wall);
      if (pl.roof) addRoofSign(B, topB, pl.roof, pl.tri);
      if (pl.dino) addDino(B);
      (lm.places = lm.places || []).push({ id: pl.id, name: B.name, x: b.cx, z: b.cz, bld: B.idx, levels: F });
    }
    if (b.isDepot) lm.depot = { x: b.cx, z: b.cz, name: B.name, bld: B.idx };
  }
  lm.signs = city.signs;
  // the dinosaur stands on the museum itself where the map shows no garage for him
  if (!lm.dino) { const nb = buildings.find((B) => !B.parent && B.src.place && B.src.place.id === 'nccil'); if (nb) addDino(nb); }
  for (const B of buildings) { B.segs = Int32Array.from(B.segIds); delete B.segIds; delete B.addSeg; }
  // tallest building (for HUD / tests)
  let tall = null;
  for (const B of buildings) if (!B.parent && (!tall || B.totalHeight > tall.totalHeight)) tall = B;
  if (tall) lm.tallest = { x: tall.cx, z: tall.cz, h: tall.totalHeight, name: tall.name, bld: tall.idx };
}

// low-rise context blocks outside the destructible core so the town doesn't end at the query radius
function buildContext() {
  const R = rng(4242);
  const cols = [...RED, ...BUFF, ...PAINT];
  let n = 0;
  // the tall buildings that stand just outside the core, where they are in town: the Windsor and the bank tower on
  // Pine at North 4th, and the Enterprise Tower south of the tracks
  for (const [x, z, w, dp, h, c] of [[101.5, -407, 28, 28, 39, [0.74, 0.62, 0.44]], [50.5, -409, 28, 30, 40, [0.62, 0.58, 0.52]], [-181, 548, 30, 30, 76, [0.60, 0.42, 0.30]]]) {
    let bad = false;
    for (const [ox, oz] of [[0, 0], [-w / 2, -dp / 2], [w / 2, -dp / 2], [-w / 2, dp / 2], [w / 2, dp / 2]]) if (insideBuilding(x + ox, z + oz, 2) || onRail(x + ox, z + oz, 7)) bad = true;
    if (bad || Math.hypot(x, z) < RADIUS + 30) continue;
    addSeg({ type: T.CONTEXT, x, y: h / 2, z, q: [0, 0, 0, 1], sx: w, sy: h, sz: dp, seed: 0.5, tint: lin(...c) });
    city.context.push([x, z, w / 2, dp / 2]);
    n++;
  }
  for (let gx = -660; gx <= 660; gx += 58) for (let gz = -660; gz <= 660; gz += 58) {
    const x = gx + (R() - 0.5) * 26, z = gz + (R() - 0.5) * 26;
    const d = Math.hypot(x, z);
    if (d < RADIUS + 95 || d > 690 || R() < 0.3) continue;
    const w = 10 + R() * 24, dp = 10 + R() * 22, h = 4 + R() * R() * 9;
    let bad = false;
    for (const [ox, oz] of [[0, 0], [-w / 2, -dp / 2], [w / 2, -dp / 2], [-w / 2, dp / 2], [w / 2, dp / 2], [0, -dp / 2], [0, dp / 2], [-w / 2, 0], [w / 2, 0]]) {
      if (onRoad(x + ox, z + oz, 4) || onRail(x + ox, z + oz, 7) || insideBuilding(x + ox, z + oz, 3)) { bad = true; break; }
    }
    if (bad) continue;
    addSeg({ type: T.CONTEXT, x, y: h / 2, z, q: [0, 0, 0, 1], sx: w, sy: h, sz: dp, seed: R(), tint: lin(...cols[Math.floor(R() * cols.length)]) });
    city.context.push([x, z, w / 2, dp / 2]);
    n++;
  }
  city.contextCount = n;
}

// ---------------------------------------------------------------------------------------------------
// The rest of town: blocks of small houses and yard trees out into the haze, so downtown does not stand on empty
// prairie. Scenery only, with no physics and no shadows, split into sectors so whatever is behind the camera is
// skipped. The ground shader draws the matching grid of residential streets (96 m by 64 m blocks).
// ---------------------------------------------------------------------------------------------------
function buildSprawl(scene) {
  const R = rng(7331);
  const BX = 96, BZ = 64, R0 = 480, R1 = 1500, SECT = 8;
  const houses = Array.from({ length: SECT }, () => []), trees = Array.from({ length: SECT }, () => []);
  const WALLS = [[0.86, 0.84, 0.78], [0.80, 0.74, 0.62], [0.70, 0.76, 0.74], [0.78, 0.70, 0.60], [0.62, 0.40, 0.30], [0.84, 0.80, 0.66], [0.66, 0.70, 0.62], [0.74, 0.76, 0.80]];
  const ROOFS = [[0.30, 0.29, 0.28], [0.36, 0.28, 0.22], [0.24, 0.26, 0.28], [0.42, 0.24, 0.18], [0.34, 0.33, 0.30]];
  const free = (x, z, m) => !onRoad(x, z, m) && !onRail(x, z, m + 4) && !inContext(x, z, m);
  const sect = (x, z) => Math.min(SECT - 1, Math.floor(((Math.atan2(z, x) + Math.PI) / (2 * Math.PI)) * SECT));
  for (let bx = -16; bx <= 16; bx++) for (let bz = -24; bz <= 24; bz++) {
    const cx = bx * BX, cz = bz * BZ, dc = Math.hypot(cx, cz);
    if (dc < R0 - 50 || dc > R1 || R() < 0.06) continue;   // now and then a block is left open
    for (const row of [-1, 1]) for (let k = 0; k < 6; k++) {
      const x = cx + (k - 2.5) * 14.2 + (R() - 0.5) * 2, z = cz + row * (15.5 + (R() - 0.5) * 3);
      const w = 8 + R() * 4, dp = 8.5 + R() * 4.5, h = 2.9 + R() * 0.8 + (R() < 0.1 ? 2.8 : 0);
      const turn = R() < 0.35, wc = WALLS[Math.floor(R() * WALLS.length)], rc = ROOFS[Math.floor(R() * ROOFS.length)], j = 0.85 + R() * 0.3;
      const nt = Math.floor(R() * 2.6), tr = [R(), R(), R(), R(), R(), R()];
      const d = Math.hypot(x, z);
      if (R() < 0.14 || d < R0 || d > R1 || !free(x, z, 7)) continue;
      houses[sect(x, z)].push(x, z, turn ? 1 : 0, w, h, dp, wc[0] * j, wc[1] * j, wc[2] * j, rc[0], rc[1], rc[2]);
      if (d < 1150) for (let t = 0; t < nt; t++) {
        const tx = x + (tr[t * 3] - 0.5) * 13, tz = z - row * (6.5 + tr[t * 3 + 1] * 6);
        if (free(tx, tz, 3)) trees[sect(tx, tz)].push(tx, tz, 2.3 + tr[t * 3 + 2] * 2.6, 0.75 + tr[t * 3] * 0.5);
      }
    }
  }
  const wallGeo = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  // gable roof over the unit box, ridge along x, with a little overhang
  const A = 0.56, B = 0.57, Y0 = 0.98, Y1 = 1.46;
  const rv = [-A, Y0, B, A, Y0, B, A, Y1, 0, -A, Y0, B, A, Y1, 0, -A, Y1, 0, A, Y0, -B, -A, Y0, -B, -A, Y1, 0, A, Y0, -B, -A, Y1, 0, A, Y1, 0, A, Y0, B, A, Y0, -B, A, Y1, 0, -A, Y0, -B, -A, Y0, B, -A, Y1, 0];
  const roofGeo = new THREE.BufferGeometry();
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(rv, 3));
  roofGeo.computeVertexNormals();
  const treeGeo = new THREE.IcosahedronGeometry(1, 0).scale(1, 0.8, 1);
  const hm = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), rm = new THREE.MeshStandardMaterial({ roughness: 0.85, flatShading: true }), tmat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c3 = new THREE.Color(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, n); im.castShadow = false; im.receiveShadow = false; im.matrixAutoUpdate = false; return im; };
  let nh = 0, ntr = 0;
  for (let s = 0; s < SECT; s++) {
    const H = houses[s], n = H.length / 12;
    if (n) {
      const wi = mk(wallGeo, hm, n), ri = mk(roofGeo, rm, n);
      for (let i = 0; i < n; i++) {
        const o = i * 12;
        q.setFromAxisAngle(up, H[o + 2] ? Math.PI / 2 : 0);
        m4.compose(pos.set(H[o], 0, H[o + 1]), q, scl.set(H[o + 3], H[o + 4], H[o + 5]));
        wi.setMatrixAt(i, m4); ri.setMatrixAt(i, m4);
        wi.setColorAt(i, c3.setRGB(H[o + 6], H[o + 7], H[o + 8], THREE.SRGBColorSpace));
        ri.setColorAt(i, c3.setRGB(H[o + 9], H[o + 10], H[o + 11], THREE.SRGBColorSpace));
      }
      wi.computeBoundingSphere(); ri.computeBoundingSphere();
      scene.add(wi, ri); nh += n;
    }
    const Tn = trees[s], tn = Tn.length / 4;
    if (tn) {
      const ti = mk(treeGeo, tmat, tn);
      q.identity();
      for (let i = 0; i < tn; i++) {
        const o = i * 4, r = Tn[o + 2], k = Tn[o + 3];
        m4.compose(pos.set(Tn[o], r * 0.8 + 1.0, Tn[o + 1]), q.setFromAxisAngle(up, i * 1.7), scl.set(r, r, r));
        ti.setMatrixAt(i, m4);
        ti.setColorAt(i, c3.setRGB(0.26 * k, 0.33 * k, 0.16 * k, THREE.SRGBColorSpace));
      }
      ti.computeBoundingSphere();
      scene.add(ti); ntr += tn;
    }
  }
  city.sprawl = { houses: nh, trees: ntr };
}

// Things a West Texas rail town has on its skyline, beyond the destructible core: a water tower with the town's name
// on the tank and a concrete grain elevator beside the tracks. Static scenery with one box collider each.
function buildSkylineMarks(scene) {
  const paint = (g, r, gg, b) => { const c = new THREE.Color().setRGB(r, gg, b, THREE.SRGBColorSpace); const n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  const clear = (x, z, m) => { for (const [ox, oz] of [[0, 0], [-m, -m], [m, -m], [-m, m], [m, m]]) if (onRoad(x + ox, z + oz, 3) || onRail(x + ox, z + oz, 5) || insideBuilding(x + ox, z + oz, 3) || inContext(x + ox, z + oz, 3)) return false; return true; };
  const find = (cands, m) => cands.find(([x, z]) => clear(x, z, m));
  const solid = (x, z, hx, hy, hz) => G.world.createCollider(G.RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, hy, z).setCollisionGroups(GRP_WORLD));
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, metalness: 0.05 });
  const put = (geo, m, x, z, yaw) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, 0, z); mesh.rotation.y = yaw; mesh.castShadow = true; mesh.receiveShadow = true; scene.add(mesh); return mesh; };
  // ---- water tower: spheroid tank on a ring of braced legs ----
  const ring = [];
  for (let a = 0; a < 16; a++) for (const r of [455, 490, 530, 570]) ring.push([Math.cos(a * 0.3927 + 0.9) * r, Math.sin(a * 0.3927 + 0.9) * r]);
  const wt = find(ring, 8);
  if (wt) {
    const gs = [], H = 31, RT = 7.2;
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * 6.283, bx = Math.cos(a) * 7.4, bz = Math.sin(a) * 7.4, tx = Math.cos(a) * 5.6, tz = Math.sin(a) * 5.6;
      const leg = new THREE.CylinderGeometry(0.28, 0.36, Math.hypot(H, 1.8), 8);
      leg.rotateZ(-Math.atan2(1.8, H)); leg.rotateY(-a); leg.translate((bx + tx) / 2, H / 2, (bz + tz) / 2);
      gs.push(paint(leg, 0.80, 0.80, 0.78));
      // cross bracing to the next leg, at two levels
      const a2 = ((k + 1) / 6) * 6.283;
      for (const [y0, y1] of [[2, 13], [13, 2], [14, 25], [25, 14]]) {
        const f0 = 1 - (y0 / H) * 0.243, f1 = 1 - (y1 / H) * 0.243;
        const p0 = new THREE.Vector3(Math.cos(a) * 7.4 * f0, y0, Math.sin(a) * 7.4 * f0), p1 = new THREE.Vector3(Math.cos(a2) * 7.4 * f1, y1, Math.sin(a2) * 7.4 * f1);
        const rod = new THREE.CylinderGeometry(0.06, 0.06, p0.distanceTo(p1), 5);
        rod.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), p1.clone().sub(p0).normalize()));
        rod.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (p0.z + p1.z) / 2);
        gs.push(paint(rod, 0.62, 0.62, 0.60));
      }
    }
    gs.push(paint(new THREE.CylinderGeometry(0.9, 0.9, H, 12).translate(0, H / 2, 0), 0.78, 0.78, 0.76));           // riser
    gs.push(paint(new THREE.SphereGeometry(RT, 28, 10, 0, 6.283, Math.PI / 2, Math.PI / 2).scale(1, 0.62, 1).translate(0, H + 1.2, 0), 0.86, 0.86, 0.84));   // bowl
    gs.push(paint(new THREE.SphereGeometry(RT, 28, 8, 0, 6.283, 0, Math.PI / 2).scale(1, 0.36, 1).translate(0, H + 6.8, 0), 0.88, 0.88, 0.86));              // roof
    gs.push(paint(new THREE.TorusGeometry(RT + 0.5, 0.12, 5, 32).rotateX(Math.PI / 2).translate(0, H + 1.5, 0), 0.5, 0.5, 0.5));                               // walkway rail
    gs.push(paint(new THREE.CylinderGeometry(RT + 0.6, RT + 0.6, 0.12, 32).translate(0, H + 0.9, 0), 0.6, 0.6, 0.58));
    put(mergeGeometries(gs.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; })), mat, wt[0], wt[1], 0);
    // the lettered band of the tank
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 128;
    const c = cv.getContext('2d'); c.fillStyle = '#dcdcd6'; c.fillRect(0, 0, 1024, 128);
    c.fillStyle = '#1d2b45'; c.font = '700 84px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    for (const x of [256, 768]) c.fillText('ABILENE', x, 68);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    put(new THREE.CylinderGeometry(RT, RT, 5.6, 40, 1, true).translate(0, H + 4.0, 0), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0.05 }), wt[0], wt[1], 0.6);
    solid(wt[0], wt[1], 7.5, 20, 7.5);
    city.context.push([wt[0], wt[1], 9, 9]);
    city.landmarks.waterTower = { x: wt[0], z: wt[1] };
  }
  // ---- grain elevator: a row of concrete silos with a headhouse, set beside the tracks ----
  const along = [];
  for (const r of city.rails) for (let i = 0; i < r.length - 1; i++) {
    const L = Math.hypot(r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]); if (L < 1) continue;
    const ex = (r[i + 1][0] - r[i][0]) / L, ez = (r[i + 1][1] - r[i][1]) / L;
    for (const off of [24, 32, 42, 56, 74]) for (let t = 0; t < L; t += 20) for (const sd of [-1, 1]) {
      const x = r[i][0] + ex * t - ez * sd * off, z = r[i][1] + ez * t + ex * sd * off, d = Math.hypot(x, z);
      if (d < 455 || d > 640) continue;
      // the footprint is long and narrow, lying along the track
      let ok = true;
      for (const u of [-32, -16, 0, 16, 32]) for (const v of [-7, 0, 7]) { const px = x + ex * u - ez * v, pz = z + ez * u + ex * v; if (onRoad(px, pz, 2) || onRail(px, pz, 3) || insideBuilding(px, pz, 3) || inContext(px, pz, 3)) ok = false; }
      if (ok) along.push([x, z, Math.atan2(ex, ez)]);
    }
  }
  const ge = along.find(([x, z]) => !wt || Math.hypot(x - wt[0], z - wt[1]) > 150);
  if (ge) {
    const gs = [], SH = 30, SR = 3.6;
    for (let k = 0; k < 6; k++) for (const row of [-1, 1]) gs.push(paint(new THREE.CylinderGeometry(SR, SR, SH, 20).translate(row * SR * 0.98, SH / 2, (k - 2.5) * SR * 1.98), 0.82, 0.79, 0.72));
    gs.push(paint(new THREE.BoxGeometry(SR * 2.6, 3.4, SR * 12.2).translate(0, SH + 1.7, 0), 0.76, 0.73, 0.67));               // gallery over the silos
    gs.push(paint(new THREE.BoxGeometry(7.5, SH + 13, 8).translate(0, (SH + 13) / 2, -SR * 6.6 - 4), 0.80, 0.77, 0.70));       // headhouse
    gs.push(paint(new THREE.BoxGeometry(5, 5, 6).translate(0, 2.5, SR * 6.4 + 3), 0.70, 0.67, 0.62));
    put(mergeGeometries(gs.map((g) => { const q = g.index ? g.toNonIndexed() : g; q.deleteAttribute('uv'); return q; })), mat, ge[0], ge[1], ge[2]);
    solid(ge[0], ge[1], Math.abs(Math.sin(ge[2])) > 0.7 ? 30 : 8, 17, Math.abs(Math.sin(ge[2])) > 0.7 ? 8 : 30);
    city.context.push([ge[0], ge[1], 34, 34]);
    city.landmarks.elevator = { x: ge[0], z: ge[1] };
  }
}

export function buildCity(scene, map, renderer, onStatus) {
  shopSigns.length = 0;
  prepare(map);
  findIntersections();
  onStatus('Paving streets…');
  buildGround(scene, map, renderer);
  buildRails(scene);
  buildStreetIron(scene);
  buildMarkings(scene);
  onStatus('Raising ' + city.blds.length + ' buildings…');
  buildBuildings(scene);
  buildParks(scene);
  buildContext();
  buildSkylineMarks(scene);
  buildSprawl(scene);
  finishGlass(scene);
  city.parking = map.parking.filter((p) => { const q = polyCentroid(p.pts); return !inPark(q[0], q[1]); });
  city.treesHint = map.trees;
  city.source = map.source;
  G.city = city;
}
