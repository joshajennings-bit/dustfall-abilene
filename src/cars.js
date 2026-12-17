// Car bodies. Each one is a single lofted shell: a rounded cross-section swept from tail to nose along a side profile,
// smooth-shaded, with the glass, trim and wheel wells cut along the grid lines. Lamps, grille, door seams and spokes
// are painted on by the vehicle shader, which gets the handful of measurements it needs from `geo.userData.dims`.
import * as THREE from 'three';

// part ids understood by the vehicle shader
const BODY = 0, GLASS = 1, TYRE = 2, ALLOY = 3, TRIM = 6;

// smooth curve through [z, value] control points (cubic Hermite, finite-difference tangents)
function curve(pts) {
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
const sstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// ---- mesh accumulator --------------------------------------------------------------------------
function makeSink() {
  return { pos: [], nrm: [], part: [], wh: [], idx: [] };
}
// A grid of points P[i][j] (closed in j when `closed`), smooth normals shared across the whole grid, but vertices
// duplicated per quad so each quad carries one crisp part id.
function emitGrid(S, P, closed, partOf, whOf, caps, flip) {
  const ni = P.length, nj = P[0].length, jn = closed ? nj : nj - 1;
  const N = P.map((row) => row.map(() => new THREE.Vector3()));
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const tris = [];
  const tri = (p, q, r, np, nq, nr, part, wp, wq, wr) => {
    if (flip) { let t = q; q = r; r = t; t = nq; nq = nr; nr = t; t = wq; wq = wr; wr = t; }
    a.subVectors(q, p); b.subVectors(r, p); c.crossVectors(a, b);
    if (c.lengthSq() < 1e-12) return;
    np.add(c); nq.add(c); nr.add(c);
    tris.push([p, q, r, np, nq, nr, part, wp, wq, wr]);
  };
  for (let i = 0; i < ni - 1; i++) for (let j = 0; j < jn; j++) {
    const j2 = (j + 1) % nj, part = partOf(i, j);
    const w = whOf ? [whOf(i, j), whOf(i + 1, j), whOf(i + 1, j2), whOf(i, j2)] : [null, null, null, null];
    tri(P[i][j], P[i + 1][j], P[i + 1][j2], N[i][j], N[i + 1][j], N[i + 1][j2], part, w[0], w[1], w[2]);
    tri(P[i][j], P[i + 1][j2], P[i][j2], N[i][j], N[i + 1][j2], N[i][j2], part, w[0], w[2], w[3]);
  }
  for (const cap of caps || []) {
    const row = P[cap.i], mid = new THREE.Vector3(), nm = new THREE.Vector3();
    for (const p of row) mid.add(p);
    mid.multiplyScalar(1 / nj);
    for (let j = 0; j < nj; j++) {
      const j2 = (j + 1) % nj;
      if (cap.flip) tri(mid, row[j2], row[j], nm, N[cap.i][j2], N[cap.i][j], cap.part, null, null, null);
      else tri(mid, row[j], row[j2], nm, N[cap.i][j], N[cap.i][j2], cap.part, null, null, null);
    }
  }
  // one vertex per grid point and part: quads of the same part share them, part boundaries stay crisp
  const seen = new Map();
  for (const t of tris) {
    for (let k = 0; k < 3; k++) {
      const p = t[k], n = t[3 + k], w = t[7 + k];
      let per = seen.get(p);
      if (!per) seen.set(p, (per = {}));
      let id = per[t[6]];
      if (id === undefined) {
        const l = n.length() || 1;
        id = per[t[6]] = S.pos.length / 3;
        S.pos.push(p.x, p.y, p.z); S.nrm.push(n.x / l, n.y / l, n.z / l); S.part.push(t[6]);
        S.wh.push(w ? w[0] : 0, w ? w[1] : 0);
      }
      S.idx.push(id);
    }
  }
}
function finish(S, dims) {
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
function addWheel(S, R, W, x, y, z, side, SEG) {
  const rim = R * 0.66, o = side * W / 2;
  // (radius, offset along the axle); the outer face is a slightly dished alloy disc
  const prof = [[0, -o * 0.9, TYRE], [R - 0.035, -o, TYRE], [R, -o * 0.72, TYRE], [R, o * 0.72, TYRE], [R - 0.035, o, TYRE], [rim, o, TYRE], [rim * 0.95, o * 0.80, ALLOY], [0, o * 0.72, ALLOY]];
  const P = prof.map(([r, ax]) => {
    const row = [];
    for (let j = 0; j < SEG; j++) { const t = (j / SEG) * Math.PI * 2; row.push(new THREE.Vector3(x + ax, y + Math.sin(t) * r, z + Math.cos(t) * r)); }
    return row;
  });
  const wh = (i, j) => { const t = (j / SEG) * Math.PI * 2, r = prof[i][0] / rim; return [Math.cos(t) * r, Math.sin(t) * r]; };
  emitGrid(S, P, true, (i) => prof[i + 1][2], wh, null, side < 0);
}

// ---- the body ----------------------------------------------------------------------------------
// half-ring segment labels, from the floor centre round to the roof centre
const SEGS = ['floor', 'wellIn', 'wellTop', 'sill', 'side', 'side', 'beltTrim', 'win', 'rail', 'edge', 'top', 'top'];
const SPLIT = [0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0];
const SPLIT_FAR = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0];   // which segments get a spline midpoint (roundness where it shows)

// `far` builds the light version drawn beyond a few dozen metres: same shape and parts, a third of the triangles
function carGeo(C, far) {
  const split = far ? SPLIT_FAR : SPLIT;
  const top = curve(C.top), belt = curve(C.belt);
  const RC = 0.46, RCX = C.cornerX || 0.30, Ra = C.wr + 0.075;
  const wheelZ = C.wheels;
  const inArch = (z) => wheelZ.some((zw) => Math.abs(z - zw) < Ra);

  // stations along the length: evenly spaced ones, plus the ones the shapes need
  const need = [];            // [z, must keep]
  const add = (z, must) => need.push([z, must ? 1 : 0]);
  for (const p of C.top) add(p[0]);
  for (const u of far ? [0.5, 0.88, 1] : [0.3, 0.55, 0.75, 0.9, 0.98, 1]) { add(C.zf - RC * (1 - u), u === 1); add(C.zr + RC * (1 - u), u === 1); }
  for (const zw of wheelZ) for (const k of far ? [-1.06, -0.90, -0.45, 0.45, 0.90, 1.06] : [-1.06, -0.97, -0.86, -0.66, -0.36, 0, 0.36, 0.66, 0.86, 0.97, 1.06]) add(zw + k * Ra, Math.abs(k) > 1);
  for (const z of [...C.windshield, ...C.rearGlass, ...C.sideGlass]) add(z, true);
  for (const p of C.pillars) { add(p - (far ? 0.06 : 0.045), true); add(p + (far ? 0.06 : 0.045), true); }
  if (C.bed) for (const z of [C.bed[0] - 0.05, C.bed[0], C.bed[1], C.bed[1] + 0.05]) add(z, true);
  need.sort((a, b) => a[0] - b[0]);
  const kept = [], gap = far ? 0.10 : 0.04;
  for (const q of need) {
    if (q[0] < C.zr - 1e-6 || q[0] > C.zf + 1e-6) continue;
    const last = kept[kept.length - 1];
    if (!last || q[0] - last[0] > gap) kept.push(q);
    else if (q[1] && !last[1]) kept[kept.length - 1] = q;
    else if (q[1] && last[1] && q[0] - last[0] > 0.02) kept.push(q);
  }
  const zs = kept.map((q) => q[0]);
  if (!far) for (let z = C.zr + 0.24; z < C.zf - 0.12; z += 0.24) if (!zs.some((q) => Math.abs(q - z) < 0.14)) zs.push(z);
  zs.sort((a, b) => a - b);
  const inBed = (z) => !!C.bed && z > C.bed[0] - 1e-6 && z < C.bed[1] + 1e-6;

  const ring = (z) => {
    const de = Math.min(C.zf - z, z - C.zr), u = Math.min(Math.max(1 - de / RC, 0), 1);
    const w = C.w * (1 - 0.045 * Math.pow(Math.abs(z) / C.zf, 2)) - RCX * (1 - Math.sqrt(1 - u * u));
    const y0 = C.clear + 0.10 * u * u;
    const yt = top(z), yb = Math.min(belt(z), yt - 0.035);
    const g = sstep(0.03, 0.30, yt - yb);
    const wr = mix(w - 0.11, Math.min(C.roofW, w - 0.11), g);
    let ya = y0 + 0.07, wi = w * 0.82;
    for (const zw of wheelZ) {
      const dz = z - zw;
      if (Math.abs(dz) < Ra) { ya = C.wr + Math.sqrt(Ra * Ra - dz * dz); wi = Math.min(C.track - C.ww / 2 - 0.06, w - 0.14); }
    }
    const sa = ya + 0.07, sb = y0 + 0.48 * (yb - y0), sk = Math.min(Math.max(0.5 + (sa - sb) / 0.2, 0), 1);
    const ys = Math.min(mix(sb, sa, sk) + 0.05 * sk * (1 - sk), yb - 0.07);   // smooth max: the flank swells over the arch without a pinch
    const B = [w * 0.95, yb], E = [wr, yt - 0.045 * g - 0.015];
    const L = (t) => [mix(B[0], E[0], t), mix(B[1], E[1], t)];
    const c = [[0, y0 + 0.03], [wi, y0], [wi, ya], [w * 0.99, ya], [w, ys], [w * 0.985, yb - 0.045], B, L(0.10), L(0.86), E,
      [wr * 0.88, yt - 0.012 * g - 0.004], [wr * 0.45, yt], [0, yt]];
    if (inBed(z)) { c[10] = [wr - 0.05, C.bed[2]]; c[11] = [wr * 0.45, C.bed[2]]; c[12] = [0, C.bed[2]]; }   // open load bed
    // spline midpoints on the rounded stretches
    const h = [], lab = [];
    for (let k = 0; k < c.length - 1; k++) {
      h.push(c[k]);
      if (split[k]) {
        const p0 = c[Math.max(k - 1, 0)], p1 = c[k], p2 = c[k + 1], p3 = c[Math.min(k + 2, c.length - 1)];
        h.push([(-p0[0] + 9 * p1[0] + 9 * p2[0] - p3[0]) / 16, (-p0[1] + 9 * p1[1] + 9 * p2[1] - p3[1]) / 16]);
        lab.push(SEGS[k]);
      }
      lab.push(SEGS[k] === 'sill' ? 'side' : SEGS[k]);
    }
    h.push(c[c.length - 1]);
    return { h, lab };
  };

  const rings = zs.map(ring);
  const lab = rings[0].lab, m = lab.length;           // m segments per half ring, 2m around
  const P = rings.map((r, i) => {
    const row = [];
    for (let j = 0; j <= m; j++) row.push(new THREE.Vector3(r.h[j][0], r.h[j][1], zs[i]));
    for (let j = m - 1; j >= 1; j--) row.push(new THREE.Vector3(-r.h[j][0], r.h[j][1], zs[i]));
    return row;
  });
  const within = (r, z) => z > r[0] && z < r[1];
  const partOf = (i, j) => {
    const zm = (zs[i] + zs[i + 1]) / 2, l = lab[j < m ? j : 2 * m - 1 - j];
    const sideZone = within(C.sideGlass, zm), pillar = C.pillars.some((p) => Math.abs(zm - p) < 0.045);
    if (l === 'floor' || l === 'wellIn' || l === 'wellTop') return TRIM;
    if (l === 'sill') return C.cladding ? TRIM : BODY;
    if (l === 'beltTrim') return sideZone ? TRIM : BODY;
    if (l === 'win') return sideZone ? (pillar ? TRIM : GLASS) : BODY;
    if (C.bed && (l === 'top' || l === 'edge') && zm > C.bed[0] - 0.05 && zm < C.bed[1] + 0.05) return TRIM;   // bed liner
    if (l === 'top') return within(C.windshield, zm) || within(C.rearGlass, zm) ? GLASS : BODY;
    return BODY;
  };
  const S = makeSink();
  emitGrid(S, P, true, partOf, null, [{ i: 0, flip: false, part: BODY }, { i: P.length - 1, flip: true, part: BODY }], true);

  for (const zw of wheelZ) for (const sx of [-1, 1]) addWheel(S, C.wr, C.ww, sx * C.track, C.wr, zw, sx, far ? 10 : 20);

  // door mirrors: two small pods at the base of the windscreen pillars
  const mz = C.windshield[1] - 0.10, mb = Math.min(belt(mz), top(mz) - 0.035);
  for (const sx of [-1, 1]) {
    const sp = new THREE.SphereGeometry(1, far ? 5 : 7, far ? 3 : 4);
    sp.scale(0.085, 0.062, 0.105); sp.translate(sx * (C.w * 0.95 + 0.075), mb + 0.075, mz);
    const p = sp.attributes.position, n = sp.attributes.normal, ix = sp.index, base = S.pos.length / 3;
    for (let k = 0; k < p.count; k++) {
      S.pos.push(p.getX(k), p.getY(k), p.getZ(k));
      const v = new THREE.Vector3(n.getX(k) / 0.085, n.getY(k) / 0.062, n.getZ(k) / 0.105).normalize();
      S.nrm.push(v.x, v.y, v.z); S.part.push(BODY); S.wh.push(0, 0);
    }
    for (let k = 0; k < ix.count; k++) S.idx.push(base + ix.getX(k));
  }

  const yHead = top(C.zf) - (C.headDrop || 0.10), yTail = Math.min(belt(C.zr + 0.05), top(C.zr + 0.05)) - (C.tailDrop || 0.11);
  return finish(S, { A: [C.zf, C.zr, yHead, yTail], B: [C.w, C.doors[0], C.doors[1], C.doors[2]], C: [C.kind, C.clear, C.grille || 0.2, belt(0.3)] });
}

// ---- the three models --------------------------------------------------------------------------
export function sedanGeo(far) {
  return carGeo({
    kind: 0, zr: -2.28, zf: 2.28, w: 0.91, clear: 0.18, roofW: 0.66, cornerX: 0.24,
    top: [[-2.28, 0.97], [-1.80, 1.04], [-1.42, 1.07], [-0.72, 1.40], [-0.10, 1.44], [0.42, 1.40], [1.12, 1.00], [1.90, 0.91], [2.28, 0.79]],
    belt: [[-2.28, 0.95], [-1.40, 0.99], [1.20, 0.94], [2.28, 0.79]],
    wheels: [-1.38, 1.40], wr: 0.33, ww: 0.23, track: 0.80,
    windshield: [0.46, 1.08], rearGlass: [-1.38, -0.76], sideGlass: [-1.00, 1.02], pillars: [-0.02],
    doors: [1.00, -0.02, -0.92], grille: 0.20,
  }, far);
}
export function pickupGeo(far) {
  return carGeo({
    kind: 1, cladding: true, zr: -2.72, zf: 2.72, w: 0.99, clear: 0.33, roofW: 0.78, cornerX: 0.13,
    top: [[-2.72, 1.33], [-0.74, 1.33], [-0.62, 1.84], [-0.20, 1.90], [0.55, 1.88], [0.78, 1.83], [1.36, 1.36], [2.30, 1.32], [2.72, 1.25]],
    belt: [[-2.72, 1.31], [-0.70, 1.31], [1.36, 1.29], [2.72, 1.23]],
    wheels: [-1.72, 1.78], wr: 0.43, ww: 0.29, track: 0.86,
    windshield: [0.82, 1.32], rearGlass: [-0.75, -0.61], sideGlass: [-0.50, 1.24], pillars: [0.12],
    doors: [1.22, 0.12, -0.56], grille: 0.46, headDrop: 0.13, tailDrop: 0.16,
    bed: [-2.58, -0.84, 0.90],
  }, far);
}
export function suvGeo(far) {
  return carGeo({
    kind: 2, cladding: true, zr: -2.30, zf: 2.30, w: 0.93, clear: 0.25, roofW: 0.72, cornerX: 0.19,
    top: [[-2.30, 1.06], [-2.22, 1.24], [-1.80, 1.63], [-1.20, 1.70], [-0.30, 1.71], [0.38, 1.66], [1.10, 1.21], [1.95, 1.15], [2.30, 1.03]],
    belt: [[-2.30, 1.06], [-1.90, 1.18], [1.15, 1.13], [2.30, 1.01]],
    wheels: [-1.36, 1.42], wr: 0.38, ww: 0.26, track: 0.82,
    windshield: [0.42, 1.06], rearGlass: [-2.19, -1.82], sideGlass: [-1.78, 1.00], pillars: [-1.10, -0.02],
    doors: [1.00, -0.02, -1.00], grille: 0.28, headDrop: 0.12,
  }, far);
}
