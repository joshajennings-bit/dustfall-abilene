// How the vehicles are built. A body is three pieces that share one description of its shape: a shell lofted from
// just ahead of the tail to just ahead of the front wheels (a rounded cross-section swept along the side profile,
// with glass, trim and wheel arches cut along the grid), and a modelled nose and tail. The nose and tail are grids
// wrapped round the plan outline of the body, in which every lamp, grille opening, bar, bumper, pressing and shut
// line is a region set in or out by its real depth and given its own part, so a face has relief and holds up from
// any angle. The vehicle shader colours the parts; `geo.userData.dims` gives it the few measurements it needs.
import * as THREE from 'three';

// part ids understood by the vehicle shader
export const BODY = 0, GLASS = 1, TYRE = 2, ALLOY = 3, TRIM = 6;

// smooth curve through [z, value] control points (cubic Hermite, finite-difference tangents)
export function curve(pts) {
  const n = pts.length;
  return (z) => {
    if (z <= pts[0][0]) return pts[0][1];
    if (z >= pts[n - 1][0]) return pts[n - 1][1];
    let i = 0;
    while (z > pts[i + 1][0]) i++;
    const p1 = pts[i], p2 = pts[i + 1], p0 = pts[Math.max(i - 1, 0)], p3 = pts[Math.min(i + 2, n - 1)];
    const h = p2[0] - p1[0], t = (z - p1[0]) / h, t2 = t * t, t3 = t2 * t;
    const m1 = (p2[1] - p0[1]) / (p2[0] - p0[0]), m2 = (p3[1] - p1[1]) / (p3[0] - p1[0]);
    return (2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * h * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * h * m2;
  };
}
export const sstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;

// ---- mesh accumulator --------------------------------------------------------------------------
export function makeSink() {
  return { pos: [], nrm: [], part: [], wh: [], idx: [] };
}
// A grid of points P[i][j] (closed in j when `closed`), smooth normals shared across the whole grid, but vertices
// duplicated per quad so each quad carries one crisp part id. `groupOf` splits the smoothing: quads of different
// groups do not share normals, which keeps the wall of a recess from rounding off the panel beside it.
export function emitGrid(S, P, closed, partOf, whOf, caps, flip, groupOf, weld) {
  const ni = P.length, nj = P[0].length, jn = closed ? nj : nj - 1;
  const NS = [];
  // `weld`: neighbours along a row that all but touch shade as one point, so the pair of columns either side of a
  // region's edge is not a crease where the panel curves
  const NG = (g) => NS[g] || (NS[g] = P.map((row) => { const out = []; row.forEach((p, j) => out.push(weld && !g && j > 0 && p.distanceTo(row[j - 1]) < weld ? out[j - 1] : new THREE.Vector3())); return out; }));
  const N = NG(0);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const tris = [];
  const tri = (p, q, r, np, nq, nr, part, wp, wq, wr, g) => {
    if (flip) { let t = q; q = r; r = t; t = nq; nq = nr; nr = t; t = wq; wq = wr; wr = t; }
    a.subVectors(q, p); b.subVectors(r, p); c.crossVectors(a, b);
    if (c.lengthSq() < 1e-12) return;
    np.add(c); nq.add(c); nr.add(c);
    tris.push([p, q, r, np, nq, nr, part, wp, wq, wr, g]);
  };
  for (let i = 0; i < ni - 1; i++) for (let j = 0; j < jn; j++) {
    const j2 = (j + 1) % nj, part = partOf(i, j), g = groupOf ? groupOf(i, j) : 0, M = NG(g);
    const w = whOf ? [whOf(i, j), whOf(i + 1, j), whOf(i + 1, j2), whOf(i, j2)] : [null, null, null, null];
    tri(P[i][j], P[i + 1][j], P[i + 1][j2], M[i][j], M[i + 1][j], M[i + 1][j2], part, w[0], w[1], w[2], g);
    tri(P[i][j], P[i + 1][j2], P[i][j2], M[i][j], M[i + 1][j2], M[i][j2], part, w[0], w[2], w[3], g);
  }
  for (const cap of caps || []) {
    const row = P[cap.i], mid = new THREE.Vector3(), nm = new THREE.Vector3();
    for (const p of row) mid.add(p);
    mid.multiplyScalar(1 / nj);
    for (let j = 0; j < nj; j++) {
      const j2 = (j + 1) % nj;
      if (cap.flip) tri(mid, row[j2], row[j], nm, N[cap.i][j2], N[cap.i][j], cap.part, null, null, null, 0);
      else tri(mid, row[j], row[j2], nm, N[cap.i][j], N[cap.i][j2], cap.part, null, null, null, 0);
    }
  }
  // one vertex per grid point, part and group: quads of the same kind share them, boundaries stay crisp
  const seen = new Map();
  for (const t of tris) {
    for (let k = 0; k < 3; k++) {
      const p = t[k], n = t[3 + k], w = t[7 + k], key = t[6] * 16 + t[10];
      let per = seen.get(p);
      if (!per) seen.set(p, (per = {}));
      let id = per[key];
      if (id === undefined) {
        const l = n.length() || 1;
        id = per[key] = S.pos.length / 3;
        S.pos.push(p.x, p.y, p.z); S.nrm.push(n.x / l, n.y / l, n.z / l); S.part.push(t[6]);
        S.wh.push(w ? w[0] : 0, w ? w[1] : 0);
      }
      S.idx.push(id);
    }
  }
}
export function finish(S, dims) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(S.nrm, 3));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(S.part, 1));
  g.setAttribute('aWh', new THREE.Float32BufferAttribute(S.wh, 2));
  g.setIndex(S.idx);
  g.userData.dims = dims;
  return g;
}

