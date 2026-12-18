// Visual effects: CPU-simulated, GPU-instanced particles; explosion lights, shockwaves, scorch decals.
import * as THREE from 'three';
import { G } from './ctx.js';
import { makeParticleMaterial, makeMoundMaterial, shared } from './materials.js';

const MAXP = 7000;
const px = new Float32Array(MAXP), py = new Float32Array(MAXP), pz = new Float32Array(MAXP);
const vx = new Float32Array(MAXP), vy = new Float32Array(MAXP), vz = new Float32Array(MAXP);
const life = new Float32Array(MAXP), maxLife = new Float32Array(MAXP), size = new Float32Array(MAXP), grow = new Float32Array(MAXP);
const rot = new Float32Array(MAXP), vrot = new Float32Array(MAXP), cr = new Float32Array(MAXP), cg = new Float32Array(MAXP), cb = new Float32Array(MAXP);
const er = new Float32Array(MAXP), eg = new Float32Array(MAXP), eb = new Float32Array(MAXP);
const alpha = new Float32Array(MAXP), drag = new Float32Array(MAXP), grav = new Float32Array(MAXP), seedA = new Float32Array(MAXP);
const kind = new Uint8Array(MAXP); // 0 soft alpha, 1 soft additive, 2 hard chip (alpha)
let count = 0;
const rnd = Math.random;
const lin = (r, g, b) => { const c = new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace); return [c.r, c.g, c.b]; };
const DUST = lin(0.47, 0.40, 0.31), SMOKE = lin(0.16, 0.15, 0.14), SMOKE_L = lin(0.45, 0.43, 0.40), TRAIL = lin(0.60, 0.58, 0.55), WATER = lin(0.84, 0.89, 0.93);

function spawn(k, x, y, z, ax, ay, az, sz, gr, lf, a, c0, c1, dr, gv) {
  let i;
  if (count < MAXP) i = count++;
  else i = (Math.random() * MAXP) | 0;
  kind[i] = k; px[i] = x; py[i] = y; pz[i] = z; vx[i] = ax; vy[i] = ay; vz[i] = az;
  size[i] = sz; grow[i] = gr; life[i] = 0; maxLife[i] = lf; alpha[i] = a;
  cr[i] = c0[0]; cg[i] = c0[1]; cb[i] = c0[2]; er[i] = c1[0]; eg[i] = c1[1]; eb[i] = c1[2];
  drag[i] = dr; grav[i] = gv; rot[i] = rnd() * 6.283; vrot[i] = (rnd() - 0.5) * 1.2; seedA[i] = rnd() * 0.98;
}

let meshA, meshB, lights = [], waves = [], decals, decalN = 0, craterN = 0;
const MOUNDS = 200;
let mounds, moundN = 0; const moundData = new Float32Array(MOUNDS * 6);   // x, z, radius, height, yaw, growth 0..1
const bufs = {};
function makeMesh(additive) {
  const g = new THREE.InstancedBufferGeometry();
  const base = new THREE.PlaneGeometry(1, 1);
  g.index = base.index;
  g.setAttribute('position', base.attributes.position);
  g.setAttribute('uv', base.attributes.uv);
  const iPos = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 3), 3);
  const iPar = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  const iCol = new THREE.InstancedBufferAttribute(new Float32Array(MAXP * 4), 4);
  iPos.setUsage(THREE.DynamicDrawUsage); iPar.setUsage(THREE.DynamicDrawUsage); iCol.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('iPos', iPos); g.setAttribute('iPar', iPar); g.setAttribute('iCol', iCol);
  g.instanceCount = 0;
  const m = new THREE.Mesh(g, makeParticleMaterial(additive));
  m.frustumCulled = false;
  m.renderOrder = additive ? 11 : 10;
  return { m, g, iPos, iPar, iCol };
}

