// Street trees: a branching trunk of tapered tubes and a crown of small leaf cards. The cards are plain quads; the
// foliage material cuts leaf shapes out of them and shades them with the crown's rounded normal, so the canopy reads
// as one soft mass with a ragged, leafy outline instead of a faceted blob.
import * as THREE from 'three';
import { rng } from './util.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function sink() { return { pos: [], nor: [], col: [], leaf: [], luv: [], fn: [], idx: [] }; }

// tapered tube along a quadratic Bezier a -> c -> b
function limb(S, a, c, b, r0, r1, seg, rad, col, sway0, sway1, flare = 0) {
  const base = S.pos.length / 3;
  const P = V(), T = V(), N = V(), B = V(), ref = V(0.31, 0.12, 0.94).normalize(), n = V();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg, u = 1 - t;
    P.set(0, 0, 0).addScaledVector(a, u * u).addScaledVector(c, 2 * u * t).addScaledVector(b, t * t);
    T.set(0, 0, 0).addScaledVector(a, -2 * u).addScaledVector(c, 2 * u - 2 * t).addScaledVector(b, 2 * t).normalize();
    N.copy(ref).addScaledVector(T, -ref.dot(T)).normalize(); ref.copy(N);
    B.crossVectors(T, N);
    const r = (r0 + (r1 - r0) * t) * (1 + flare * Math.pow(u, 6));
    const k = 0.86 + 0.28 * Math.abs(Math.sin(i * 2.4 + r0 * 40));
    for (let j = 0; j < rad; j++) {
      const an = (j / rad) * Math.PI * 2;
      n.set(0, 0, 0).addScaledVector(N, Math.cos(an)).addScaledVector(B, Math.sin(an));
      const rr = r * (1 + 0.1 * Math.sin(an * 3 + i * 1.3));          // not perfectly round
      S.pos.push(P.x + n.x * rr, P.y + n.y * rr, P.z + n.z * rr);
      S.nor.push(n.x, n.y, n.z);
      S.col.push(col[0] * k, col[1] * k, col[2] * k);
      S.leaf.push(0, 0, sway0 + (sway1 - sway0) * t);
      S.luv.push(j / rad, t); S.fn.push(0, 0, 0);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < rad; j++) {
    const p = base + i * rad + j, q = base + i * rad + ((j + 1) % rad);
    S.idx.push(p, q, p + rad, q, q + rad, p + rad);
  }
  // close the tip
  const tip = S.pos.length / 3;
  S.pos.push(b.x, b.y, b.z); S.nor.push(T.x, T.y, T.z); S.col.push(col[0], col[1], col[2]); S.leaf.push(0, 0, sway1); S.luv.push(0, 1); S.fn.push(0, 0, 0);
  for (let j = 0; j < rad; j++) S.idx.push(base + seg * rad + j, base + seg * rad + ((j + 1) % rad), tip);
}

// one leaf card: a quad centred on P facing n, shaded with the crown normal
function card(S, P, n, size, spin, crown, lump, seed, shade, sway, col) {
  const t = V(), b = V(), up = Math.abs(n.y) > 0.9 ? V(1, 0, 0) : V(0, 1, 0);
  t.crossVectors(up, n).normalize(); b.crossVectors(n, t);
  const cs = Math.cos(spin), sn = Math.sin(spin);
  const tx = V().addScaledVector(t, cs).addScaledVector(b, sn), bx = V().addScaledVector(t, -sn).addScaledVector(b, cs);
  const base = S.pos.length / 3, h = size * 0.5, q = V(), sn3 = V();
  for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
    q.copy(P).addScaledVector(tx, (u - 0.5) * 2 * h).addScaledVector(bx, (v - 0.5) * 2 * h);
    sn3.copy(q).sub(crown).normalize().multiplyScalar(0.55).addScaledVector(lump, 0.45).normalize();
    S.pos.push(q.x, q.y, q.z);
    S.nor.push(sn3.x, sn3.y, sn3.z);
    S.col.push(col[0] * shade, col[1] * shade, col[2] * shade);
    S.leaf.push(1, seed, sway);
    S.luv.push(u, v); S.fn.push(n.x, n.y, n.z);
  }
  S.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}

const lin = (r, g, b) => { const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };

const SPECS = [
  // live oak: short stout trunk, wide low crown, dense dark foliage
  { seed: 31, fork: 1.55, lean: 0.10, r0: 0.25, r1: 0.17, limbs: 5, reach: [1.25, 1.75], top: [2.9, 3.6], limbR: 0.125, twigs: 2,
    cl: [0.95, 1.25], squash: 0.8, cards: 22, size: [0.62, 0.95], crownY: 2.7, crownR: 2.9, caps: [[0.1, 4.2, 0], [-0.75, 3.9, 0.5], [0.6, 3.85, -0.7], [0.2, 3.8, 0.9]],
    bark: lin(0.25, 0.21, 0.17), leaf: lin(0.20, 0.30, 0.10) },
  // cedar elm: taller, more upright, lighter and airier
  { seed: 77, fork: 2.05, lean: 0.16, r0: 0.19, r1: 0.13, limbs: 4, reach: [0.75, 1.15], top: [3.5, 4.3], limbR: 0.095, twigs: 2,
    cl: [0.72, 0.98], squash: 0.95, cards: 21, size: [0.5, 0.8], crownY: 3.1, crownR: 2.5, caps: [[0.1, 4.55, -0.05], [-0.4, 4.0, 0.3]],
    bark: lin(0.30, 0.27, 0.23), leaf: lin(0.31, 0.39, 0.13) },
];