// ---- wheels ------------------------------------------------------------------------------------
export function addWheel(S, R, W, x, y, z, side, SEG, dish) {
  const rim = R * 0.66, o = side * W / 2;
  // (radius, offset along the axle); the outer face is a slightly dished alloy disc
  const prof = [[0, -o * 0.9, TYRE], [R - 0.035, -o, TYRE], [R, -o * 0.72, TYRE], [R, o * 0.72, TYRE], [R - 0.035, o, TYRE], [rim, o, TYRE], [rim * 0.94, o * (0.80 - (dish || 0)), ALLOY], [0, o * (0.72 - (dish || 0) * 0.45), ALLOY]];
  const P = prof.map(([r, ax]) => {
    const row = [];
    for (let j = 0; j < SEG; j++) { const t = (j / SEG) * Math.PI * 2; row.push(new THREE.Vector3(x + ax, y + Math.sin(t) * r, z + Math.cos(t) * r)); }
    return row;
  });
  const wh = (i, j) => { const t = (j / SEG) * Math.PI * 2, r = prof[i][0] / rim; return [Math.cos(t) * r, Math.sin(t) * r]; };
  emitGrid(S, P, true, (i) => prof[i + 1][2], wh, null, side < 0);
}

// a spare wheel carried on the tailgate: the same tyre, lying against the back of the car
export function addSpare(S, R, W, y, z, SEG) {
  const rim = R * 0.66;
  const prof = [[0, 0.02, TYRE], [R - 0.035, 0, TYRE], [R, -W * 0.25, TYRE], [R, -W * 0.75, TYRE], [R - 0.035, -W, TYRE], [rim, -W, TYRE], [rim * 0.95, -W * 0.85, ALLOY], [0, -W * 0.8, ALLOY]];
  const P = prof.map(([r, az]) => {
    const row = [];
    for (let j = 0; j < SEG; j++) { const t = (j / SEG) * Math.PI * 2; row.push(new THREE.Vector3(Math.cos(t) * r, y + Math.sin(t) * r, z + az)); }
    return row;
  });
  const wh = (i, j) => { const t = (j / SEG) * Math.PI * 2, r = prof[i][0] / rim; return [Math.cos(t) * r, Math.sin(t) * r]; };
  emitGrid(S, P, true, (i) => prof[i + 1][2], wh, null, false);
}