export function initFX(scene) {
  bufs.a = makeMesh(false); bufs.b = makeMesh(true);
  meshA = bufs.a.m; meshB = bufs.b.m;
  scene.add(meshA, meshB);
  for (let i = 0; i < 3; i++) {
    const l = new THREE.PointLight(0xffa050, 0, 60, 1.6);
    l.userData.t = 1; l.userData.peak = 0; l.userData.dur = 0.3;
    scene.add(l); lights.push(l);
  }
  const wg = new THREE.SphereGeometry(1, 48, 24);
  for (let i = 0; i < 6; i++) {
    const w = new THREE.Mesh(wg, new THREE.ShaderMaterial({
      // pressure-wave shell: a soft band inside the silhouette (fading out again at the very edge), so standing inside the sphere does not wash the screen out
      uniforms: { uOp: { value: 0 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.0); vN=normalMatrix*normal; vV=-mv.xyz; gl_Position=projectionMatrix*mv; }',
      fragmentShader: 'uniform float uOp; varying vec3 vN; varying vec3 vV; void main(){ float x=1.0-abs(dot(normalize(vN),normalize(vV))); float rim=x*x*x*(1.0-x)*(1.0-x)*9.0; gl_FragColor=vec4(vec3(1.0,0.86,0.66)*rim*uOp,1.0); }',
    }));
    w.visible = false; w.userData.t = 1; w.renderOrder = 12;
    scene.add(w); waves.push(w);
  }
  // scorch decals
  const cv = document.createElement('canvas'); cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  // a hard-burnt heart, a softer halo, and soot thrown outward in streaks of every length
  c.fillStyle = '#000'; c.fillRect(0, 0, 256, 256);
  const gr = c.createRadialGradient(128, 128, 4, 128, 128, 84);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.42, 'rgba(255,255,255,0.92)'); gr.addColorStop(0.7, 'rgba(255,255,255,0.35)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 256, 256);
  c.globalCompositeOperation = 'lighter'; c.lineCap = 'round';
  for (let i = 0; i < 170; i++) {
    const a = Math.random() * 6.283, r0 = 18 + Math.random() * 30, r1 = r0 + 20 + Math.pow(Math.random(), 2.2) * 78;
    c.strokeStyle = `rgba(255,255,255,${0.06 + Math.random() * 0.2})`; c.lineWidth = 1.5 + Math.random() * 7;
    c.beginPath(); c.moveTo(128 + Math.cos(a) * r0, 128 + Math.sin(a) * r0); c.lineTo(128 + Math.cos(a) * Math.min(r1, 124), 128 + Math.sin(a) * Math.min(r1, 124)); c.stroke();
  }
  c.globalCompositeOperation = 'source-over';
  // ragged, soft-edged burn: darker soft blotches (alphaMap reads the green channel)
  for (let i = 0; i < 260; i++) {
    const a = Math.random() * 6.283, r = 30 + Math.random() * 96, rad = 5 + Math.random() * 17;
    const x = 128 + Math.cos(a) * r, y = 128 + Math.sin(a) * r;
    const bg = c.createRadialGradient(x, y, 0, x, y, rad);
    bg.addColorStop(0, `rgba(0,0,0,${0.12 + Math.random() * 0.3})`); bg.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = bg; c.beginPath(); c.arc(x, y, rad, 0, 6.283); c.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  const dg = new THREE.PlaneGeometry(1, 1); dg.rotateX(-Math.PI / 2);
  decals = new THREE.InstancedMesh(dg, new THREE.MeshBasicMaterial({ color: 0x17130f, alphaMap: tex, opacity: 0.8, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }), 64);
  decals.count = 0; decals.frustumCulled = false; decals.renderOrder = 2;
  scene.add(decals);
  // rubble heaps: lumpy domes that rise where a building comes down
  const mg = new THREE.SphereGeometry(1, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2);
  { const p = mg.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); const k = 1 + 0.22 * Math.sin(x * 5.1 + z * 3.3) * Math.cos(z * 4.7 - x * 2.1); p.setXYZ(i, x * k, y * (0.75 + 0.5 * Math.abs(Math.sin(x * 3.7 + z * 6.1))), z * k); } mg.computeVertexNormals(); }
  mounds = new THREE.InstancedMesh(mg, makeMoundMaterial(), MOUNDS);
  mounds.count = 0; mounds.frustumCulled = false; mounds.receiveShadow = true; mounds.castShadow = false;
  mounds.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(mounds);
  G.fx = fx;
}

