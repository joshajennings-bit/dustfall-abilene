// Full-size pickups. Unlike the cars in cars.js, which are one lofted shell with the face painted on, a truck is
// built from three pieces that share one description of the body: a shell lofted from the tail to just ahead of the
// front wheels, and a modelled nose and tail. The nose and tail are grids wrapped round the plan outline of the
// truck, with every lamp, grille opening, bar and bumper a region of that grid set in or out by its real depth and
// given its own part, so the face has relief and holds up from any angle. No badges, no lettering.
import * as THREE from 'three';
import { curve, sstep, mix, makeSink, emitGrid, finish, addWheel, BODY, GLASS, TRIM } from './cars.js';

// extra parts the vehicle shader knows: headlamp lens, bright metal, grille mesh, tail lamp lens, running-lamp strip
const LAMP = 7, CHROME = 8, GRILLE = 9, TAIL = 10, DRL = 11, REFL = 12;
const EPS = 0.004;          // half the width of the wall of a recess

const lerpPoly = (pts, ia, ib) => (v) => {
  // value ib of a polyline at coordinate ia = v (ia monotonic along the list, either way)
  const n = pts.length, up = pts[n - 1][ia] > pts[0][ia];
  if (up ? v <= pts[0][ia] : v >= pts[0][ia]) return pts[0][ib];
  for (let k = 0; k < n - 1; k++) {
    const a = pts[k], b = pts[k + 1];
    if (up ? v <= b[ia] : v >= b[ia]) { const d = b[ia] - a[ia]; return Math.abs(d) < 1e-9 ? b[ib] : mix(a[ib], b[ib], (v - a[ia]) / d); }
  }
  return pts[n - 1][ib];
};
const fnOf = (v) => (typeof v === 'function' ? v : () => v);
// piecewise-linear function through [x, y] points
const pl = (pts) => lerpPoly(pts, 0, 1);

// ---- small solid pieces ------------------------------------------------------------------------
function addBox(S, cx, cy, cz, hx, hy, hz, part) {
  const F = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const n of F) {
    const u = n[0] ? [0, 1, 0] : [1, 0, 0], v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
    const base = S.pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      S.pos.push(cx + (n[0] + u[0] * a + v[0] * b) * hx, cy + (n[1] + u[1] * a + v[1] * b) * hy, cz + (n[2] + u[2] * a + v[2] * b) * hz);
      S.nrm.push(n[0], n[1], n[2]); S.part.push(part); S.wh.push(0, 0);
    }
    S.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
}
// a rounded block (a sphere squared off); `partOf(nx, ny, nz)` may pick the part by which way a face looks
function addBlob(S, cx, cy, cz, hx, hy, hz, part, seg, pw, partOf) {
  const g = new THREE.SphereGeometry(1, seg || 8, Math.max(4, (seg || 8) - 2)).toNonIndexed();
  const p = g.attributes.position, sq = (v) => Math.sign(v) * Math.pow(Math.abs(v), pw || 0.5);
  for (let k = 0; k < p.count; k++) p.setXYZ(k, cx + sq(p.getX(k)) * hx, cy + sq(p.getY(k)) * hy, cz + sq(p.getZ(k)) * hz);
  g.computeVertexNormals();
  const n = g.attributes.normal;
  for (let k = 0; k < p.count; k += 3) {
    const fx = n.getX(k) + n.getX(k + 1) + n.getX(k + 2), fy = n.getY(k) + n.getY(k + 1) + n.getY(k + 2), fz = n.getZ(k) + n.getZ(k + 1) + n.getZ(k + 2);
    const l = Math.hypot(fx, fy, fz) || 1, pt = partOf ? partOf(fx / l, fy / l, fz / l) : part, base = S.pos.length / 3;
    for (let q = 0; q < 3; q++) {
      // smooth on a rounded block, but each face keeps its own part
      const vx = p.getX(k + q) - cx, vy = p.getY(k + q) - cy, vz = p.getZ(k + q) - cz;
      const ex = 2 / (pw || 0.5) - 1;
      const sx = Math.sign(vx) * Math.pow(Math.abs(vx / hx), ex) / hx, sy = Math.sign(vy) * Math.pow(Math.abs(vy / hy), ex) / hy, sz = Math.sign(vz) * Math.pow(Math.abs(vz / hz), ex) / hz;
      const sl = Math.hypot(sx, sy, sz) || 1;
      S.pos.push(p.getX(k + q), p.getY(k + q), p.getZ(k + q)); S.nrm.push(sx / sl, sy / sl, sz / sl); S.part.push(pt); S.wh.push(0, 0);
    }
    S.idx.push(base, base + 1, base + 2);
  }
  g.dispose();
}