// extra parts the vehicle shader knows: headlamp lens, bright metal, grille mesh, tail lamp lens, running-lamp strip
export const LAMP = 7, CHROME = 8, GRILLE = 9, TAIL = 10, DRL = 11, REFL = 12;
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
export const pl = (pts) => { const f = lerpPoly(pts, 0, 1); f.ys = pts.map((q) => q[0]); return f; };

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
// `up` gives every face the normal of the panel the piece sits on, so that it dents with that panel and does not swell
// `droop` [front, rear] lets the two ends of a long piece hang down by that much, as a wing does round its wheel
function addBlob(S, cx, cy, cz, hx, hy, hz, part, seg, pw, partOf, up, droop) {
  const g = new THREE.SphereGeometry(1, seg || 8, Math.max(4, (seg || 8) - 2)).toNonIndexed();
  const p = g.attributes.position, sq = (v) => Math.sign(v) * Math.pow(Math.abs(v), pw || 0.5);
  for (let k = 0; k < p.count; k++) {
    const u = sq(p.getZ(k)), t = sstep(0.42, 1, Math.abs(u));
    p.setXYZ(k, cx + sq(p.getX(k)) * hx, cy + sq(p.getY(k)) * hy - (droop ? droop[u > 0 ? 0 : 1] * t * t : 0), cz + u * hz);
  }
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
      S.pos.push(p.getX(k + q), p.getY(k + q), p.getZ(k + q));
      if (up) S.nrm.push(0, 1, 0); else S.nrm.push(sx / sl, sy / sl, sz / sl);
      S.part.push(pt); S.wh.push(0, 0);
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
    .map((f) => {
      if (!f.round) return f;
      // a round lamp: centre s, centre y, radius
      const [sc, yc, R] = f.round, h = (y) => Math.sqrt(Math.max(R * R - (y - yc) * (y - yc), 0));
      return { ...f, y0: yc - R, y1: yc + R, s0: (y) => sc - h(y), s1: (y) => sc + h(y), ym: yc, softY: 1, rowsIn: far ? [yc] : [-0.985, -0.93, -0.8, -0.6, -0.3, 0, 0.3, 0.6, 0.8, 0.93, 0.985].map((t) => yc + t * R) };
    })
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
  // each remembers the heights its region spans (ya..yb): outside them it need not hold its place
  const station = (list, v, hard, ym, ya, yb) => {
    if (typeof v === 'function') { if (hard && !far) { list.push({ f: (y) => v(y) - EPS, hard: 1, ym, ya, yb }, { f: (y) => v(y) + EPS, hard: 1, ym, ya, yb }); } else list.push({ f: v, hard: 0, ym, ya, yb }); return; }
    if (hard && !far) list.push({ v: v - EPS, hard: 1, ya, yb }, { v: v + EPS, hard: 1, ya, yb }); else list.push({ v, hard: 0, ya, yb });
  };
  const yLo = o.yMin, yHi = o.yMax;
  for (const f of F) {
    const hard = !f.soft;
    if (f.s0 !== undefined && (typeof f.s0 === 'function' || f.s0 > 0.01)) station(cols, f.s0, hard, f.ym, f.y0, f.y1);
    if (f.s1 !== undefined && (typeof f.s1 === 'function' || f.s1 < C.S - 0.01)) station(cols, f.s1, hard, f.ym, f.y0, f.y1);
    for (const y of f.rowsIn || []) rows.push({ v: y, hard: 0, keep: 1 });
    // a row wherever a sloping edge changes direction
    for (const g of [f.s0, f.s1]) if (g && g.ys) for (const y of g.ys.slice(1, -1)) if (y > f.y0 && y < f.y1) rows.push({ v: y, hard: 0, keep: 1 });
    if (f.y0 > yLo + 0.01) station(rows, f.y0, hard && !f.softY);
    if (f.y1 < yHi - 0.01) station(rows, f.y1, hard && !f.softY);
  }
  // rows where the outline's bulge or lean changes, and one a little way into the flat beside each bend of the bulge
  // so the shading of the bend stays in a narrow band
  if (!far) {
    const at = (y) => { if (y > yLo + 0.015 && y < yHi - 0.015) rows.push({ v: y, hard: 0, keep: 1 }); };
    for (const y of (o.rake && o.rake.ys) || []) at(y);
    const ys = o.prof.ys || [];
    ys.forEach((y, k) => {
      at(y);
      const below = k === 0 ? 0 : Math.abs(o.prof(y) - o.prof(ys[k - 1])), above = k === ys.length - 1 ? 0 : Math.abs(o.prof(ys[k + 1]) - o.prof(y));
      if (below < 1e-4 && above > 1e-4) at(y - 0.022);
      if (above < 1e-4 && below > 1e-4) at(y + 0.022);
    });
  }
  const yMid = (yLo + yHi) / 2, val = (c, y) => (c.f ? c.f(y) : c.v);
  const tidy = (list, fill, lo, hi) => {
    // drop repeats; a soft station gives way to anything close by
    for (const c of list) c.k = val(c, c.ym === undefined ? yMid : c.ym);
    list.sort((a, b) => a.k - b.k);
    const out = [];
    for (const c of list) {
      if (c.k < lo - 1e-6 || c.k > hi + 1e-6) continue;
      const last = out[out.length - 1];
      const span = (a, b) => { a.ya = Math.min(a.ya, b.ya); a.yb = Math.max(a.yb, b.yb); };
      if (last && c.k - last.k < 1e-4) { if (c.hard && !last.hard) { span(c, last); out[out.length - 1] = c; } else span(last, c); continue; }
      if (last && !c.hard && c.k - last.k < 0.014) { span(last, c); continue; }
      if (last && c.hard && !last.hard && c.k - last.k < 0.014 && !last.keep) { span(c, last); out.pop(); }
      out.push(c);
    }
    for (const v of fill) if (!out.some((c) => Math.abs(c.k - v) < (v === 0 ? 1e-6 : far ? 0.05 : 0.03))) out.push({ v, k: v, hard: 0, keep: 1 });
    out.sort((a, b) => a.k - b.k);
    return out;
  };
  const cFill = [0, C.S];
  if (!far) for (let s = o.fill || 0.2; s < C.sCorner0 - 0.05; s += o.fill || 0.2) cFill.push(s);
  for (let k = 0, n = far ? (o.cornerN ? 2 : 3) : o.cornerN || 7; k <= n; k++) cFill.push(mix(C.sCorner0, C.sCorner1, k / n));
  if (!far) cFill.push(mix(C.sCorner1, C.S, 0.5));
  // a column wherever the lid behind has a crease (given as distance from the centreline)
  if (!far) for (const x of o.xCols || []) { let a = 0, b = C.sCorner1; for (let k = 0; k < 24; k++) { const m = (a + b) / 2; if (C.at(m).x < x) a = m; else b = m; } cFill.push(a); }
  const colH = tidy(cols, cFill, 0, C.S);
  const rFill = [yLo, yHi, ...(far ? [] : o.yRows || [])];
  if (!far) for (let y = yLo + 0.22; y < yHi - 0.1; y += 0.22) rFill.push(y);
  const rowF = tidy(rows, rFill, yLo, yHi);

  // one grid point: contour position at s, pushed out along the outline's normal by d, at height y
  // `rake` leans the whole outline back with height (a liftgate, a sloping nose); the straight flank takes it up
  const e0 = o.bow + o.rz;
  const eOf = (e, y) => { const L = o.rake ? o.rake(y) : 0; return !L ? e : e <= e0 ? e + L : mix(e0 + L, o.len, (e - e0) / (o.len - e0)); };
  const yTopS = (s) => {
    const c = C.at(Math.abs(s));
    let y = o.yTop(c.x, zOf(c.e));
    if (o.rake) for (let k = 0; k < 3; k++) y = o.yTop(c.x, zOf(eOf(c.e, y - o.lipDrop)));
    return y;
  };
  const place = (s, y, d) => {
    const a = Math.abs(s), c = C.at(a), k = o.sideX(y) / o.W;
    const dd = d + o.prof(y) * c.ne * c.ne;
    return new THREE.Vector3(Math.sign(s || 1) * (c.x * k + c.nx * dd), y, zOf(eOf(c.e, y) + c.ne * dd));
  };
  const P = [], meta = [];           // meta[i][j] = [s, y] for the face rows
  // the edges of regions keep their place in the order across the face at every height; the columns added between
  // them only to carry the curve slide along with them, so a sloping edge is a clean line and not a row of teeth
  const colsAt = (y) => {
    const n = colH.length, h = new Array(n);
    const firm = colH.map((c, k) => (k === 0 || k === n - 1 || (!c.keep && (c.ya === undefined || (y >= c.ya - 3 * EPS && y <= c.yb + 3 * EPS))) ? 1 : 0));
    let prev = 0;
    for (let k = 0; k < n; k++) if (firm[k]) { h[k] = Math.max(Math.min(Math.max(val(colH[k], y), 0), C.S), prev); prev = h[k]; }
    for (let k = 0; k < n; k++) if (!firm[k]) {
      let a = k - 1, b = k + 1;
      while (!firm[a]) a--;
      while (!firm[b]) b++;
      // it stays where it belongs, upright, and only gives way to an edge that sweeps across it
      h[k] = Math.max(Math.min(Math.max(colH[k].keep ? colH[k].k : val(colH[k], y), h[a]), h[b]), firm[k - 1] ? h[a] : h[k - 1]);
    }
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
  emitGrid(S, P, false, (i, j) => parts[i][j], null, null, flip, (i, j) => groups[i][j], o.weld ? EPS * 3.2 : 0);
}

// ---- the body ----------------------------------------------------------------------------------
const SPLIT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0];
const NONE = SPLIT.map(() => 0);