const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), v3 = new THREE.Vector3(), s3 = new THREE.Vector3(), c4 = new THREE.Color();
export const fx = {
  // a crater in the ground (drawn by the ground shader); the oldest of twelve is filled in again
  crater(x, z, r) {
    const list = shared.uCrater.value;
    // a second burst on the same spot deepens the hole that is there
    for (const c of list) if (c.z > 0 && Math.hypot(c.x - x, c.y - z) < Math.max(c.z, r) * 0.7) { c.z = Math.min(2.4, Math.max(c.z, r) * 1.12); return; }
    list[craterN++ % list.length].set(x, z, r, rnd());
  },
  mound(x, z, r, h, tint) {
    const i = moundN % MOUNDS; moundN++;
    moundData.set([x, z, r, h, rnd() * 6.283, 0], i * 6);
    // crushed masonry: the building's colour, greyed and paled by dust
    c4.setRGB(tint[0] * 0.55 + 0.20, tint[1] * 0.55 + 0.18, tint[2] * 0.55 + 0.15);
    mounds.setColorAt(i, c4); mounds.instanceColor.needsUpdate = true;
    mounds.count = Math.min(moundN, MOUNDS);
  },
  dust(x, y, z, sz, a) {
    spawn(0, x, y, z, (rnd() - 0.5) * 2.2, 0.3 + rnd() * 1.2, (rnd() - 0.5) * 2.2, sz, sz * 0.35, 3 + rnd() * 3.5, 0.15 * a, DUST, DUST, 1.4, 0.25);
  },
  smoke(x, y, z, sz, dark) {
    const c = dark ? SMOKE : SMOKE_L;
    spawn(0, x, y, z, (rnd() - 0.5) * 1.5 + 0.8, 2.2 + rnd() * 2.5, (rnd() - 0.5) * 1.5, sz, sz * 0.5, 2.5 + rnd() * 3, 0.5, c, SMOKE_L, 0.7, 0.6);
  },
  fire(x, y, z, sz) {
    spawn(1, x, y, z, (rnd() - 0.5) * 1.2, 1.8 + rnd() * 2.2, (rnd() - 0.5) * 1.2, sz * 0.8, sz * 0.5, 0.35 + rnd() * 0.45, 0.7, [2.4, 0.95, 0.18], [0.6, 0.07, 0.01], 1.2, 2.5);
  },
  // a burst main: pale spray thrown straight up that arcs over and falls back
  water(x, y, z) {
    spawn(0, x, y, z, (rnd() - 0.5) * 1.7, 9 + rnd() * 3.2, (rnd() - 0.5) * 1.7, 0.2, 0.85, 1.8 + rnd() * 0.5, 0.34, WATER, WATER, 0.25, -9.8);
  },
  trail(x, y, z) {
    spawn(0, x, y, z, (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 0.6 + 0.3, (rnd() - 0.5) * 0.6, 0.35, 0.9, 1.4 + rnd() * 1.2, 0.34, TRAIL, TRAIL, 0.8, 0.2);
    if (rnd() < 0.5) spawn(1, x, y, z, 0, 0, 0, 0.5, -0.5, 0.12, 0.9, [6, 3, 0.8], [2, 0.4, 0.05], 0, 0);
  },
  glass(x, y, z, w, h, nx, nz, bx, by, bz) {
    let dx = x - bx, dz = z - bz;
    const sgn = dx * nx + dz * nz >= 0 ? 1 : -1;
    const n = Math.min(14, 4 + ((w * h * 2) | 0));
    for (let i = 0; i < n; i++) {
      const u = (rnd() - 0.5) * w, v = (rnd() - 0.5) * h;
      const sp = 2 + rnd() * 6;
      spawn(2, x - nz * u, y + v, z + nx * u, nx * sgn * sp + (rnd() - 0.5) * 2, rnd() * 2.5, nz * sgn * sp + (rnd() - 0.5) * 2, 0.06 + rnd() * 0.12, 0, 1.6 + rnd() * 1.6, 0.9, [0.62, 0.74, 0.80], [0.30, 0.36, 0.40], 0.2, -12);
    }
  },
  // hot metal thrown off a cut: bright, quick, falling
  sparks(x, y, z, n, nx, ny, nz) {
    for (let i = 0; i < n; i++) {
      const s = 2 + rnd() * 6;
      spawn(1, x, y, z, nx * s + (rnd() - 0.5) * 5, ny * s + (rnd() - 0.5) * 5 + 1.5, nz * s + (rnd() - 0.5) * 5, 0.035 + rnd() * 0.05, -0.03, 0.25 + rnd() * 0.5, 1, [9, 5.5, 1.6], [3, 0.6, 0.1], 0.4, -11);
    }
  },
  // the torch flame: a short blue-white jet along a direction
  jet(x, y, z, dx, dy, dz, len) {
    const s = Math.min(len, 3.6) / 0.16;
    spawn(1, x, y, z, dx * s + (rnd() - 0.5) * 1.2, dy * s + (rnd() - 0.5) * 1.2, dz * s + (rnd() - 0.5) * 1.2, 0.07, 0.9, 0.16, 0.8, [2.2, 3.4, 7], [2.4, 0.9, 0.2], 0.5, 1.5);
  },
  pebbles(x, y, z, n, sp, col) {
    for (let i = 0; i < n; i++) {
      const a = rnd() * 6.283, e = rnd() * 1.4 - 0.2, s = sp * (0.3 + rnd() * 0.9);
      spawn(2, x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 2, Math.sin(a) * Math.cos(e) * s, 0.04 + rnd() * 0.11, 0, 1.8 + rnd() * 2, 1, col, col, 0.15, -12);
    }
  },
  muzzle(x, y, z, dx, dy, dz, big) {
    for (let i = 0; i < (big ? 8 : 4); i++) spawn(1, x + dx * i * 0.12, y + dy * i * 0.12, z + dz * i * 0.12, dx * 6 + (rnd() - 0.5) * 3, dy * 6 + (rnd() - 0.5) * 3, dz * 6 + (rnd() - 0.5) * 3, big ? 0.7 : 0.35, 2, 0.09 + rnd() * 0.07, 1, [7, 4, 1.4], [2, 0.5, 0.1], 3, 0);
    for (let i = 0; i < (big ? 8 : 2); i++) spawn(0, x - dx * (big ? 1.2 : -0.4), y - dy * (big ? 1 : -0.4), z - dz * (big ? 1.2 : -0.4), -dx * (big ? 9 : -5) * rnd() + (rnd() - 0.5) * 1.5, 0.4 + rnd() * 0.6, -dz * (big ? 9 : -5) * rnd() + (rnd() - 0.5) * 1.5, big ? 0.45 : 0.22, big ? 1.4 : 0.7, 0.6 + rnd() * 0.6, big ? 0.26 : 0.16, TRAIL, TRAIL, 2.5, 0.3);
    this.light(x, y, z, big ? 16 : 9, 0.08);
  },
  light(x, y, z, peak, dur) {
    let best = lights[0];
    for (const l of lights) if (l.userData.t >= 1) { best = l; break; } else if (l.intensity < best.intensity) best = l;
    best.position.set(x, y, z); best.userData.t = 0; best.userData.peak = peak; best.userData.dur = dur; best.intensity = peak;
  },
  explosion(x, y, z, R) {
    const k = R / 10;
    spawn(1, x, y, z, 0, 0, 0, R * 0.36, R * 2.2, 0.08, 0.7, [2.6, 1.9, 1.0], [1.3, 0.5, 0.12], 0, 0);
    for (let i = 0; i < 20; i++) {
      const a = rnd() * 6.283, e = rnd() * 1.6 - 0.3, s = R * (0.7 + rnd() * 1.8);
      spawn(1, x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 1, Math.sin(a) * Math.cos(e) * s, R * (0.10 + rnd() * 0.11), R * 0.34, 0.3 + rnd() * 0.4, 0.75, [2.6, 1.0, 0.2], [0.5, 0.06, 0.01], 3.2, 2);
    }
    for (let i = 0; i < 16; i++) {
      const a = rnd() * 6.283, e = rnd() * 1.5 - 0.1, s = R * (0.25 + rnd() * 0.7);
      spawn(0, x, y + 0.5, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s + 1.5, Math.sin(a) * Math.cos(e) * s, R * (0.3 + rnd() * 0.25), R * 0.35, 2.6 + rnd() * 3.2, 0.62, SMOKE, SMOKE_L, 1.5, 0.7);
    }
    for (let i = 0; i < 18; i++) {
      const a = (i / 18) * 6.283 + rnd() * 0.3, s = R * (0.9 + rnd() * 0.8);
      spawn(0, x + Math.cos(a) * R * 0.2, Math.max(y * 0.4, 0.4), z + Math.sin(a) * R * 0.2, Math.cos(a) * s, 0.4 + rnd(), Math.sin(a) * s, R * 0.3, R * 0.45, 2.5 + rnd() * 3, 0.2, DUST, DUST, 1.8, 0.15);
    }
    for (let i = 0; i < 30; i++) {
      const a = rnd() * 6.283, e = rnd() * 1.5, s = R * (1.5 + rnd() * 2.5);
      spawn(1, x, y, z, Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s, Math.sin(a) * Math.cos(e) * s, 0.09 + rnd() * 0.1, 0, 0.5 + rnd() * 0.9, 1, [8, 4, 1], [3, 0.5, 0.05], 0.6, -9);
    }
    this.pebbles(x, y + 0.3, z, 22, R * 1.4, [0.09, 0.05, 0.04]);
    this.light(x, y + 1.8, z, 48 * k * k, 0.26);
    for (const w of waves) if (w.userData.t >= 1) { w.position.set(x, y, z); w.userData.t = 0; w.userData.R = R * 1.5; w.visible = true; break; }
    if (y < R * 0.55) {
      const i = decalN % 64; decalN++;
      const s = Math.min(R, 7.5) * (0.75 + rnd() * 0.3);   // the scorch is as wide as the fireball, not as the bang carries
      q4.setFromAxisAngle(v3.set(0, 1, 0), rnd() * 6.283);
      m4.compose(v3.set(x, 0.02, z), q4, s3.set(s, 1, s));
      decals.setMatrixAt(i, m4);
      decals.count = Math.min(decalN, 64);
      decals.instanceMatrix.needsUpdate = true;
    }
  },
  update(dt) {
    // heaps rise over a couple of seconds as the debris settles
    let grew = false;
    for (let i = 0; i < mounds.count; i++) {
      const o = i * 6; if (moundData[o + 5] >= 1) continue;
      const g = moundData[o + 5] = Math.min(1, moundData[o + 5] + dt / 2.4), e = g * g * (3 - 2 * g);
      q4.setFromAxisAngle(v3.set(0, 1, 0), moundData[o + 4]);
      m4.compose(v3.set(moundData[o], -0.02, moundData[o + 1]), q4, s3.set(moundData[o + 2] * (0.55 + 0.45 * e), Math.max(moundData[o + 3] * e, 0.001), moundData[o + 2] * (0.55 + 0.45 * e)));
      mounds.setMatrixAt(i, m4); grew = true;
    }
    if (grew) mounds.instanceMatrix.needsUpdate = true;
    // lights + shockwaves
    for (const l of lights) {
      if (l.userData.t < 1) { l.userData.t += dt / l.userData.dur; const k = Math.max(1 - l.userData.t, 0); l.intensity = l.userData.peak * k * k; } else l.intensity = 0;
    }
    for (const w of waves) {
      if (w.userData.t < 1) {
        w.userData.t += dt / 0.38;
        const t = Math.min(w.userData.t, 1), r = w.userData.R * (0.15 + 0.85 * Math.sqrt(t));
        w.scale.setScalar(r); w.material.uniforms.uOp.value = 0.22 * (1 - t) * (1 - t);
        if (t >= 1) w.visible = false;
      }
    }
    const A = bufs.a, B = bufs.b;
    const ap = A.iPos.array, aq = A.iPar.array, ac = A.iCol.array, bp = B.iPos.array, bq = B.iPar.array, bc = B.iCol.array;
    let na = 0, nb = 0;
    for (let i = 0; i < count; ) {
      life[i] += dt;
      const t = life[i] / maxLife[i];
      if (t >= 1) {
        count--;
        if (i !== count) {
          kind[i] = kind[count]; px[i] = px[count]; py[i] = py[count]; pz[i] = pz[count]; vx[i] = vx[count]; vy[i] = vy[count]; vz[i] = vz[count];
          life[i] = life[count]; maxLife[i] = maxLife[count]; size[i] = size[count]; grow[i] = grow[count]; rot[i] = rot[count]; vrot[i] = vrot[count];
          cr[i] = cr[count]; cg[i] = cg[count]; cb[i] = cb[count]; er[i] = er[count]; eg[i] = eg[count]; eb[i] = eb[count];
          alpha[i] = alpha[count]; drag[i] = drag[count]; grav[i] = grav[count]; seedA[i] = seedA[count];
        }
        continue;
      }
      const d = Math.max(1 - drag[i] * dt, 0);
      vx[i] *= d; vz[i] *= d; vy[i] = vy[i] * d + grav[i] * dt;
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
      const k = kind[i];
      if (k === 2 && py[i] < 0.04) { py[i] = 0.04; vy[i] = -vy[i] * 0.25; vx[i] *= 0.5; vz[i] *= 0.5; vrot[i] *= 0.4; if (Math.abs(vy[i]) < 0.6) { vy[i] = 0; grav[i] = 0; vx[i] = vz[i] = 0; } }
      else if (py[i] < 0.1 && k === 0) { py[i] = 0.1; if (vy[i] < 0) vy[i] = 0; }
      size[i] += grow[i] * dt; rot[i] += vrot[i] * dt;
      let a;
      if (k === 0) a = alpha[i] * Math.min(t * 8, 1) * (1 - t) * (1 - t * 0.3);
      else if (k === 1) a = alpha[i] * (1 - t);
      else a = alpha[i] * Math.min((1 - t) * 4, 1);
      const r = cr[i] + (er[i] - cr[i]) * t, g = cg[i] + (eg[i] - cg[i]) * t, b = cb[i] + (eb[i] - cb[i]) * t;
      if (k === 1) {
        const o = nb * 3, o4 = nb * 4;
        bp[o] = px[i]; bp[o + 1] = py[i]; bp[o + 2] = pz[i];
        bq[o4] = Math.max(size[i], 0.01); bq[o4 + 1] = rot[i]; bq[o4 + 2] = seedA[i]; bq[o4 + 3] = t;   // w carries the age for the flame shader
        bc[o4] = r; bc[o4 + 1] = g; bc[o4 + 2] = b; bc[o4 + 3] = a; nb++;
      } else {
        const o = na * 3, o4 = na * 4;
        ap[o] = px[i]; ap[o + 1] = py[i]; ap[o + 2] = pz[i];
        aq[o4] = size[i]; aq[o4 + 1] = rot[i]; aq[o4 + 2] = (k === 2 ? 1 : 0) + seedA[i]; aq[o4 + 3] = k === 2 ? 0.6 : 1;
        // sunlit side of dust/smoke reads warm
        ac[o4] = r * 1.12; ac[o4 + 1] = g * 1.03; ac[o4 + 2] = b * 0.94; ac[o4 + 3] = a; na++;
      }
      i++;
    }
    for (const [M, n] of [[A, na], [B, nb]]) {
      M.g.instanceCount = n;
      if (n) {
        M.iPos.addUpdateRange(0, n * 3); M.iPar.addUpdateRange(0, n * 4); M.iCol.addUpdateRange(0, n * 4);
        M.iPos.needsUpdate = M.iPar.needsUpdate = M.iCol.needsUpdate = true;
      }
      M.m.visible = n > 0;
    }
  },
  count: () => count,
};
