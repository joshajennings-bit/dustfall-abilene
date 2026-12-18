// Car bodies, six of them. Each one is a single lofted shell: a rounded cross-section swept from tail to nose along a side profile,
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

// a spare wheel carried on the tailgate: the same tyre, lying against the back of the car
function addSpare(S, R, W, y, z, SEG) {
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
    // the wings swell out over the wheels
    let fl = 0;
    for (const zw of wheelZ) fl = Math.max(fl, sstep(Ra + 0.34, Ra * 0.45, Math.abs(z - zw)));
    fl *= C.flare || 0.02;
    const sa = ya + 0.07, sb = y0 + 0.48 * (yb - y0), sk = Math.min(Math.max(0.5 + (sa - sb) / 0.2, 0), 1);
    const ys = Math.min(mix(sb, sa, sk) + 0.05 * sk * (1 - sk), yb - 0.07);   // smooth max: the flank swells over the arch without a pinch
    const B = [w * 0.95, yb], E = [wr, yt - 0.045 * g - 0.015];
    const L = (t) => [mix(B[0], E[0], t), mix(B[1], E[1], t)];
    const c = [[0, y0 + 0.03], [wi, y0], [wi, ya], [w * 0.99 + fl, ya], [w + fl, ys], [w * 0.985 + fl * 0.45, yb - 0.045], B, L(0.10), L(0.86), E,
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

  if (C.spare) addSpare(S, C.wr, C.ww, C.spare, C.zr + 0.015, far ? 10 : 20);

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

  // roof rails: two dark bars standing just clear of the roof
  if (C.rails) for (const sx of [-1, 1]) {
    const n = far ? 3 : 7, P = [];
    for (let i = 0; i <= n; i++) {
      const z = mix(C.rails[0], C.rails[1], i / n), end = i === 0 || i === n ? 1 : 0;
      const y = top(z) + (end ? -0.012 : 0.040), x = sx * C.roofW * 0.84, r = 0.020;
      P.push([new THREE.Vector3(x - r, y - r, z), new THREE.Vector3(x + r, y - r, z), new THREE.Vector3(x + r, y + r, z), new THREE.Vector3(x - r, y + r, z)]);
    }
    emitGrid(S, P, true, () => TRIM, null, null, false);
  }

  const yHead = top(C.zf) - (C.headDrop || 0.10), yTail = Math.min(belt(C.zr + 0.05), top(C.zr + 0.05)) - (C.tailDrop || 0.11);
  return finish(S, { A: [C.zf, C.zr, yHead, yTail], B: [C.w, C.doors[0], C.doors[1], C.doors[2]], C: [C.kind, C.clear, C.grille || 0.2, belt(C.beltAt === undefined ? 0.3 : C.beltAt)], D: [wheelZ[1], wheelZ[0], Ra, C.seam === undefined ? -99 : C.seam] });
}

// ---- the models --------------------------------------------------------------------------------
// Each is drawn to the published size of its class: overall length, width and height, wheelbase, overhangs, track and
// tyre diameter, with the bonnet, screen rake, roof and tail of a typical current model. z runs nose-forward from the
// middle of the car, y up from the road, all in metres.

// mid-size four-door saloon: 4.88 x 1.84 x 1.44 m on a 2.83 m wheelbase, long bonnet, fast rear screen, short boot
export function sedanGeo(far) {
  return carGeo({
    kind: 0, zr: -2.44, zf: 2.44, w: 0.90, clear: 0.17, roofW: 0.64, cornerX: 0.26, flare: 0.022,
    top: [[-2.44, 0.95], [-2.30, 1.03], [-1.78, 1.085], [-0.98, 1.385], [-0.25, 1.44], [0.22, 1.405], [0.98, 1.00], [1.85, 0.90], [2.30, 0.79], [2.44, 0.71]],
    belt: [[-2.44, 0.93], [-1.70, 1.02], [1.00, 0.955], [2.44, 0.71]],
    wheels: [-1.37, 1.46], wr: 0.335, ww: 0.235, track: 0.795,
    windshield: [0.27, 0.93], rearGlass: [-1.71, -1.03], sideGlass: [-1.40, 0.90], pillars: [-0.10, -1.04],
    doors: [0.97, -0.10, -1.10], grille: 0.16, headDrop: 0.09, tailDrop: 0.10,
  }, far);
}
// full-size crew-cab pickup: 5.89 x 2.03 x 1.96 m on a 3.68 m wheelbase, a tall blunt nose, four doors and a 1.7 m bed
export function pickupGeo(far) {
  return carGeo({
    kind: 1, cladding: true, zr: -2.945, zf: 2.945, w: 0.985, clear: 0.36, roofW: 0.80, cornerX: 0.11, flare: 0.035,
    top: [[-2.945, 1.42], [-1.17, 1.42], [-1.07, 1.90], [-0.60, 1.955], [0.10, 1.96], [0.62, 1.925], [1.25, 1.42], [2.40, 1.39], [2.86, 1.365], [2.945, 1.31]],
    belt: [[-2.945, 1.40], [-1.12, 1.40], [0.50, 1.40], [0.74, 1.345], [1.14, 1.345], [1.30, 1.385], [2.945, 1.31]],   // the glass line drops at the front doors
    wheels: [-1.75, 1.93], wr: 0.415, ww: 0.29, track: 0.865,
    windshield: [0.66, 1.21], rearGlass: [-1.15, -1.08], sideGlass: [-0.98, 1.12], pillars: [0.02],
    doors: [1.20, 0.02, -1.02], grille: 0.50, headDrop: 0.15, tailDrop: 0.20,
    bed: [-2.86, -1.24, 0.92], seam: -1.14, beltAt: 0.3,
  }, far);
}
// compact crossover: 4.60 x 1.86 x 1.69 m on a 2.69 m wheelbase, black lower cladding and roof rails
export function suvGeo(far) {
  return carGeo({
    kind: 2, cladding: true, zr: -2.30, zf: 2.30, w: 0.905, clear: 0.21, roofW: 0.70, cornerX: 0.20, flare: 0.028,
    top: [[-2.30, 1.00], [-2.24, 1.22], [-1.92, 1.60], [-1.30, 1.68], [-0.30, 1.69], [0.36, 1.64], [1.05, 1.20], [1.90, 1.10], [2.20, 0.99], [2.30, 0.88]],
    belt: [[-2.30, 1.00], [-1.95, 1.20], [1.10, 1.10], [2.30, 0.88]],
    wheels: [-1.30, 1.39], wr: 0.365, ww: 0.24, track: 0.81,
    windshield: [0.40, 1.01], rearGlass: [-2.21, -1.95], sideGlass: [-1.86, 0.96], pillars: [-0.05, -1.12],
    doors: [1.00, -0.05, -1.04], grille: 0.24, headDrop: 0.11, rails: [-1.60, 0.20],
  }, far);
}
// full-size body-on-frame SUV: 5.35 x 2.06 x 1.93 m on a 3.07 m wheelbase, an upright nose and a square tail
export function bigSuvGeo(far) {
  return carGeo({
    kind: 3, cladding: true, zr: -2.675, zf: 2.675, w: 0.995, clear: 0.31, roofW: 0.84, cornerX: 0.12, flare: 0.035,
    top: [[-2.675, 1.10], [-2.645, 1.36], [-2.51, 1.86], [-1.80, 1.925], [0.00, 1.93], [0.55, 1.895], [1.20, 1.36], [2.20, 1.335], [2.59, 1.31], [2.675, 1.24]],
    belt: [[-2.675, 1.10], [-2.53, 1.33], [1.20, 1.325], [2.675, 1.24]],
    wheels: [-1.35, 1.72], wr: 0.41, ww: 0.285, track: 0.87,
    windshield: [0.59, 1.16], rearGlass: [-2.635, -2.53], sideGlass: [-2.44, 1.10], pillars: [0.05, -1.02, -1.86],
    doors: [1.16, 0.05, -1.00], grille: 0.46, headDrop: 0.15, tailDrop: -0.16, rails: [-2.10, 0.30],
  }, far);
}
// low-roof cargo van: 5.59 x 2.03 x 2.08 m on a 3.30 m wheelbase, a short sloping bonnet and slab sides without glass
export function vanGeo(far) {
  return carGeo({
    kind: 4, cladding: true, zr: -2.795, zf: 2.795, w: 0.995, clear: 0.25, roofW: 0.90, cornerX: 0.14, flare: 0.02,
    top: [[-2.795, 0.96], [-2.775, 1.30], [-2.70, 2.02], [-2.30, 2.08], [0.60, 2.08], [1.25, 2.03], [1.95, 1.22], [2.55, 1.07], [2.795, 0.93]],
    belt: [[-2.795, 0.96], [-2.70, 1.26], [1.95, 1.20], [2.795, 0.93]],
    wheels: [-1.52, 1.78], wr: 0.37, ww: 0.25, track: 0.86,
    windshield: [1.29, 1.91], rearGlass: [-2.768, -2.712], sideGlass: [1.00, 1.86], pillars: [],
    doors: [1.86, 0.98, -0.36], grille: 0.26, headDrop: 0.05, tailDrop: -0.30, beltAt: 1.4,
  }, far);
}
// compact five-door hatchback: 4.28 x 1.79 x 1.46 m on a 2.64 m wheelbase
export function hatchGeo(far) {
  return carGeo({
    kind: 5, zr: -2.14, zf: 2.14, w: 0.875, clear: 0.16, roofW: 0.64, cornerX: 0.24, flare: 0.022,
    top: [[-2.14, 0.98], [-2.08, 1.16], [-1.72, 1.40], [-0.90, 1.455], [-0.20, 1.46], [0.30, 1.42], [1.00, 1.02], [1.75, 0.93], [2.05, 0.83], [2.14, 0.74]],
    belt: [[-2.14, 0.98], [-1.80, 1.08], [1.02, 0.98], [2.14, 0.74]],
    wheels: [-1.36, 1.28], wr: 0.32, ww: 0.22, track: 0.775,
    windshield: [0.34, 0.96], rearGlass: [-2.05, -1.76], sideGlass: [-1.66, 0.92], pillars: [-0.12, -1.10],
    doors: [0.96, -0.12, -1.06], grille: 0.14, headDrop: 0.09, tailDrop: 0.02,
  }, far);
}
// A second full-size crew cab, squarer and higher in the bonnet: 5.89 x 2.06 x 1.92 m on a 3.75 m wheelbase. Its face
// is one wide bar across a tall black grille, with slit lamps above stacked ones.
export function pickupSGeo(far) {
  return carGeo({
    kind: 6, cladding: true, zr: -2.945, zf: 2.945, w: 1.0, clear: 0.36, roofW: 0.82, cornerX: 0.085, flare: 0.03,
    top: [[-2.945, 1.44], [-1.20, 1.44], [-1.10, 1.865], [-0.60, 1.915], [0.15, 1.92], [0.66, 1.885], [1.28, 1.455], [2.45, 1.44], [2.88, 1.42], [2.945, 1.37]],
    belt: [[-2.945, 1.42], [-1.15, 1.42], [1.28, 1.42], [2.945, 1.37]],
    wheels: [-1.78, 1.97], wr: 0.42, ww: 0.29, track: 0.875,
    windshield: [0.70, 1.24], rearGlass: [-1.18, -1.11], sideGlass: [-1.00, 1.15], pillars: [0.04],
    doors: [1.23, 0.04, -1.04], grille: 0.58, headDrop: 0.17, tailDrop: 0.20,
    bed: [-2.86, -1.27, 0.94], seam: -1.17, beltAt: 0.3,
  }, far);
}
// A third: 5.93 x 2.04 x 1.98 m on a 3.70 m wheelbase, with swollen arches and a grille that runs from the bonnet
// edge down into the bumper.
export function pickupTGeo(far) {
  return carGeo({
    kind: 7, cladding: true, zr: -2.965, zf: 2.965, w: 0.985, clear: 0.37, roofW: 0.79, cornerX: 0.15, flare: 0.06,
    top: [[-2.965, 1.43], [-1.19, 1.43], [-1.08, 1.92], [-0.60, 1.975], [0.10, 1.98], [0.60, 1.945], [1.22, 1.44], [2.30, 1.43], [2.84, 1.37], [2.965, 1.27]],
    belt: [[-2.965, 1.41], [-1.13, 1.41], [1.22, 1.40], [2.965, 1.27]],
    wheels: [-1.75, 1.95], wr: 0.42, ww: 0.30, track: 0.87,
    windshield: [0.64, 1.18], rearGlass: [-1.16, -1.09], sideGlass: [-0.98, 1.09], pillars: [0.02],
    doors: [1.17, 0.02, -1.02], grille: 0.74, headDrop: 0.14, tailDrop: 0.20,
    bed: [-2.88, -1.25, 0.93], seam: -1.15, beltAt: 0.3,
  }, far);
}
// Upright four-door off-roader with a removable top: 4.79 x 1.88 x 1.87 m on a 3.01 m wheelbase. Flat sides, a flat
// screen, wide flat wings and the spare on the back.
export function jeepGeo(far) {
  return carGeo({
    kind: 8, cladding: true, zr: -2.20, zf: 2.20, w: 0.90, clear: 0.28, roofW: 0.80, cornerX: 0.07, flare: 0.075,
    top: [[-2.20, 1.15], [-2.18, 1.50], [-2.12, 1.83], [-1.60, 1.865], [0.30, 1.87], [0.62, 1.84], [0.90, 1.245], [2.02, 1.21], [2.14, 1.17], [2.20, 1.05]],
    belt: [[-2.20, 1.15], [-2.12, 1.23], [0.90, 1.22], [2.20, 1.05]],
    wheels: [-1.37, 1.64], wr: 0.42, ww: 0.29, track: 0.80,
    windshield: [0.66, 0.86], rearGlass: [-2.17, -2.13], sideGlass: [-2.02, 0.60], pillars: [-0.28, -1.20],
    doors: [0.74, -0.28, -1.20], grille: 0.26, headDrop: 0.12, tailDrop: 0.10, spare: 1.02,
  }, far);
}
// Two-door fastback coupe: 4.81 x 1.92 x 1.40 m on a 2.72 m wheelbase. Long bonnet, the cabin set well back, a roof
// that runs straight down into the tail.
export function coupeGeo(far) {
  return carGeo({
    kind: 9, zr: -2.405, zf: 2.405, w: 0.94, clear: 0.15, roofW: 0.60, cornerX: 0.22, flare: 0.035,
    top: [[-2.405, 0.92], [-2.31, 1.01], [-1.95, 1.07], [-1.05, 1.32], [-0.50, 1.395], [-0.08, 1.375], [0.60, 0.99], [1.70, 0.94], [2.26, 0.83], [2.405, 0.71]],
    belt: [[-2.405, 0.92], [-1.85, 1.02], [0.62, 0.955], [2.405, 0.71]],
    wheels: [-1.42, 1.30], wr: 0.345, ww: 0.26, track: 0.82,
    windshield: [-0.03, 0.55], rearGlass: [-1.88, -1.10], sideGlass: [-1.22, 0.52], pillars: [-0.56],
    doors: [0.60, -0.52, -0.52], grille: 0.20, headDrop: 0.09, tailDrop: 0.08,
  }, far);
}
// Three-row mid-size SUV: 5.05 x 2.00 x 1.78 m on a 3.03 m wheelbase, a roof that falls a little towards the tail.
export function midSuvGeo(far) {
  return carGeo({
    kind: 10, cladding: true, zr: -2.525, zf: 2.525, w: 0.975, clear: 0.22, roofW: 0.76, cornerX: 0.18, flare: 0.03,
    top: [[-2.525, 1.04], [-2.47, 1.27], [-2.18, 1.655], [-1.50, 1.755], [-0.30, 1.78], [0.40, 1.735], [1.12, 1.25], [2.00, 1.16], [2.42, 1.05], [2.525, 0.93]],
    belt: [[-2.525, 1.04], [-2.20, 1.25], [1.15, 1.16], [2.525, 0.93]],
    wheels: [-1.50, 1.53], wr: 0.385, ww: 0.26, track: 0.86,
    windshield: [0.44, 1.08], rearGlass: [-2.44, -2.21], sideGlass: [-2.10, 1.02], pillars: [0.0, -1.05, -1.72],
    doors: [1.06, 0.0, -1.02], grille: 0.24, headDrop: 0.11, rails: [-1.80, 0.20],
  }, far);
}