export function bodyGeo(T, far) {
  const S = makeSink();
  const top = curve(T.top), belt = curve(T.belt);
  const A = T.arch, y0 = T.clear, car = !T.bed, bedY = car ? 0 : T.bed[2];
  const isBed = (z) => !car && z < T.bed[1];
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
  const inSeam = (z) => T.seam !== undefined && Math.abs(z - T.seam) < 0.011;

  // the half ring at z, from the middle of the floor up the flank and over to the middle of the roof
  const ring = (z, groove) => {
    const bed = isBed(z);
    const yt = top(z), yb = bed ? yt - 0.012 : Math.min(belt(z), yt - 0.03);
    const [ya, ak] = archAt(z), bl = blister(z) * A.flare;
    const W = T.w + (T.plan ? T.plan(z) : 0) - (groove ? 0.02 : 0);
    const inA = Math.min(1, ak * 5);
    const cap = yb - 0.05;
    // a black moulding round the arch is the band between the opening and the same shape a little bigger
    let yM = 0;
    if (A.mould) for (const zw of T.wheels) { const u = Math.abs(z - zw) / (A.rz + A.mould); if (u < 1) yM = y0 + (A.top + A.mould - y0) * Math.pow(1 - Math.pow(u, A.n), 1 / A.n); }
    const y4 = Math.min(Math.max(y0 + T.rocker, ya + 0.032, yM), cap - 0.20), y5 = Math.min(Math.max(T.side[0], y4 + 0.028), cap - 0.14);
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
  // half-width by height where an end joins (on a car, on up the glass to the edge of the roof)
  const sideXAt = (z) => { const r = ring(z).slice(3, car ? 13 : 10); return lerpPoly(r, 1, 0); };
  const ringYs = (z) => { const r = ring(z), l = [r[4][1], r[5][1], r[6][1], r[7][1], r[8][1], (r[8][1] + r[9][1]) / 2]; if (car) l.push(r[10][1], r[11][1], r[12][1]); return l; };
  const topYAt = (z) => { const r = ring(z).slice(9); return lerpPoly(r, 0, 1); };
  // a car's ends narrow with the glass, so the top of each column is read off the roof between its edges
  const roofAt = (z) => { const r = ring(z), k = r[12][0] / T.w, f = lerpPoly(r.slice(12), 0, 1); return (x) => f(Math.abs(x) * k); };

  // stations along the shell
  const need = [];
  const add = (z, must) => need.push([z, must ? 1 : 0]);
  add(zK, 1); add(zJ, 1);
  for (const p of T.top) add(p[0], p[2]);
  for (const zw of T.wheels) for (const u of far ? [1.02, 1, 0.9, 0.5, 0] : [1.03, 1, 0.996, 0.98, 0.95, 0.90, 0.82, 0.70, 0.52, 0.28, 0]) { add(zw + u * A.rz, u >= 0.99); if (u > 0) add(zw - u * A.rz, u >= 0.99); }
  if (!far) for (const zw of T.wheels) { add(zw + A.rz + A.reach * 0.5); add(zw - A.rz - A.reach * 0.5); }
  if (A.mould) for (const zw of T.wheels) for (const u of far ? [1] : [1, 0.985, 0.93, 0.6]) { add(zw + A.rz + A.mould * u, u === 1); add(zw - A.rz - A.mould * u, u === 1); }
  for (const z of [...T.windshield, ...T.rearGlass, ...T.sideGlass]) add(z, 1);
  for (const p of T.pillars) { add(p - 0.045, 1); add(p + 0.045, 1); }
  if (!car) { add(T.bed[1] - 0.004, 1); add(T.bed[1] + 0.004, 1); }
  for (const r of T.solid || []) { add(r[0], 1); add(r[1], 1); }
  if (!far && T.seam !== undefined) for (const k of [-0.016, -0.011, 0.011, 0.016]) add(T.seam + k, 1);
  for (const z of T.stations || []) if (!far) add(z);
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
    if (!far && T.seam !== undefined && Math.abs(zm - T.seam) < 0.012 && l <= 8) return TRIM;
    if (l === 3) return T.cladding ? TRIM : BODY;
    if (l === 4 && T.cladding === 2) return TRIM;
    if (l <= 8) return BODY;
    if (!car && zm < T.bed[1] + 0.003) return l >= 11 ? TRIM : BODY;
    const sideZone = within(T.sideGlass, zm) && !(T.solid || []).some((r) => within(r, zm)), pillar = T.pillars.some((p) => Math.abs(zm - p) < 0.045);
    if (l === 9) return sideZone ? TRIM : BODY;
    if (l === 10) return sideZone ? (pillar ? TRIM : GLASS) : BODY;
    if (l === 11) return sideZone && T.blackFrame ? TRIM : BODY;
    if (T.roofPart !== undefined && within(T.roofPart[0], zm)) return T.roofPart[1];
    if (l === 12) return BODY;
    return within(T.windshield, zm) || (T.rearGlass.length && within(T.rearGlass, zm)) ? GLASS : BODY;
  };
  emitGrid(S, P, true, partOf, null, null, true);

  // the rows above a face: a lip, then the lid (bonnet, boot, roof) straight back to the shell
  const lidRows = (zJoin, dir) => ({ s, yT, dT, place, far: fr }) => {
    const out = [];
    if (!fr) out.push(place(s, yT - 0.008, dT - 0.012));
    const p = place(s, yT, dT - 0.045), zA = dir > 0 ? Math.max(p.z, zJoin) : Math.min(p.z, zJoin);
    for (const t of fr ? [0, 0.5, 1] : [0, 0.12, 0.35, 0.68, 1]) { const zz = mix(zA, zJoin, t); out.push(new THREE.Vector3(p.x, topYAt(zz)(Math.abs(p.x)), zz)); }
    return out;
  };
  const lidParts = (part) => (far ? [part, part, part, part] : [BODY, part, part, part, part, part, part]);
  const clipInfo = (z, Q, len) => {
    const r = ring(z), C = makeContour(T.w, Q.r, Q.rz, Q.bow, len);
    return { yb: r[9][1], g0: r[10][1], g1: r[11][1], eY: r[12][1], top: r[r.length - 1][1], S: C.S, c0: C.sCorner0, c1: C.sCorner1 };
  };
  // the bottom edge of a car's end: as high as the model says in the middle, down to the sill where it meets the flank
  const botOf = (Q, len) => { const C = makeContour(T.w, Q.r, Q.rz, Q.bow, len); return (s) => mix(Q.yMin, y0, sstep(C.sCorner0 - 0.04, C.sCorner1 + 0.02, s)); };
  const featsOf = (Q, info) => (typeof Q.feats === 'function' ? Q.feats(info) : Q.feats);

  // ---- nose: face, bonnet lip and the bonnet as far back as the shell
  const N = T.nose, sxJ = sideXAt(zJ);
  if (zJ > T.zfBody - N.bow - N.rz - 0.03) console.warn('nose too short for its corner', T.kind);
  addClip(S, {
    tip: T.zfBody, dir: 1, weld: car, len: T.zfBody - zJ, W: T.w, r: N.r, rz: N.rz, bow: N.bow, prof: N.prof ? pl(N.prof) : () => 0, rake: N.rake ? pl(N.rake) : null,
    feats: featsOf(N, clipInfo(zJ, N, T.zfBody - zJ)), yMin: car ? y0 : N.yMin, yMax: N.yMax, yBot: N.yBot || botOf(N, T.zfBody - zJ), lipDrop: N.lipDrop || 0.03, cornerN: N.cornerN, fill: N.fill,
    xCols: car ? [T.w * 0.92, T.w * T.dome.f2, T.w * T.dome.f3] : null,
    yTop: car ? (x, z) => roofAt(Math.min(Math.max(z, zJ), T.zfBody))(x) : (x, z) => topYAt(Math.max(z, zJ))(Math.abs(x)),
    sideX: (y) => sxJ(y), snap: ring(zJ), yRows: ringYs(zJ),
    rows: lidRows(zJ, 1), rowParts: lidParts(BODY),
  }, far);

  // ---- tail: on a truck the tailgate, lamps and bumper, and over the top of the gate down into the bed; on a car
  // the whole back as far up as the roof, with the boot lid or the end of the roof behind its lip
  const Q = T.tail, sxK = sideXAt(zK), railY = top(zK);
  if (zK > T.wheels[0] - A.rz - 0.01) console.warn('tail overlaps the rear arch', T.kind);
  if (car) {
    addClip(S, {
      tip: T.zrBody, dir: -1, weld: car, len: Q.len, W: T.w, r: Q.r, rz: Q.rz, bow: Q.bow, prof: Q.prof ? pl(Q.prof) : () => 0, rake: Q.rake ? pl(Q.rake) : null,
      feats: featsOf(Q, clipInfo(zK, Q, Q.len)), yMin: y0, yMax: Q.yMax || roofAt(zK)(0), yBot: Q.yBot || botOf(Q, Q.len), lipDrop: Q.lipDrop || 0.02, cornerN: Q.cornerN || 5, fill: Q.fill || 0.25,
      yTop: (x, z) => roofAt(Math.max(Math.min(z, zK), T.zrBody))(x),
      sideX: (y) => sxK(y), snap: ring(zK), yRows: ringYs(zK),
      rows: lidRows(zK, -1), rowParts: lidParts(Q.lidPart === undefined ? BODY : Q.lidPart),
    }, far);
  } else {
    addClip(S, {
      tip: T.zrBody, dir: -1, weld: car, len: Q.len, W: T.w, r: Q.r, rz: Q.rz, bow: Q.bow, prof: Q.prof ? pl(Q.prof) : () => 0,
      feats: Q.feats, yMin: Q.yMin, yMax: railY, yBot: Q.yBot, lipDrop: 0.012, cornerN: 3, fill: 0.45,
      yTop: () => railY,
      sideX: (y) => sxK(y), snap: ring(zK), yRows: ringYs(zK),
      rows: ({ s, yT, dT, place, zJoin }) => {
        const a = place(s, yT, dT - 0.012), b = place(s, yT, -0.075), c2 = place(s, bedY + 0.03, -0.085), d = place(s, bedY, -0.10);
        return [a, b, c2, d, new THREE.Vector3(d.x, bedY, zJoin)];
      },
      rowParts: [BODY, TRIM, TRIM, TRIM, TRIM], rowGroups: [0, 0, 3, 3, 4],
    }, far);
  }

  // ---- wheels
  for (const zw of T.wheels) for (const sx of [-1, 1]) addWheel(S, T.wr, T.ww, sx * T.track, T.wr, zw, sx, far ? 10 : 22, T.dish === undefined ? 0.34 : T.dish);
  if (T.spare) addSpare(S, T.spare[0], T.spare[1], T.spare[2], T.spare[3], far ? 10 : 20);

  // ---- door mirrors: an arm and a head, dark glass on the back. [half-width, half-height, half-depth, out, up, back]
  {
    const M = T.mir || [0.105, 0.135, 0.05, 0.135, 0.115, 0.20];
    const mz = cowl - M[5], my = belt(mz) + M[4];
    for (const sx of [-1, 1]) {
      const x = sx * (T.w + (T.plan ? T.plan(mz) : 0) + M[3] - (car ? 0.02 : 0));
      if (!far) addBox(S, x - sx * (M[3] - 0.005), my - M[1] * 0.45, mz + 0.01, M[3] * 0.45, car ? 0.013 : 0.038, car ? 0.022 : 0.045, TRIM);
      addBlob(S, x, my + 0.01, mz, M[0], M[1], M[2], T.mirror, far ? 5 : 8, 0.3, (nx, ny, nz) => (nz < -0.75 ? CHROME : T.mirror));
    }
  }
  if (!far) {
    // door handles, the third brake lamp over a pickup's back window, side steps, roof rails
    const hy = belt(T.doors[1] + 0.2) - (T.handleDrop || 0.105);
    for (const sx of [-1, 1]) {
      for (const hz of T.handles || (T.doors[2] === T.doors[1] ? [T.doors[1] + 0.18] : [T.doors[1] + 0.18, T.doors[2] + 0.18])) addBlob(S, sx * (T.w + (T.plan ? T.plan(hz) : 0) - 0.004 + (T.handleOut || 0)), hy, hz, 0.022, 0.022, 0.10, T.handle, 6, 0.6);
      if (T.steps) addBlob(S, sx * (T.w + 0.045), y0 - 0.035, (T.steps[0] + T.steps[1]) / 2, 0.085, 0.028, (T.steps[1] - T.steps[0]) / 2, T.steps[2] === undefined ? TRIM : T.steps[2], 6, 0.35);
      // roof rails, in three lengths so that they follow the roof
      if (T.rails) for (let k = 0; k < 3; k++) {
        const l = (T.rails[1] - T.rails[0]) / 3, zm = T.rails[0] + l * (k + 0.5);
        addBlob(S, sx * T.rails[2], topYAt(zm)(T.rails[2]) + 0.014, zm, 0.02, 0.02, l / 2 + 0.03, T.rails[3] === undefined ? TRIM : T.rails[3], 6, 0.3, null, 1);
      }
    }
    if (!car) addBox(S, 0, top(T.rearGlass[1] + 0.02) - 0.035, T.rearGlass[1] - 0.012, 0.16, 0.014, 0.012, TAIL);
    if (T.vent) for (const sx of [-1, 1]) addBox(S, sx * (T.w + 0.001), T.vent[1], T.vent[0], 0.004, 0.03, 0.085, T.vent[2]);
  }
  // anything else: { b: [x, y, z, half-x, half-y, half-z], part, pw (a rounded block if given), both (mirrored), fine }
  for (const X of T.extras || []) {
    if (far && X.fine) continue;
    for (const sx of X.both ? [-1, 1] : [1]) {
      const [x, y, z, hx, hy, hz] = X.b;
      if (X.pw) addBlob(S, sx * x, y, z, hx, hy, hz, X.part, far ? 5 : X.seg || 8, X.pw, null, X.up, X.droop); else addBox(S, sx * x, y, z, hx, hy, hz, X.part);
    }
  }

  const lampY = T.lampY, tailY = T.tailY;
  return finish(S, { A: [T.zf, T.zr, lampY, tailY], B: [T.w, T.doors[0], T.doors[1], T.doors[2]], C: [T.kind, y0, T.grille || 0, belt(0.3)], D: [T.wheels[1], T.wheels[0], A.rz, -99] });
}