// ---- the plan outline of one end ---------------------------------------------------------------
// Half the outline seen from above, from the centreline round the corner and back along the flank to where the
// shell takes over: a bowed front, a quarter-ellipse corner, a straight flank. Everything is measured by distance
// `e` behind the tip, and looked up by arc length `s` from the centreline.
function makeContour(W, r, rz, bow, len) {
  const xf = W - r, pts = [];
  for (let k = 0; k <= 16; k++) { const x = (xf * k) / 16; pts.push([x, bow * (x / xf) * (x / xf)]); }
  for (let k = 1; k <= 20; k++) { const t = (k / 20) * Math.PI / 2; pts.push([xf + r * Math.sin(t), bow + rz * (1 - Math.cos(t))]); }
  const e0 = bow + rz;
  for (let k = 1; k <= 4; k++) pts.push([W, mix(e0, len, k / 4)]);
  const s = [0];
  for (let k = 1; k < pts.length; k++) s.push(s[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  const at = (sv) => {
    const a = Math.min(Math.max(sv, 0), s[s.length - 1]);
    let k = 0;
    while (k < s.length - 2 && a > s[k + 1]) k++;
    const t = (a - s[k]) / (s[k + 1] - s[k]), p = pts[k], q = pts[k + 1];
    // normal from a wider chord so it turns smoothly through the corner
    const k0 = Math.max(k - 1, 0), k1 = Math.min(k + 2, pts.length - 1);
    const tx = pts[k1][0] - pts[k0][0], te = pts[k1][1] - pts[k0][1], tl = Math.hypot(tx, te) || 1;
    return { x: mix(p[0], q[0], t), e: mix(p[1], q[1], t), nx: te / tl, ne: -tx / tl };
  };
  return { at, S: s[s.length - 1], sCorner0: s[16], sCorner1: s[36] };
}

// ---- nose and tail -----------------------------------------------------------------------------
// o: tip (z of the outline at the centreline), dir (+1 nose, -1 tail), len, W, r, rz, bow, prof(y) (how far the
// face stands forward at each height), feats (regions: y0, y1, s0, s1, d, part), yBot(s), yTop(x, z), sideX(y)
// (half-width of the shell where it joins), snap (the shell's half ring there), rows(c) (the rows above the face:
// over the bonnet, or over the tailgate and down into the bed) and their parts.
function addClip(S, o, far) {
  const C = makeContour(o.W, o.r, o.rz, o.bow, o.len);
  const zOf = (e) => (o.dir > 0 ? o.tip - e : o.tip + e), zJoin = zOf(o.len);
  // the light version leaves out what cannot be seen from far off, and shows a lamp as one bright patch
  const F = o.feats.filter((f) => !far || !(f.fine || f.part === DRL || f.part === REFL))
    .map((f) => ({ ...f, part: far && f.part === LAMP ? REFL : f.part, s0f: fnOf(f.s0 || 0), s1f: fnOf(f.s1 === undefined ? 99 : f.s1 === 'end' ? C.S - 0.03 : f.s1) }))
    .map((f) => (f.s1 === 'end' ? { ...f, s1: C.S - 0.03 } : f));
  const feat = (s, y) => {
    const a = Math.abs(s);
    let d = 0, part = BODY;
    for (const f of F) {
      if (y < f.y0 || y > f.y1) continue;
      if (a < f.s0f(y) || a > f.s1f(y)) continue;
      d = f.d || 0; part = f.part === undefined ? BODY : f.part;
    }
    return [d, part];
  };
  // stations: a pair either side of every hard edge, one on a soft edge, then enough between for the curves
  const cols = [], rows = [];
  const station = (list, v, hard) => {
    if (typeof v === 'function') { if (hard && !far) { list.push({ f: (y) => v(y) - EPS, hard: 1 }, { f: (y) => v(y) + EPS, hard: 1 }); } else list.push({ f: v, hard: 0 }); return; }
    if (hard && !far) list.push({ v: v - EPS, hard: 1 }, { v: v + EPS, hard: 1 }); else list.push({ v, hard: 0 });
  };
  const yLo = o.yMin, yHi = o.yMax;
  for (const f of F) {
    const hard = !f.soft;
    if (f.s0 !== undefined && (typeof f.s0 === 'function' || f.s0 > 0.01)) station(cols, f.s0, hard);
    if (f.s1 !== undefined && (typeof f.s1 === 'function' || f.s1 < C.S - 0.01)) station(cols, f.s1, hard);
    if (f.y0 > yLo + 0.01) station(rows, f.y0, hard && !f.softY);
    if (f.y1 < yHi - 0.01) station(rows, f.y1, hard && !f.softY);
  }
  const yMid = (yLo + yHi) / 2, val = (c, y) => (c.f ? c.f(y) : c.v);
  const tidy = (list, fill, lo, hi) => {
    // drop repeats; a soft station gives way to anything close by
    for (const c of list) c.k = val(c, yMid);
    list.sort((a, b) => a.k - b.k);
    const out = [];
    for (const c of list) {
      if (c.k < lo - 1e-6 || c.k > hi + 1e-6) continue;
      const last = out[out.length - 1];
      if (last && c.k - last.k < 1e-4) { if (c.hard && !last.hard) out[out.length - 1] = c; continue; }
      if (last && !c.hard && c.k - last.k < 0.014) continue;
      if (last && c.hard && !last.hard && c.k - last.k < 0.014 && !last.keep) out.pop();
      out.push(c);
    }
    for (const v of fill) if (!out.some((c) => Math.abs(c.k - v) < (far ? 0.05 : 0.03))) out.push({ v, k: v, hard: 0, keep: 1 });
    out.sort((a, b) => a.k - b.k);
    return out;
  };
  const cFill = [0, C.S];
  if (!far) for (let s = o.fill || 0.2; s < C.sCorner0 - 0.05; s += o.fill || 0.2) cFill.push(s);
  for (let k = 0, n = far ? (o.cornerN ? 2 : 3) : o.cornerN || 7; k <= n; k++) cFill.push(mix(C.sCorner0, C.sCorner1, k / n));
  if (!far) cFill.push(mix(C.sCorner1, C.S, 0.5));
  const colH = tidy(cols, cFill, 0, C.S);
  const rFill = [yLo, yHi, ...(far ? [] : o.yRows || [])];
  if (!far) for (let y = yLo + 0.22; y < yHi - 0.1; y += 0.22) rFill.push(y);
  const rowF = tidy(rows, rFill, yLo, yHi);

  // one grid point: contour position at s, pushed out along the outline's normal by d, at height y
  const yTopS = (s) => { const c = C.at(Math.abs(s)); return o.yTop(c.x, zOf(c.e)); };
  const place = (s, y, d) => {
    const a = Math.abs(s), c = C.at(a), k = o.sideX(y) / o.W;
    const dd = d + o.prof(y) * c.ne * c.ne;
    return new THREE.Vector3(Math.sign(s || 1) * (c.x * k + c.nx * dd), y, zOf(c.e + c.ne * dd));
  };
  const P = [], meta = [];           // meta[i][j] = [s, y] for the face rows
  const colsAt = (y) => {
    const h = colH.map((c) => Math.min(Math.max(val(c, y), 0), C.S)).sort((a, b) => a - b);
    const all = [];
    for (let k = h.length - 1; k >= 1; k--) all.push(-h[k]);
    for (const v of h) all.push(v);
    return all;
  };
  // underside
  {
    const sv = colsAt(yLo), row = [], mrow = [];
    for (const s of sv) { const y = o.yBot(Math.abs(s)); row.push(place(s, y - 0.005, -0.22)); mrow.push([s, y]); }
    P.push(row); meta.push(mrow);
  }
  for (const r of rowF) {
    const sv = colsAt(r.k), row = [], mrow = [];
    for (const s of sv) {
      const y = Math.min(Math.max(val(r, yMid), o.yBot(Math.abs(s))), yTopS(s) - o.lipDrop);
      row.push(place(s, y, feat(s, y)[0])); mrow.push([s, y]);
    }
    P.push(row); meta.push(mrow);
  }
  const nFace = P.length;
  // the rows above the face
  const svTop = colsAt(yHi), extra = [];
  for (const s of svTop) {
    const a = Math.abs(s), c = C.at(a), yT = yTopS(s), [dT] = feat(s, yT - o.lipDrop);
    extra.push(o.rows({ s, sign: Math.sign(s || 1), c, yT, dT, place, zOf, zJoin, k: o.sideX(yT) / o.W, far }));
  }
  const nExtra = extra[0].length;
  for (let k = 0; k < nExtra; k++) P.push(extra.map((e) => e[k]));
  // the last column each side lands exactly on the shell's ring
  if (o.snap) {
    const nj = P[0].length;
    for (const row of P) for (const j of [0, nj - 1]) {
      const p = row[j], sg = j === 0 ? -1 : 1;
      let best = null, bd = 1e9;
      for (let k = 0; k < o.snap.length - 1; k++) {
        const a = o.snap[k], b = o.snap[k + 1], ux = b[0] - a[0], uy = b[1] - a[1], ll = ux * ux + uy * uy || 1e-9;
        const t = Math.min(Math.max(((p.x * sg - a[0]) * ux + (p.y - a[1]) * uy) / ll, 0), 1), qx = a[0] + ux * t, qy = a[1] + uy * t;
        const dd = (qx - p.x * sg) * (qx - p.x * sg) + (qy - p.y) * (qy - p.y);
        if (dd < bd) { bd = dd; best = [qx, qy]; }
      }
      p.set(best[0] * sg, best[1], zJoin);
    }
  }
  // parts: the face by region (a wall takes the part of whichever side stands prouder), the rest as given
  const ni = P.length, nj = P[0].length, parts = [], groups = [];
  for (let i = 0; i < ni - 1; i++) {
    const pr = [], gr = [];
    for (let j = 0; j < nj - 1; j++) {
      if (i === 0) { pr.push(TRIM); gr.push(0); continue; }
      if (i >= nFace - 1) { pr.push(o.rowParts[i - (nFace - 1)]); gr.push(o.rowGroups ? o.rowGroups[i - (nFace - 1)] : 0); continue; }
      const q = [meta[i][j], meta[i][j + 1], meta[i + 1][j + 1], meta[i + 1][j]];
      const cs = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
      let [d, part] = feat(cs, cy);
      for (const c of q) { const [d2, p2] = feat(mix(c[0], cs, 0.25), mix(c[1], cy, 0.25)); if (d2 > d + 1e-4) { d = d2; part = p2; } }
      pr.push(part);
      // walls keep their own normals: a step across the quad sideways, or up it
      const dq = q.map((c) => feat(c[0], c[1])[0]);
      const stepS = Math.abs(dq[1] - dq[0]) + Math.abs(dq[2] - dq[3]) > 1e-4, stepY = Math.abs(dq[3] - dq[0]) + Math.abs(dq[2] - dq[1]) > 1e-4;
      const nS = Math.abs(q[1][0] - q[0][0]) < EPS * 3.2 && stepS, nY = Math.abs(q[3][1] - q[0][1]) < EPS * 3.2 && stepY;
      gr.push(nS && nY ? 3 : nS ? 1 : nY ? 2 : 0);
    }
    parts.push(pr); groups.push(gr);
  }
  // which way round: a quad in the middle of the face must look outward
  const im = Math.floor(nFace / 2), jm = Math.floor(nj / 2);
  const a = new THREE.Vector3().subVectors(P[im + 1][jm], P[im][jm]), b = new THREE.Vector3().subVectors(P[im + 1][jm + 1], P[im][jm]);
  const flip = a.cross(b).z * o.dir < 0;
  emitGrid(S, P, false, (i, j) => parts[i][j], null, null, flip, (i, j) => groups[i][j]);
}

// ---- the truck ---------------------------------------------------------------------------------
const SPLIT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0];
const NONE = SPLIT.map(() => 0);

function truckGeo(T, far) {
  const S = makeSink();
  const top = curve(T.top), belt = curve(T.belt);
  const A = T.arch, y0 = T.clear, bedY = T.bed[2];
  const zJ = T.wheels[1] + A.rz + 0.035, zK = T.zrBody + T.tail.len;
  const cowl = T.windshield[1];
  const archAt = (z) => {
    let ya = y0, k = 0;
    for (const zw of T.wheels) {
      const u = Math.abs(z - zw) / A.rz;
      if (u < 1) { k = Math.pow(1 - Math.pow(u, A.n), 1 / A.n); ya = y0 + (A.top - y0) * k; }
    }
    return [ya, k];
  };
  // the swelling round each arch, gone by the time the tail takes over so the two meet in one plane
  const blister = (z) => { let f = 0; for (const zw of T.wheels) f = Math.max(f, sstep(A.rz + A.reach, A.rz * 0.72, Math.abs(z - zw))); return f * sstep(zK + 0.01, zK + 0.20, z); };
  const inSeam = (z) => Math.abs(z - T.seam) < 0.011;

  // the half ring at z, from the middle of the floor up the flank and over to the middle of the roof
  const ring = (z, groove) => {
    const bed = z < T.bed[1];
    const yt = top(z), yb = bed ? yt - 0.012 : Math.min(belt(z), yt - 0.03);
    const [ya, ak] = archAt(z), bl = blister(z) * A.flare;
    const W = T.w + (T.plan ? T.plan(z) : 0) - (groove ? 0.02 : 0);
    const inA = Math.min(1, ak * 5);
    const cap = yb - 0.05;
    const y4 = Math.min(Math.max(y0 + T.rocker, ya + 0.032), cap - 0.20), y5 = Math.min(Math.max(T.side[0], ya + 0.06), cap - 0.14);
    const y6 = Math.min(Math.max(T.side[1], ya + 0.16), cap - 0.08), y7 = Math.min(Math.max(yb - T.side[2], ya + 0.22), cap - 0.03), y8 = yb - T.roll * 0.9;
    const sc = T.sec ? T.sec(z) : [0, 0, 0, 0];
    const lip = A.lip * sstep(0, 0.12, ak);
    const tuck = T.tuck * (1 - inA);
    const xb = W - T.roll;
    const wi = ak > 0 ? Math.min(T.track - T.ww / 2 - 0.06, W - 0.14) : W * 0.82;
    const pts = [
      [0, y0 + 0.03], [wi, y0], [wi, ya],
      [W - tuck + bl + lip, ya], [W - tuck * 0.3 + bl + lip, y4], [W + bl * 0.9 + sc[0], y5], [W + bl * 0.5 + sc[1], y6], [W + bl * 0.12 + sc[2] - 0.002, y7], [W - 0.004 + sc[3], y8],
      [xb, yb],
    ];
    if (bed) {
      pts.push([xb - 0.006, yt - 0.003], [xb - 0.03, yt], [xb - 0.085, yt], [xb - 0.089, yt - 0.02], [xb - 0.095, bedY + 0.03], [xb - 0.115, bedY], [0, bedY]);
    } else {
      const g = sstep(0.03, 0.30, yt - yb);
      const E = [mix(xb - 0.10, Math.min(T.roofW, xb - 0.10), g), yt - 0.026 * g - 0.012];
      const L = (t) => [mix(xb, E[0], t), mix(yb, E[1], t)];
      const dm = T.dome.h * sstep(cowl - 0.02, cowl + 0.16, z);
      pts.push(L(0.10), L(0.86), E, [E[0] * 0.92, yt - 0.006 * g - 0.003], [E[0] * T.dome.f2, yt + 0.004 * g], [E[0] * T.dome.f3, yt + dm + 0.008 * g], [0, yt + dm + 0.014 * g + (T.dome.crown || 0) * (1 - g)]);
    }
    return pts;
  };
  const sideXAt = (z) => { const r = ring(z).slice(3, 10); return lerpPoly(r, 1, 0); };
  const ringYs = (z) => { const r = ring(z); return [r[4][1], r[5][1], r[6][1], r[7][1], r[8][1], (r[8][1] + r[9][1]) / 2]; };
  const topYAt = (z) => { const r = ring(z).slice(9); return lerpPoly(r, 0, 1); };

  // stations along the shell
  const need = [];
  const add = (z, must) => need.push([z, must ? 1 : 0]);
  add(zK, 1); add(zJ, 1);
  for (const p of T.top) add(p[0], p[2]);
  for (const zw of T.wheels) for (const u of far ? [1.02, 1, 0.9, 0.5, 0] : [1.03, 1, 0.996, 0.98, 0.95, 0.90, 0.82, 0.70, 0.52, 0.28, 0]) { add(zw + u * A.rz, u >= 0.99); if (u > 0) add(zw - u * A.rz, u >= 0.99); }
  if (!far) for (const zw of T.wheels) { add(zw + A.rz + A.reach * 0.5); add(zw - A.rz - A.reach * 0.5); }
  for (const z of [...T.windshield, ...T.rearGlass, ...T.sideGlass]) add(z, 1);
  for (const p of T.pillars) { add(p - 0.045, 1); add(p + 0.045, 1); }
  add(T.bed[1] - 0.004, 1); add(T.bed[1] + 0.004, 1);
  if (!far) for (const k of [-0.016, -0.011, 0.011, 0.016]) add(T.seam + k, 1);
  need.sort((a, b) => a[0] - b[0]);
  const kept = [], gap = far ? 0.10 : 0.04;
  for (const q of need) {
    if (q[0] < zK - 1e-6 || q[0] > zJ + 1e-6) continue;
    const last = kept[kept.length - 1];
    if (!last || q[0] - last[0] > gap) kept.push(q);
    else if (q[1] && !last[1]) kept[kept.length - 1] = q;
    else if (q[1] && last[1] && q[0] - last[0] > 0.003) kept.push(q);
  }
  const zs = kept.map((q) => q[0]);
  if (!far) for (let z = zK + 0.24; z < zJ - 0.12; z += 0.24) if (!zs.some((q) => Math.abs(q - z) < 0.14)) zs.push(z);
  zs.sort((a, b) => a - b);

  const split = far ? NONE : SPLIT, lab = [];
  for (let k = 0; k < 16; k++) { if (split[k]) lab.push(k); lab.push(k); }
  const m = lab.length;
  // one more ring past each end, a few millimetres inside the nose and tail, so no light shows through the joins
  zs.unshift(zK - 0.025); zs.push(zJ + 0.025);
  const rings = zs.map((z) => {
    const out = z < zK - 1e-6 || z > zJ + 1e-6;
    const c = ring(Math.min(Math.max(z, zK), zJ), !far && inSeam(z)).map((q) => (out ? [q[0] * 0.995, 1 + (q[1] - 1) * 0.995] : q)), h = [];
    for (let k = 0; k < c.length - 1; k++) {
      h.push(c[k]);
      if (split[k]) {
        const p0 = c[Math.max(k - 1, 0)], p1 = c[k], p2 = c[k + 1], p3 = c[Math.min(k + 2, c.length - 1)];
        h.push([(-p0[0] + 9 * p1[0] + 9 * p2[0] - p3[0]) / 16, (-p0[1] + 9 * p1[1] + 9 * p2[1] - p3[1]) / 16]);
      }
    }
    h.push(c[c.length - 1]);
    return h;
  });
  const P = rings.map((h, i) => {
    const row = [];
    for (let j = 0; j <= m; j++) row.push(new THREE.Vector3(h[j][0], h[j][1], zs[i]));
    for (let j = m - 1; j >= 1; j--) row.push(new THREE.Vector3(-h[j][0], h[j][1], zs[i]));
    return row;
  });
  const within = (r, z) => z > r[0] && z < r[1];
  const partOf = (i, j) => {
    const zm = (zs[i] + zs[i + 1]) / 2, l = lab[j < m ? j : 2 * m - 1 - j];
    if (l <= 2) return TRIM;
    if (!far && Math.abs(zm - T.seam) < 0.012 && l <= 8) return TRIM;
    if (l === 3) return T.cladding ? TRIM : BODY;
    if (l <= 8) return BODY;
    if (zm < T.bed[1] + 0.003) return l >= 11 ? TRIM : BODY;
    const sideZone = within(T.sideGlass, zm), pillar = T.pillars.some((p) => Math.abs(zm - p) < 0.045);
    if (l === 9) return sideZone ? TRIM : BODY;
    if (l === 10) return sideZone ? (pillar ? TRIM : GLASS) : BODY;
    if (l === 11) return sideZone && T.blackFrame ? TRIM : BODY;
    if (l === 12) return BODY;
    return within(T.windshield, zm) || within(T.rearGlass, zm) ? GLASS : BODY;
  };
  emitGrid(S, P, true, partOf, null, null, true);

  // ---- nose: face, bonnet lip and the bonnet as far back as the shell
  const N = T.nose, sxJ = sideXAt(zJ);
  addClip(S, {
    tip: T.zfBody, dir: 1, len: T.zfBody - zJ, W: T.w, r: N.r, rz: N.rz, bow: N.bow, prof: N.prof ? pl(N.prof) : () => 0,
    feats: N.feats, yMin: N.yMin, yMax: N.yMax, yBot: N.yBot, lipDrop: 0.03,
    yTop: (x, z) => topYAt(Math.max(z, zJ))(Math.abs(x)),
    sideX: (y) => sxJ(y), snap: ring(zJ), yRows: ringYs(zJ),
    rows: ({ s, sign, c, yT, dT, place, zOf, k, far: fr }) => {
      const out = [];
      if (!fr) out.push(place(s, yT - 0.008, dT - 0.012));
      // the lip: 4 cm inside the outline, on the bonnet surface, then straight back to the shell
      const dd = dT - 0.045 + (N.prof ? pl(N.prof)(yT) : 0) * c.ne * c.ne;
      const x = sign * (c.x * k + c.nx * dd), z = Math.max(zOf(c.e + c.ne * dd), zJ);
      for (const t of fr ? [0, 0.5, 1] : [0, 0.12, 0.35, 0.68, 1]) { const zz = mix(z, zJ, t); out.push(new THREE.Vector3(x, topYAt(zz)(Math.abs(x)), zz)); }
      return out;
    },
    rowParts: far ? [BODY, BODY, BODY, BODY] : [BODY, BODY, BODY, BODY, BODY, BODY, BODY],
  }, far);

  // ---- tail: tailgate, lamps, bumper, and over the top of the gate down into the bed
  const Q = T.tail, sxK = sideXAt(zK), railY = top(zK);
  addClip(S, {
    tip: T.zrBody, dir: -1, len: Q.len, W: T.w, r: Q.r, rz: Q.rz, bow: Q.bow, prof: Q.prof ? pl(Q.prof) : () => 0,
    feats: Q.feats, yMin: Q.yMin, yMax: railY, yBot: Q.yBot, lipDrop: 0.012, cornerN: 3, fill: 0.45,
    yTop: () => railY,
    sideX: (y) => sxK(y), snap: ring(zK), yRows: ringYs(zK),
    rows: ({ s, yT, dT, place, zJoin }) => {
      const a = place(s, yT, dT - 0.012), b = place(s, yT, -0.075), c2 = place(s, bedY + 0.03, -0.085), d = place(s, bedY, -0.10);
      return [a, b, c2, d, new THREE.Vector3(d.x, bedY, zJoin)];
    },
    rowParts: [BODY, TRIM, TRIM, TRIM, TRIM], rowGroups: [0, 0, 3, 3, 4],
  }, far);

  // ---- wheels
  for (const zw of T.wheels) for (const sx of [-1, 1]) addWheel(S, T.wr, T.ww, sx * T.track, T.wr, zw, sx, far ? 10 : 22, 0.34);

  // ---- door mirrors: an arm and an upright head, dark glass on the back
  {
    const mz = cowl - 0.20, my = belt(mz) + 0.115, hx = far ? 0.10 : 0.105;
    for (const sx of [-1, 1]) {
      const x = sx * (T.w + 0.135);
      if (!far) addBox(S, sx * (T.w + 0.005), my - 0.06, mz + 0.01, 0.06, 0.03, 0.045, TRIM);
      addBlob(S, x, my + 0.01, mz, hx, 0.135, 0.05, T.mirror, far ? 5 : 8, 0.3, (nx, ny, nz) => (nz < -0.75 ? CHROME : T.mirror));
    }
  }
  if (!far) {
    // door handles, the third brake lamp over the back window, side steps
    const hy = belt(T.doors[1] + 0.2) - 0.105;
    for (const sx of [-1, 1]) {
      for (const dz of [T.doors[1], T.doors[2]]) addBlob(S, sx * (T.w - 0.004), hy, dz + 0.18, 0.022, 0.022, 0.10, T.handle, 6, 0.6);
      if (T.steps) addBlob(S, sx * (T.w + 0.045), y0 - 0.035, (T.steps[0] + T.steps[1]) / 2, 0.085, 0.028, (T.steps[1] - T.steps[0]) / 2, T.steps[2] === undefined ? TRIM : T.steps[2], 6, 0.35);
    }
    addBox(S, 0, top(T.rearGlass[1] + 0.02) - 0.035, T.rearGlass[1] - 0.012, 0.16, 0.014, 0.012, TAIL);
    if (T.vent) for (const sx of [-1, 1]) addBox(S, sx * (T.w + 0.001), T.vent[1], T.vent[0], 0.004, 0.03, 0.085, T.vent[2]);
  }

  const lampY = T.lampY, tailY = T.tailY;
  return finish(S, { A: [T.zf, T.zr, lampY, tailY], B: [T.w, T.doors[0], T.doors[1], T.doors[2]], C: [T.kind, y0, 0, belt(0.3)], D: [T.wheels[1], T.wheels[0], A.rz, -99] });
}

// ---- the models --------------------------------------------------------------------------------
// Sizes are the makers' published ones for a four-door cab with the short bed on four-wheel drive: overall length,
// width, height, wheelbase, track, tyre. Heights of the bonnet, belt and bed rails, the arch openings and the layout
// of each face follow the current trucks. s runs sideways across the face and on round the corner (the corner
// begins about 0.8 m out and is done by about 1.15), y is height above the road, d is depth: minus is set back.

// 5.89 x 2.03 x 1.96 m on a 3.68 m wheelbase. Bracket-shaped running lamps round stacked headlamps, a wide bright
// grille with two heavy bars, a bright bumper, a domed bonnet, a glass line that steps down at the front doors.
export function pickupGeo(far) {
  const gs = pl([[0.905, 0.52], [0.975, 0.595], [1.31, 0.595]]);       // grille opening, lower corners cut off
  return truckGeo({
    kind: 1, zr: -2.945, zf: 2.945, zrBody: -2.855, zfBody: 2.875, w: 1.0, clear: 0.43, roofW: 0.86, roll: 0.035, tuck: 0.03, rocker: 0.13,
    top: [[-2.855, 1.42], [-1.18, 1.42, 1], [-1.172, 1.50, 1], [-1.142, 1.84, 1], [-1.13, 1.905, 1], [-0.60, 1.955], [0.10, 1.96], [0.56, 1.925], [1.27, 1.435], [1.50, 1.425], [2.30, 1.40], [2.875, 1.375]],
    belt: [[-2.855, 1.40], [-1.12, 1.40], [0.30, 1.40], [0.52, 1.35], [1.10, 1.35], [1.27, 1.39], [1.50, 1.385], [2.875, 1.335]],
    side: [0.80, 1.02, 0.15],
    wheels: [-1.75, 1.93], wr: 0.415, ww: 0.285, track: 0.862,
    arch: { n: 2.9, rz: 0.505, top: 0.955, lip: 0.022, flare: 0.022, reach: 0.26 },
    windshield: [0.60, 1.25], rearGlass: [-1.172, -1.142], sideGlass: [-0.98, 1.10], pillars: [0.02],
    doors: [1.19, 0.02, -1.02], bed: [-2.855, -1.176, 0.90], seam: -1.196,
    dome: { f2: 0.74, f3: 0.64, h: 0.026 },
    cladding: false, blackFrame: true, mirror: BODY, handle: BODY, steps: [-1.0, 1.15], vent: [1.305, 1.25, TRIM],
    lampY: 1.385, tailY: 1.21,
    nose: {
      r: 0.20, rz: 0.26, bow: 0.05, yMin: 0.40, yMax: 1.40,
      prof: [[0.40, -0.06], [0.57, -0.02], [0.90, 0], [1.37, -0.022]],
      yBot: (s) => (s < 0.74 ? 0.40 : s < 0.80 ? mix(0.40, 0.46, (s - 0.74) / 0.06) : 0.46),
      feats: [
        { y0: 0, y1: 0.565, s0: 0, d: -0.02, part: TRIM },                                  // valance and air dam
        { y0: 0.565, y1: 0.885, s0: 0, s1: 'end', d: 0.07, part: CHROME },                  // bumper
        { y0: 0.635, y1: 0.775, s0: 0, s1: 0.40, d: 0.025, part: GRILLE },                  // intake in the bumper
        { y0: 0.665, y1: 0.765, s0: 0.64, s1: 0.86, d: 0.05, part: LAMP },                  // fog lamps
        { y0: 0.685, y1: 0.745, s0: 0.67, s1: 0.83, d: 0.05, part: REFL, soft: 1 },
        { y0: 0.885, y1: 1.325, s0: 0, s1: 0.625, d: 0.006, part: CHROME },                 // grille surround
        { y0: 0.905, y1: 1.305, s0: 0, s1: gs, d: -0.045, part: GRILLE },                   // the opening
        { y0: 0.995, y1: 1.050, s0: 0, s1: gs, d: -0.004, part: CHROME },                   // two bars
        { y0: 1.160, y1: 1.215, s0: 0, s1: gs, d: -0.004, part: CHROME },
        { y0: 0.93, y1: 1.315, s0: 0.625, s1: 1.15, d: -0.004, part: LAMP, soft: 1 },       // headlamp
        { y0: 1.272, y1: 1.315, s0: 0.66, s1: 1.01, d: -0.004, part: DRL, soft: 1 },        // running lamp: top
        { y0: 0.93, y1: 1.315, s0: 0.965, s1: 1.01, d: -0.004, part: DRL, soft: 1 },        // outer stroke
        { y0: 0.93, y1: 0.973, s0: 0.66, s1: 1.01, d: -0.004, part: DRL, soft: 1 },         // bottom
        { y0: 1.005, y1: 1.115, s0: 0.70, s1: 0.925, d: -0.004, part: REFL, soft: 1 },      // two stacked lamps
        { y0: 1.135, y1: 1.245, s0: 0.70, s1: 0.925, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.325, y1: 9, s0: 0, d: 0.012, part: BODY },                                  // leading edge of the bonnet
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.52 : 0.43),
      feats: [
        { y0: 0, y1: 0.80, s0: 0, s1: 1.20, d: 0.09, part: CHROME },                        // step bumper
        { y0: 0.765, y1: 0.80, s0: 0, s1: 0.56, d: 0.09, part: TRIM, soft: 1, fine: 1 },             // its step pad
        { y0: 0.58, y1: 0.70, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },                       // plate recess
        { y0: 0.80, y1: 0.865, s0: 0, s1: 1.06, d: -0.05, part: TRIM },                     // gap under the gate
        { y0: 0.865, y1: 9, s0: 0.80, s1: 0.812, d: -0.014, part: TRIM, fine: 1 },                   // gate shut line
        { y0: 0.975, y1: 1.30, s0: 0, s1: 0.67, d: -0.012, part: BODY },                    // pressed panel, and one inside it
        { y0: 1.045, y1: 1.23, s0: 0, s1: 0.52, d: -0.024, part: BODY },
        { y0: 1.315, y1: 1.365, s0: 0, s1: 0.10, d: -0.014, part: TRIM, fine: 1 },                   // handle
        { y0: 1.02, y1: 1.395, s0: 0.83, s1: 1.14, d: 0.006, part: TAIL },                  // tail lamps: a red bracket
        { y0: 1.10, y1: 1.315, s0: 0.83, s1: 0.945, d: 0.006, part: LAMP, soft: 1 },
        { y0: 1.165, y1: 1.25, s0: 0.85, s1: 0.925, d: 0.006, part: REFL, soft: 1 },
        { y0: 1.385, y1: 9, s0: 0, s1: 0.80, d: 0.014, part: BODY },                        // lip along the top of the gate
      ],
    },
  }, far);
}
// 5.89 x 2.06 x 1.92 m on a 3.75 m wheelbase. A tall square nose that is nearly all black grille, one bar in the body
// colour across it joining slim lamps, running lamps that turn down at the outer ends, squared-off wheel arches, a
// glass line that kicks up at the back doors, and steps let into the corners of the rear bumper.
export function pickupSGeo(far) {
  return truckGeo({
    kind: 6, zr: -2.945, zf: 2.945, zrBody: -2.855, zfBody: 2.885, w: 1.015, clear: 0.43, roofW: 0.88, roll: 0.03, tuck: 0.025, rocker: 0.13,
    top: [[-2.855, 1.44], [-1.21, 1.44, 1], [-1.202, 1.52, 1], [-1.172, 1.82, 1], [-1.16, 1.875, 1], [-0.60, 1.915], [0.15, 1.92], [0.62, 1.885], [1.31, 1.475], [1.55, 1.47], [2.35, 1.46], [2.885, 1.445]],
    belt: [[-2.855, 1.42], [-1.215, 1.428], [-1.16, 1.465], [-0.82, 1.47], [-0.55, 1.425], [1.15, 1.42], [1.31, 1.44], [1.55, 1.435], [2.885, 1.41]],
    side: [0.82, 1.04, 0.17], sec: () => [0, 0.004, 0.010, -0.008],
    wheels: [-1.78, 1.97], wr: 0.42, ww: 0.285, track: 0.875,
    arch: { n: 4.6, rz: 0.52, top: 0.955, lip: 0.02, flare: 0.028, reach: 0.30 },
    windshield: [0.66, 1.29], rearGlass: [-1.202, -1.172], sideGlass: [-1.02, 1.13], pillars: [0.04],
    doors: [1.22, 0.04, -1.05], bed: [-2.855, -1.206, 0.92], seam: -1.226,
    dome: { f2: 0.60, f3: 0.48, h: 0.032 },
    cladding: false, blackFrame: true, mirror: TRIM, handle: BODY,
    lampY: 1.455, tailY: 1.205,
    nose: {
      r: 0.16, rz: 0.20, bow: 0.04, yMin: 0.40, yMax: 1.48,
      prof: [[0.40, -0.05], [0.52, -0.01], [0.745, 0], [1.44, -0.012]],
      yBot: (s) => (s < 0.9 ? 0.40 : 0.47),
      feats: [
        { y0: 0, y1: 0.475, s0: 0, d: -0.02, part: TRIM },
        { y0: 0.475, y1: 0.745, s0: 0, s1: 'end', d: 0.065, part: BODY },                   // bumper, painted
        { y0: 0.525, y1: 0.695, s0: 0, s1: 0.50, d: 0.02, part: GRILLE },                   // lower intake
        { y0: 0.555, y1: 0.655, s0: 0.68, s1: 0.88, d: 0.045, part: LAMP },                 // fog lamps
        { y0: 0.575, y1: 0.635, s0: 0.705, s1: 0.855, d: 0.045, part: REFL, soft: 1 },
        { y0: 0.745, y1: 1.41, s0: 0, s1: 0.69, d: 0.004, part: TRIM },                     // grille surround
        { y0: 0.765, y1: 1.39, s0: 0, s1: 0.665, d: -0.04, part: GRILLE },
        { y0: 1.185, y1: 1.265, s0: 0, s1: 0.665, d: -0.002, part: BODY },                  // the bar
        { y0: 1.165, y1: 1.285, s0: 0.69, s1: 1.11, d: -0.004, part: LAMP, soft: 1 },       // slim headlamps
        { y0: 1.183, y1: 1.248, s0: 0.715, s1: 0.83, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.183, y1: 1.248, s0: 0.845, s1: 0.945, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.015, y1: 1.15, s0: 0.705, s1: 0.99, d: -0.004, part: LAMP, soft: 1 },       // the main lamps, stacked under them
        { y0: 1.04, y1: 1.125, s0: 0.73, s1: 0.925, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.262, y1: 1.285, s0: 0.70, s1: 0.99, d: -0.004, part: DRL, soft: 1 },        // running lamp along the top
        { y0: 1.015, y1: 1.285, s0: 0.955, s1: 0.99, d: -0.004, part: DRL, soft: 1 },       // and down the outer end
        { y0: 1.41, y1: 9, s0: 0, d: 0.012, part: BODY },
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.50 : 0.43),
      feats: [
        { y0: 0, y1: 0.78, s0: 0, s1: 1.20, d: 0.09, part: BODY },                          // bumper, painted
        { y0: 0.60, y1: 0.715, s0: 0.76, s1: 0.99, d: 0.04, part: TRIM },                   // corner steps
        { y0: 0.745, y1: 0.78, s0: 0, s1: 0.70, d: 0.09, part: TRIM, soft: 1, fine: 1 },
        { y0: 0.56, y1: 0.68, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },
        { y0: 0.78, y1: 0.85, s0: 0, s1: 1.06, d: -0.05, part: TRIM },
        { y0: 0.85, y1: 9, s0: 0.83, s1: 0.842, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.10, y1: 1.30, s0: 0, s1: 0.70, d: -0.012, part: BODY },                     // pressed band
        { y0: 1.33, y1: 1.385, s0: 0, s1: 0.11, d: -0.014, part: TRIM, fine: 1 },
        { y0: 0.985, y1: 0.997, s0: 0, s1: 0.83, d: -0.012, part: BODY },                   // crease across the gate
        { y0: 0.99, y1: 1.415, s0: 0.86, s1: 1.13, d: 0.006, part: TAIL },                  // tall lamps with a clear band
        { y0: 1.16, y1: 1.225, s0: 0.875, s1: 1.03, d: 0.006, part: REFL, soft: 1 },
        { y0: 1.405, y1: 9, s0: 0, s1: 0.83, d: 0.014, part: BODY },
      ],
    },
  }, far);
}
// 5.93 x 2.04 x 1.98 m on a 3.70 m wheelbase. A six-sided grille in a heavy dark frame that runs from the bonnet down
// into the bumper, slim lamps over an upright dark duct at each corner, blistered wheel arches, a scoop along the
// bottom of the doors.
export function pickupTGeo(far) {
  const go = pl([[0.50, 0.50], [0.72, 0.635], [1.02, 0.675], [1.345, 0.615]]), gi = (y) => go(y) - 0.065;
  return truckGeo({
    kind: 7, zr: -2.965, zf: 2.965, zrBody: -2.875, zfBody: 2.90, w: 1.0, clear: 0.43, roofW: 0.85, roll: 0.04, tuck: 0.035, rocker: 0.14,
    top: [[-2.875, 1.43], [-1.20, 1.43, 1], [-1.192, 1.51, 1], [-1.162, 1.86, 1], [-1.15, 1.925, 1], [-0.60, 1.975], [0.10, 1.98], [0.56, 1.945], [1.25, 1.445], [1.50, 1.44], [2.30, 1.42], [2.90, 1.385]],
    belt: [[-2.875, 1.41], [-1.13, 1.41], [1.10, 1.40], [1.25, 1.405], [1.50, 1.40], [2.90, 1.345]],
    side: [0.82, 1.04, 0.16],
    sec: (z) => { const k = sstep(-1.15, -0.85, z) * sstep(1.30, 1.0, z); return [-0.024 * k, -0.005 * k, 0, 0]; },
    wheels: [-1.75, 1.95], wr: 0.42, ww: 0.295, track: 0.868,
    arch: { n: 3.3, rz: 0.515, top: 0.96, lip: 0.03, flare: 0.05, reach: 0.20 },
    windshield: [0.60, 1.23], rearGlass: [-1.192, -1.162], sideGlass: [-1.00, 1.07], pillars: [0.02],
    doors: [1.16, 0.02, -1.03], bed: [-2.875, -1.196, 0.91], seam: -1.216,
    dome: { f2: 0.66, f3: 0.54, h: 0.03 },
    cladding: true, blackFrame: true, mirror: TRIM, handle: BODY,
    lampY: 1.395, tailY: 1.21,
    nose: {
      r: 0.22, rz: 0.28, bow: 0.06, yMin: 0.38, yMax: 1.42,
      prof: [[0.38, -0.07], [0.55, -0.02], [0.90, 0], [1.39, -0.03]],
      yBot: (s) => (s < 0.8 ? 0.38 : 0.47),
      feats: [
        { y0: 0, y1: 0.50, s0: 0, d: -0.02, part: TRIM },
        { y0: 0.50, y1: 0.90, s0: 0, s1: 'end', d: 0.055, part: BODY },                     // bumper corners, painted
        { y0: 0.585, y1: 0.665, s0: 0.74, s1: 0.92, d: 0.035, part: LAMP },
        { y0: 0.60, y1: 0.65, s0: 0.76, s1: 0.90, d: 0.035, part: REFL, soft: 1 },
        { y0: 0.92, y1: 1.215, s0: 0.83, s1: 0.99, d: -0.03, part: TRIM },                  // upright duct under each lamp
        { y0: 1.19, y1: 1.335, s0: 0.62, s1: 1.13, d: -0.004, part: LAMP, soft: 1 },        // slim headlamps
        { y0: 1.205, y1: 1.29, s0: 0.70, s1: 0.80, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.205, y1: 1.29, s0: 0.815, s1: 0.90, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.308, y1: 1.335, s0: 0.66, s1: 0.96, d: -0.004, part: DRL, soft: 1 },
        { y0: 1.19, y1: 1.335, s0: 0.925, s1: 0.96, d: -0.004, part: DRL, soft: 1 },
        { y0: 0.44, y1: 1.345, s0: 0, s1: go, d: 0.03, part: TRIM },                        // the frame
        { y0: 0.56, y1: 1.285, s0: 0, s1: gi, d: -0.035, part: GRILLE },
        { y0: 0.80, y1: 0.875, s0: 0, s1: gi, d: 0.012, part: TRIM },                       // bar across the lower third
        { y0: 1.345, y1: 9, s0: 0, d: 0.012, part: BODY },
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.52 : 0.43),
      feats: [
        { y0: 0, y1: 0.80, s0: 0, s1: 1.20, d: 0.09, part: CHROME },
        { y0: 0.66, y1: 0.80, s0: 0, s1: 0.60, d: 0.09, part: TRIM, soft: 1 },              // black step across the middle
        { y0: 0.58, y1: 0.70, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },
        { y0: 0.80, y1: 0.865, s0: 0, s1: 1.06, d: -0.05, part: TRIM },
        { y0: 0.865, y1: 9, s0: 0.80, s1: 0.812, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.07, y1: 1.27, s0: 0, s1: 0.62, d: -0.012, part: BODY },
        { y0: 1.30, y1: 1.35, s0: 0, s1: 0.10, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.00, y1: 1.41, s0: 0.83, s1: 1.20, d: 0.006, part: TAIL },                   // lamps that reach round onto the side
        { y0: 1.05, y1: 1.36, s0: 0.85, s1: 0.89, d: 0.006, part: REFL, soft: 1 },
        { y0: 0.90, y1: 0.912, s0: 0, s1: 0.80, d: -0.012, part: BODY },
        { y0: 1.375, y1: 9, s0: 0, s1: 0.80, d: 0.022, part: BODY },
      ],
    },
  }, far);
}