export function treeGeo(variant = 0) {
  const C = SPECS[variant], R = rng(C.seed), S = sink();
  const fork = V(C.lean, C.fork, -C.lean * 0.6);
  limb(S, V(0, -0.05, 0), V(-C.lean * 0.5, C.fork * 0.55, 0.04), fork, C.r0, C.r1, 6, 9, C.bark, 0, 0.1, 0.55);
  const crown = V(0, C.crownY, 0), clusters = [];
  const off = R() * 6.283;
  for (let i = 0; i < C.limbs; i++) {
    const an = off + (i / C.limbs) * 6.283 + (R() - 0.5) * 0.5;
    const rr = C.reach[0] + R() * (C.reach[1] - C.reach[0]), y = C.top[0] + R() * (C.top[1] - C.top[0]);
    const end = V(Math.cos(an) * rr, y, Math.sin(an) * rr);
    const mid = V(Math.cos(an) * rr * 0.75, C.fork + (y - C.fork) * 0.3, Math.sin(an) * rr * 0.75);
    limb(S, fork, mid, end, C.limbR, C.limbR * 0.38, 6, 6, C.bark, 0.1, 0.7);
    clusters.push(end);
    for (let k = 0; k < C.twigs; k++) {
      const t = 0.45 + R() * 0.3, u = 1 - t;
      const from = V().addScaledVector(fork, u * u).addScaledVector(mid, 2 * u * t).addScaledVector(end, t * t);
      const a2 = an + (k ? 1 : -1) * (0.7 + R() * 0.6), r2 = 0.8 + R() * 0.6;
      const e2 = V(from.x + Math.cos(a2) * r2, from.y + 0.35 + R() * 0.75, from.z + Math.sin(a2) * r2);
      const m2 = V().addVectors(from, e2).multiplyScalar(0.5); m2.y -= 0.12;
      limb(S, from, m2, e2, C.limbR * 0.5, C.limbR * 0.2, 3, 5, C.bark, 0.4, 0.9);
      clusters.push(e2);
    }
  }
  for (const c of C.caps) clusters.push(V(c[0], c[1], c[2]));           // fill the top of the crown into a dome
  const d = V(), P = V(), n = V(), rv = V();
  for (const c of clusters) {
    const rc = C.cl[0] + R() * (C.cl[1] - C.cl[0]);
    for (let i = 0; i < C.cards; i++) {
      // a direction on the sphere, thinned out underneath
      let tries = 0;
      do { const z = R() * 2 - 1, a = R() * 6.283, s = Math.sqrt(1 - z * z); d.set(Math.cos(a) * s, z, Math.sin(a) * s); } while (d.y < -0.35 && R() < 0.7 && ++tries < 6);
      const f = 0.42 + 0.58 * Math.cbrt(R());
      P.set(c.x + d.x * rc * f, c.y + d.y * rc * f * C.squash + 0.1, c.z + d.z * rc * f);
      rv.set(R() - 0.5, R() - 0.3, R() - 0.5).normalize();
      n.copy(d).multiplyScalar(0.7).addScaledVector(rv, 0.75).normalize();
      const out = Math.min(Math.hypot(P.x - crown.x, (P.y - crown.y) / C.squash, P.z - crown.z) / C.crownR, 1);
      const under = THREE.MathUtils.clamp((P.y - (C.crownY - 0.7)) / 1.3, 0, 1);
      const shade = (0.42 + 0.58 * THREE.MathUtils.smoothstep(out, 0.3, 0.9)) * (0.62 + 0.38 * under) * (0.88 + R() * 0.24);
      const sway = 0.75 + 0.5 * Math.min((P.y - C.fork) / 2.5, 1);
      card(S, P, n, C.size[0] + R() * (C.size[1] - C.size[0]), R() * 6.283, crown, d, R(), shade, sway, C.leaf);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(S.pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(S.nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(S.col, 3));
  geo.setAttribute('aLeaf', new THREE.Float32BufferAttribute(S.leaf, 3));
  geo.setAttribute('aLuv', new THREE.Float32BufferAttribute(S.luv, 2));
  geo.setAttribute('aFn', new THREE.Float32BufferAttribute(S.fn, 3));
  geo.setIndex(S.idx);
  return geo;
}
