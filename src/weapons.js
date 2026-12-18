// Weapons: rocket launcher, automatic grenade launcher, remote satchel charges, heavy machine gun, bunker-buster
// rocket and an artillery fire mission; procedural viewmodels.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { G, GRP_RAY, GRP_GREN, CODE_VEH, CODE_PROP } from './ctx.js';
import { qRot, clamp } from './util.js';
import { player, input } from './player.js';
import { segPose, inBreach, segRoot, segKind, pierce } from './segs.js';
import { SUN_DIR } from './materials.js';

export const WEAPONS = [
  { name: 'HEAVY ROCKET LAUNCHER', short: 'RPG', cd: 0.85, R: 10.5, P: 265, B: 1.05 },
  { name: 'AUTO GRENADE LAUNCHER', short: 'MGL', cd: 0.2, R: 6.5, P: 170, B: 0.5 },
  { name: 'REMOTE SATCHEL CHARGE', short: 'C4', cd: 0.42, R: 9, P: 430, B: 2.3 },
  // .50 calibre: no blast to speak of. It chips masonry, goes through brick, glass and cars, and saws its way
  // through a wall only with a long burst on one spot.
  { name: '.50 HEAVY MACHINE GUN', short: 'HMG', cd: 0.105, R: 0.35, P: 40, B: 0.14 },
  // tandem warhead: a small charge holes the outer wall, the main charge goes off a few metres inside
  { name: 'BUNKER-BUSTER ROCKET', short: 'BKR', cd: 1.7, R: 12, P: 380, B: 1.5 },
  // four 155 mm shells on the marked spot, from above
  { name: 'ARTILLERY FIRE MISSION', short: 'ARTY', cd: 11, R: 15, P: 520, B: 2.6 },
  // tools (src/tools.js): no blast at all
  { name: 'STRUCTURAL CUTTER', short: 'CUT', cd: 0.1, tool: true },
  { name: 'BREACHING TORCH', short: 'TORCH', cd: 0.1, tool: true },
  { name: 'GRAVITY GUN', short: 'GRAV', cd: 0.1, tool: true },
  { name: 'PORTAL GUN', short: 'GATE', cd: 0.1, tool: true },
];
export const W = { cur: 0, next: -1, sw: 0, cd: 0, recoil: 0, charges: [], rockets: [], grenades: [], bullets: [], shells: [], missions: [], shots: 0, swayX: 0, swayY: 0, flash: 0, drum: 0, press: 0, cds: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

let vmScene, vmCam, vmGroups = [], vmLight, flashMesh, ledMat;
const mats = {};
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), up = new THREE.Vector3(), muz = new THREE.Vector3(), dir = new THREE.Vector3(), tmp = new THREE.Vector3();
const rnd = Math.random;

function M(parent, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z); m.rotation.set(rx, ry, rz);
  parent.add(m);
  return m;
}
const cyl = (r1, r2, h, n = 18) => new THREE.CylinderGeometry(r1, r2, h, n);
const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
const H = Math.PI / 2;
// the parts kit, for the tool viewmodels built in src/tools.js
export const vmKit = { M, cyl, box, rbox: null, turned, between: null, hand: null, mats, H };
export function addVM(g) { g.visible = false; vmGroups.push(g); vmScene.add(g); }

// lathe profile given as [radius, distance forward]; the result points down -z like the weapons do
function turned(pts, seg = 28) {
  const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(p[0], p[1])), seg);
  g.rotateX(-H);
  return g;
}
const rbox = (x, y, z, r) => new RoundedBoxGeometry(x, y, z, 3, r);
vmKit.rbox = rbox;
const UPV = new THREE.Vector3(0, 1, 0);
// tapered limb or rod from a to b
function between(parent, a, b, r1, r2, mat, seg = 14) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), L = d.length();
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r2, r1, L, seg), mat);
  m.position.copy(A).addScaledVector(d, 0.5);
  m.quaternion.setFromUnitVectors(UPV, d.normalize());
  parent.add(m);
  return m;
}
// a gloved hand closed round a grip at the origin: fingers across the front (-z), thumb on the `side`, wrist toward `wrist`
function hand(parent, x, y, z, side, wrist, rx = 0) {
  const h = new THREE.Group(); h.position.set(x, y, z); h.rotation.x = rx; parent.add(h);
  M(h, rbox(0.074, 0.086, 0.088, 0.03), mats.glove, 0, 0, 0.012);
  for (let i = 0; i < 4; i++) M(h, new THREE.CapsuleGeometry(0.0118, 0.046, 4, 10), mats.glove, 0, 0.031 - i * 0.021, -0.036 - (i === 0 || i === 3 ? 0 : 0.004), 0, 0, H);
  M(h, new THREE.CapsuleGeometry(0.013, 0.04, 4, 10), mats.glove, side * 0.04, 0.03, 0.0, H * 0.8, 0, 0);
  M(h, cyl(0.036, 0.041, 0.035, 16), mats.gloveCuff, 0, -0.02, 0.058, H * 0.75);
  const w = new THREE.Vector3(...wrist);
  between(h, [0, -0.03, 0.062], [w.x, w.y, w.z], 0.038, 0.052, mats.sleeve, 16);
  return h;
}
vmKit.between = between; vmKit.hand = hand;
// what the metal of the viewmodels mirrors: a small sky with a sun in it
function vmEnvironment() {
  const es = new THREE.Scene();
  const sg = new THREE.SphereGeometry(5, 24, 12), col = [], p = sg.attributes.position;
  for (let k = 0; k < p.count; k++) {
    const y = p.getY(k) / 5, t = Math.pow(Math.max(y, 0), 0.5);
    if (y < -0.04) col.push(0.20, 0.17, 0.14);
    else col.push(1.25 - 0.95 * t, 1.0 - 0.52 * t, 0.74 + 0.22 * t);
  }
  sg.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  es.add(new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(26, 20, 13) }));
  sun.position.set(-3.2, 2.4, -2.2); es.add(sun);
  const pm = new THREE.PMREMGenerator(G.renderer);
  const tex = pm.fromScene(es, 0.04).texture;
  pm.dispose();
  return tex;
}

function buildViewmodels() {
  vmScene = new THREE.Scene();
  vmCam = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.02, 10);
  vmScene.add(new THREE.HemisphereLight(0xbfd4ff, 0x8a6a48, 0.9));
  vmLight = new THREE.DirectionalLight(0xffd3a0, 3.0);
  vmScene.add(vmLight);
  try { vmScene.environment = vmEnvironment(); vmScene.environmentIntensity = 0.75; } catch (e) { /* no reflections, still lit */ }
  const std = (color, roughness, metalness) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  mats.olive = std(0x4a5234, 0.52, 0.35);
  mats.oliveD = std(0x2e3423, 0.58, 0.35);
  mats.black = std(0x18181b, 0.48, 0.15);
  mats.rubber = std(0x101012, 0.85, 0.0);
  mats.steel = std(0x6c7076, 0.34, 0.9);
  mats.wood = std(0x5a3a22, 0.5, 0.0);
  mats.tan = std(0x8f7c56, 0.9, 0.0);
  mats.strap = std(0x3a3f2a, 0.92, 0.0);
  mats.red = std(0x9b1c14, 0.45, 0.1);
  mats.glove = std(0x26221e, 0.78, 0.0);
  mats.gloveCuff = std(0x1a1816, 0.9, 0.0);
  mats.sleeve = std(0x56503a, 0.96, 0.0);
  mats.brass = std(0xb08d3c, 0.32, 0.9);
  mats.lens = std(0x0b1220, 0.06, 0.95);
  // walnut grain on the wooden furniture
  mats.wood.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vOp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvOp=position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vOp;')
      .replace('#include <map_fragment>', '{ float u=vOp.z+vOp.y; float g=sin(u*150.+sin(u*21.+vOp.x*60.)*2.6+sin(vOp.x*33.)*1.4); diffuseColor.rgb*=0.90+0.10*g; diffuseColor.rgb*=0.96+0.04*sin(u*700.); }');
  };
  ledMat = new THREE.MeshBasicMaterial({ color: 0xff2010 });

  // ---- 1: heavy rocket launcher (shoulder tube) ----
  const rl = new THREE.Group();
  M(rl, cyl(0.055, 0.055, 1.0, 28), mats.olive, 0, 0, 0, H);
  M(rl, turned([[0.055, 0.46], [0.063, 0.48], [0.067, 0.52], [0.067, 0.565], [0.061, 0.58], [0.050, 0.58]]), mats.oliveD);          // muzzle collar
  M(rl, turned([[0.055, -0.47], [0.060, -0.49], [0.096, -0.635], [0.101, -0.655], [0.095, -0.662], [0.052, -0.50]]), mats.oliveD);    // venturi bell
  M(rl, turned([[0.056, -0.02], [0.0655, 0.0], [0.0655, 0.22], [0.056, 0.24]]), mats.wood);                                           // heat shield
  for (const f of [0.03, 0.11, 0.19]) M(rl, cyl(0.0668, 0.0668, 0.009, 28), mats.steel, 0, 0, -f, H);
  for (const f of [-0.15, 0.33]) {
    M(rl, cyl(0.0595, 0.0595, 0.034, 28), mats.black, 0, 0, -f, H);
    M(rl, rbox(0.022, 0.018, 0.026, 0.004), mats.black, 0, 0.064, -f);
    M(rl, cyl(0.004, 0.004, 0.03, 8), mats.steel, 0, 0.07, -f, 0, 0, H);
  }
  for (const f of [-0.33, 0.40]) M(rl, new THREE.TorusGeometry(0.014, 0.003, 6, 14), mats.steel, 0, -0.066, -f, 0, H, 0);            // sling loops
  const head = new THREE.Group(); rl.add(head); head.position.set(0, 0, -0.6);
  M(head, turned([[0.038, -0.08], [0.047, -0.06], [0.047, 0.02], [0.050, 0.03], [0.050, 0.09], [0.045, 0.14], [0.032, 0.185], [0.016, 0.212], [0.0, 0.22]], 24), mats.olive);
  M(head, cyl(0.0478, 0.0478, 0.013, 24), mats.red, 0, 0, 0.012, H);
  M(head, new THREE.SphereGeometry(0.011, 12, 8), mats.steel, 0, 0, -0.214);
  rl.userData.head = head;
  M(rl, rbox(0.036, 0.135, 0.052, 0.012), mats.black, 0, -0.118, -0.02, 0.25);                                                        // pistol grip
  M(rl, new THREE.TorusGeometry(0.03, 0.0042, 6, 16, Math.PI), mats.steel, 0, -0.058, -0.082, Math.PI, H, 0);                         // trigger guard
  M(rl, rbox(0.006, 0.024, 0.009, 0.002), mats.steel, 0, -0.072, -0.076, 0.3);
  M(rl, rbox(0.033, 0.118, 0.048, 0.012), mats.wood, 0, -0.108, -0.27, -0.1);                                                         // fore grip
  // optical sight on the left of the tube
  M(rl, rbox(0.022, 0.034, 0.085, 0.005), mats.black, -0.062, 0.058, -0.12);
  M(rl, cyl(0.021, 0.021, 0.14, 18), mats.black, -0.062, 0.1, -0.12, H);
  M(rl, turned([[0.021, 0.06], [0.027, 0.075], [0.027, 0.105], [0.024, 0.108]], 18), mats.black, -0.062, 0.1, -0.12);
  M(rl, turned([[0.021, -0.06], [0.0245, -0.068], [0.0245, -0.095], [0.02, -0.097]], 18), mats.rubber, -0.062, 0.1, -0.12);
  M(rl, new THREE.CircleGeometry(0.0195, 18), mats.lens, -0.062, 0.1, -0.026);
  M(rl, cyl(0.009, 0.009, 0.014, 10), mats.steel, -0.062, 0.127, -0.12);
  M(rl, rbox(0.006, 0.05, 0.01, 0.002), mats.steel, 0, 0.08, -0.5);                                                                   // front post
  hand(rl, 0.004, -0.128, 0.004, -1, [0.07, -0.19, 0.34], 0.2);
  hand(rl, 0, -0.122, -0.262, 1, [-0.24, -0.2, 0.2], -0.1);
  rl.userData.base = new THREE.Vector3(0.33, -0.27, -0.88);
  rl.userData.muzzle = new THREE.Vector3(0, 0, -0.7);

  // ---- 2: six-shot revolving grenade launcher ----
  const gl = new THREE.Group();
  M(gl, cyl(0.044, 0.044, 0.34, 22), mats.black, 0, 0.02, -0.34, H);
  M(gl, turned([[0.044, 0.13], [0.051, 0.14], [0.053, 0.165], [0.049, 0.175], [0.036, 0.175]], 22), mats.steel, 0, 0.02, -0.34);     // muzzle ring
  for (const f of [0.0, 0.06]) M(gl, cyl(0.0462, 0.0462, 0.012, 22), mats.steel, 0, 0.02, -0.26 - f, H);
  const drum = new THREE.Group(); gl.add(drum); drum.position.set(0, -0.012, -0.08);
  M(drum, turned([[0.0, -0.088], [0.086, -0.088], [0.092, -0.08], [0.092, 0.08], [0.086, 0.088], [0.0, 0.088]], 28), mats.steel);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    M(drum, cyl(0.026, 0.026, 0.178, 14), mats.black, Math.cos(a) * 0.056, Math.sin(a) * 0.056, 0, H);
    M(drum, cyl(0.022, 0.022, 0.012, 14), mats.brass, Math.cos(a) * 0.056, Math.sin(a) * 0.056, 0.086, H);
    M(drum, new THREE.CapsuleGeometry(0.0075, 0.125, 3, 8), mats.black, Math.cos(a + 0.52) * 0.092, Math.sin(a + 0.52) * 0.092, 0, H);   // flutes
  }
  gl.userData.drum = drum;
  M(gl, rbox(0.05, 0.1, 0.24, 0.012), mats.black, 0, -0.01, 0.12);
  M(gl, rbox(0.038, 0.03, 0.5, 0.006), mats.black, 0, 0.086, -0.05);                                                                  // top rail
  for (let k = 0; k < 14; k++) M(gl, box(0.04, 0.007, 0.014), mats.black, 0, 0.104, -0.27 + k * 0.032);
  // reflex sight
  M(gl, rbox(0.036, 0.016, 0.06, 0.004), mats.black, 0, 0.114, 0.02);
  M(gl, rbox(0.036, 0.042, 0.008, 0.003), mats.black, 0, 0.14, -0.006);
  M(gl, new THREE.PlaneGeometry(0.026, 0.03), new THREE.MeshStandardMaterial({ color: 0x9fc4d8, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.28, side: THREE.DoubleSide }), 0, 0.142, -0.0015);
  M(gl, new THREE.SphereGeometry(0.0016, 6, 4), ledMat, 0, 0.142, -0.001);
  M(gl, cyl(0.02, 0.02, 0.05, 14), mats.black, 0, 0.115, -0.2, H);
  M(gl, cyl(0.017, 0.017, 0.34, 14), mats.black, 0, 0.0, 0.38, H);                                                                    // stock tube
  M(gl, rbox(0.04, 0.11, 0.032, 0.012), mats.rubber, 0, -0.02, 0.555);
  M(gl, rbox(0.037, 0.125, 0.05, 0.013), mats.black, 0, -0.11, 0.14, 0.3);                                                            // pistol grip
  M(gl, new THREE.TorusGeometry(0.03, 0.0042, 6, 16, Math.PI), mats.steel, 0, -0.058, 0.075, Math.PI, H, 0);
  M(gl, rbox(0.034, 0.115, 0.045, 0.012), mats.black, 0, -0.072, -0.28, -0.15);                                                       // fore grip
  hand(gl, 0.004, -0.12, 0.158, -1, [0.07, -0.2, 0.36], 0.26);
  hand(gl, 0, -0.088, -0.272, 1, [-0.24, -0.22, 0.2], -0.15);
  gl.userData.base = new THREE.Vector3(0.28, -0.235, -0.64);
  gl.userData.muzzle = new THREE.Vector3(0, 0.02, -0.55);

  // ---- 3: satchel charge + detonator ----
  const c4 = new THREE.Group();
  const sat = new THREE.Group(); c4.add(sat); sat.rotation.set(-0.5, 0.35, 0.1);
  M(sat, rbox(0.2, 0.13, 0.072, 0.016), mats.tan, 0, 0, 0);
  M(sat, rbox(0.206, 0.02, 0.078, 0.004), mats.strap, 0, 0.035, 0);
  M(sat, rbox(0.206, 0.02, 0.078, 0.004), mats.strap, 0, -0.035, 0);
  M(sat, rbox(0.02, 0.136, 0.078, 0.004), mats.strap, -0.06, 0, 0);
  for (const sy of [0.035, -0.035]) M(sat, rbox(0.016, 0.026, 0.006, 0.002), mats.brass, -0.02, sy, 0.04);                             // buckles
  M(sat, rbox(0.072, 0.046, 0.03, 0.006), mats.black, 0.04, 0.0, 0.045);
  M(sat, cyl(0.0035, 0.0035, 0.05, 8), mats.steel, 0.07, 0.035, 0.045);
  M(sat, new THREE.SphereGeometry(0.005, 8, 6), mats.black, 0.07, 0.06, 0.045);
  M(sat, new THREE.SphereGeometry(0.006, 10, 8), ledMat, 0.022, 0.006, 0.062);
  between(sat, [0.005, 0.002, 0.058], [-0.05, -0.03, 0.04], 0.0028, 0.0028, mats.red, 6);
  between(sat, [0.005, -0.008, 0.058], [-0.045, -0.045, 0.04], 0.0028, 0.0028, mats.black, 6);
  hand(sat, 0.02, -0.098, -0.014, -1, [0.05, -0.3, 0.2]);
  const det = new THREE.Group(); c4.add(det); det.position.set(-0.45, 0.01, 0.0); det.rotation.set(-0.35, -0.35, 0.12);
  M(det, rbox(0.05, 0.12, 0.036, 0.01), mats.oliveD, 0, 0, 0);
  M(det, cyl(0.014, 0.014, 0.012, 14), mats.red, 0, 0.03, 0.022, H);
  M(det, cyl(0.017, 0.017, 0.006, 14), mats.black, 0, 0.03, 0.018, H);
  M(det, rbox(0.028, 0.012, 0.004, 0.002), mats.steel, 0, -0.012, 0.019);
  M(det, cyl(0.003, 0.003, 0.07, 6), mats.steel, 0.018, 0.095, 0);
  M(det, new THREE.SphereGeometry(0.0045, 8, 6), mats.black, 0.018, 0.13, 0);
  hand(det, 0, -0.066, -0.004, 1, [-0.03, -0.3, 0.18]);
  c4.userData.det = det; c4.userData.sat = sat;
  c4.userData.base = new THREE.Vector3(0.24, -0.19, -0.48);
  c4.userData.muzzle = new THREE.Vector3(0, 0, -0.1);

  // ---- 4: .50 heavy machine gun, carried at the hip ----
  const mg = new THREE.Group();
  M(mg, rbox(0.085, 0.105, 0.46, 0.012), mats.black, 0, 0, 0.02);                                                                     // receiver
  M(mg, rbox(0.07, 0.02, 0.36, 0.006), mats.steel, 0, 0.062, 0.0);                                                                    // top cover
  M(mg, cyl(0.034, 0.034, 0.30, 18), mats.black, 0, 0.005, -0.36, H);                                                                 // barrel support
  for (let k = 0; k < 4; k++) for (let j = 0; j < 6; j++) { const a = (j / 6) * Math.PI * 2; M(mg, cyl(0.0085, 0.0085, 0.012, 8), mats.rubber, Math.cos(a) * 0.031, 0.005 + Math.sin(a) * 0.031, -0.26 - k * 0.06, H * (Math.abs(Math.cos(a)) > 0.5 ? 0 : 1), 0, a); }
  M(mg, cyl(0.019, 0.021, 0.62, 16), mats.steel, 0, 0.005, -0.78, H);                                                                 // barrel
  M(mg, turned([[0.019, 0.0], [0.03, 0.01], [0.03, 0.07], [0.022, 0.08], [0.012, 0.08]], 16), mats.black, 0, 0.005, -1.09);           // muzzle brake
  M(mg, rbox(0.012, 0.03, 0.2, 0.004), mats.black, 0, 0.09, -0.34);                                                                   // carry handle
  M(mg, cyl(0.011, 0.011, 0.06, 8), mats.black, 0, 0.065, -0.26); M(mg, cyl(0.011, 0.011, 0.06, 8), mats.black, 0, 0.065, -0.42);
  // ammunition box on the left, the belt running up into the feed tray
  M(mg, rbox(0.11, 0.15, 0.2, 0.008), mats.oliveD, -0.105, -0.07, 0.0);
  M(mg, rbox(0.114, 0.012, 0.204, 0.004), mats.olive, -0.105, 0.008, 0.0);
  const belt = new THREE.Group(); mg.add(belt); belt.position.set(-0.062, 0.03, 0.0);
  for (let k = 0; k < 5; k++) {
    M(belt, cyl(0.0085, 0.0085, 0.062, 8), mats.brass, -k * 0.019 + 0.02, 0.012 - k * k * 0.0035, 0, H);
    M(belt, new THREE.ConeGeometry(0.0085, 0.03, 8), mats.steel, -k * 0.019 + 0.02, 0.012 - k * k * 0.0035, -0.046, -H);
  }
  mg.userData.belt = belt;
  M(mg, rbox(0.03, 0.036, 0.05, 0.006), mats.steel, 0.058, 0.0, 0.07);                                                                // charging handle
  M(mg, rbox(0.036, 0.12, 0.05, 0.012), mats.black, 0, -0.105, 0.2, 0.28);                                                            // pistol grip
  M(mg, new THREE.TorusGeometry(0.03, 0.0042, 6, 16, Math.PI), mats.steel, 0, -0.058, 0.135, Math.PI, H, 0);
  M(mg, rbox(0.05, 0.075, 0.2, 0.012), mats.black, 0, -0.03, 0.34);                                                                   // butt
  M(mg, rbox(0.058, 0.12, 0.03, 0.01), mats.rubber, 0, -0.02, 0.45);
  M(mg, rbox(0.034, 0.11, 0.045, 0.012), mats.black, 0, -0.085, -0.3, -0.12);                                                         // fore grip
  hand(mg, 0.004, -0.118, 0.216, -1, [0.07, -0.2, 0.34], 0.24);
  hand(mg, 0, -0.1, -0.294, 1, [-0.24, -0.2, 0.2], -0.12);
  mg.userData.base = new THREE.Vector3(0.26, -0.25, -0.6);
  mg.userData.muzzle = new THREE.Vector3(0, 0.005, -1.2);

  // ---- 5: bunker-buster launcher: a heavier tube with a long steel-nosed round ----
  const bb = new THREE.Group();
  M(bb, cyl(0.066, 0.066, 1.08, 28), mats.tan, 0, 0, 0.02, H);
  M(bb, turned([[0.066, 0.5], [0.074, 0.52], [0.078, 0.56], [0.078, 0.60], [0.07, 0.615], [0.06, 0.615]]), mats.black);
  M(bb, turned([[0.066, -0.5], [0.072, -0.52], [0.108, -0.66], [0.112, -0.68], [0.106, -0.686], [0.062, -0.53]]), mats.black);
  for (const f of [-0.3, -0.05, 0.3]) M(bb, cyl(0.0695, 0.0695, 0.03, 28), mats.black, 0, 0, -f, H);
  M(bb, rbox(0.03, 0.02, 0.5, 0.005), mats.black, 0, 0.074, -0.05);                                                                   // rail
  const head2 = new THREE.Group(); bb.add(head2); head2.position.set(0, 0, -0.63);
  M(head2, turned([[0.05, -0.1], [0.058, -0.08], [0.058, 0.10], [0.05, 0.13], [0.05, 0.24], [0.04, 0.30], [0.018, 0.36], [0.0, 0.37]], 24), mats.steel);
  M(head2, cyl(0.0586, 0.0586, 0.03, 24), new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.5 }), 0, 0, -0.02, H);
  M(head2, cyl(0.0586, 0.0586, 0.012, 24), mats.black, 0, 0, 0.05, H);
  bb.userData.head = head2;
  M(bb, rbox(0.036, 0.135, 0.052, 0.012), mats.black, 0, -0.128, -0.02, 0.25);
  M(bb, new THREE.TorusGeometry(0.03, 0.0042, 6, 16, Math.PI), mats.steel, 0, -0.068, -0.082, Math.PI, H, 0);
  M(bb, rbox(0.034, 0.118, 0.048, 0.012), mats.black, 0, -0.118, -0.27, -0.1);
  // squat reflex sight on the rail
  M(bb, rbox(0.04, 0.05, 0.075, 0.006), mats.black, 0, 0.11, -0.1);
  M(bb, new THREE.PlaneGeometry(0.028, 0.032), new THREE.MeshStandardMaterial({ color: 0x9fd8c4, roughness: 0.05, metalness: 0.6, transparent: true, opacity: 0.3, side: THREE.DoubleSide }), 0, 0.112, -0.139);
  hand(bb, 0.004, -0.138, 0.004, -1, [0.07, -0.19, 0.34], 0.2);
  hand(bb, 0, -0.132, -0.262, 1, [-0.24, -0.2, 0.2], -0.1);
  bb.userData.base = new THREE.Vector3(0.34, -0.28, -0.9);
  bb.userData.muzzle = new THREE.Vector3(0, 0, -0.74);

  // ---- 6: target designator for the fire mission, and the radio handset that calls it in ----
  const td = new THREE.Group();
  const unit = new THREE.Group(); td.add(unit); unit.rotation.set(0.05, 0.12, 0);
  M(unit, rbox(0.17, 0.085, 0.2, 0.014), mats.oliveD, 0, 0, 0);
  for (const sx of [-0.045, 0.045]) {
    M(unit, cyl(0.03, 0.03, 0.06, 18), mats.black, sx, 0.0, -0.12, H);
    M(unit, new THREE.CircleGeometry(0.026, 18), mats.lens, sx, 0.0, -0.151);
    M(unit, cyl(0.02, 0.024, 0.03, 14), mats.rubber, sx, 0.0, 0.112, H);
  }
  M(unit, cyl(0.012, 0.012, 0.04, 12), mats.black, 0, 0.03, -0.1, H);
  M(unit, new THREE.SphereGeometry(0.007, 8, 6), ledMat, 0.06, 0.046, 0.06);
  M(unit, rbox(0.05, 0.012, 0.03, 0.003), mats.steel, -0.03, 0.045, 0.05);
  M(unit, cyl(0.004, 0.004, 0.16, 6), mats.steel, 0.07, 0.12, 0.08);
  hand(unit, 0.07, -0.07, 0.02, -1, [0.09, -0.3, 0.26], 0.1);
  const radio = new THREE.Group(); td.add(radio); radio.position.set(-0.42, -0.02, 0.05); radio.rotation.set(-0.3, -0.4, 0.15);
  M(radio, rbox(0.055, 0.15, 0.04, 0.012), mats.black, 0, 0, 0);
  M(radio, rbox(0.04, 0.03, 0.006, 0.002), mats.steel, 0, 0.04, 0.021);
  M(radio, rbox(0.014, 0.04, 0.008, 0.003), mats.red, -0.03, 0.01, 0.0);
  between(radio, [0.01, -0.07, 0], [0.06, -0.2, 0.1], 0.004, 0.004, mats.rubber, 6);
  hand(radio, 0, -0.03, -0.004, 1, [-0.03, -0.3, 0.18]);
  td.userData.radio = radio;
  unit.scale.setScalar(0.8);
  td.userData.base = new THREE.Vector3(0.2, -0.2, -0.56);
  td.userData.muzzle = new THREE.Vector3(0, 0, -0.2);

  vmGroups = [rl, gl, c4, mg, bb, td];
  for (const g of vmGroups) { g.visible = false; vmScene.add(g); }
  // muzzle flash sprite
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const gr = c.createRadialGradient(64, 64, 2, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,250,220,1)'); gr.addColorStop(0.25, 'rgba(255,190,80,0.85)'); gr.addColorStop(1, 'rgba(255,90,10,0)');
  c.fillStyle = gr; c.fillRect(0, 0, 128, 128);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 9; i++) { c.save(); c.translate(64, 64); c.rotate((i / 9) * 6.283 + 0.2); c.fillStyle = 'rgba(255,200,120,0.5)'; c.beginPath(); c.moveTo(0, -5); c.lineTo(62, 0); c.lineTo(0, 5); c.fill(); c.restore(); }
  flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, color: new THREE.Color(3, 2.4, 1.6) }));
  flashMesh.visible = false;
  vmScene.add(flashMesh);
}

// ---- world-space projectile meshes -------------------------------------------------------------
let rocketPool = [], grenPool = [], chargePool = [], busterPool = [], tracerPool = [], shellPool = [], flareMesh = null;
function buildProjectiles(scene) {
  const rm = new THREE.MeshStandardMaterial({ color: 0x4d5433, roughness: 0.6 });
  const rk = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5, metalness: 0.4 });
  const gm = new THREE.MeshStandardMaterial({ color: 0xb08d3c, roughness: 0.35, metalness: 0.8 });
  for (let i = 0; i < 6; i++) {
    const g = new THREE.Group();
    M(g, cyl(0.045, 0.045, 0.5, 10), rk, 0, 0, 0.1, H);
    M(g, new THREE.ConeGeometry(0.06, 0.26, 10), rm, 0, 0, -0.27, -H);
    for (let k = 0; k < 4; k++) M(g, box(0.004, 0.12, 0.12), rk, 0, 0, 0.32, 0, 0, (k / 4) * Math.PI);
    M(g, new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.5, 1.2) }), 0, 0, 0.42);
    g.visible = false; scene.add(g); rocketPool.push(g);
  }
  // bunker busters: a longer round with a steel nose
  const sm = new THREE.MeshStandardMaterial({ color: 0x7a7e84, roughness: 0.35, metalness: 0.85 });
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    M(g, cyl(0.055, 0.055, 0.62, 10), rk, 0, 0, 0.12, H);
    M(g, new THREE.ConeGeometry(0.058, 0.34, 10), sm, 0, 0, -0.36, -H);
    for (let k = 0; k < 4; k++) M(g, box(0.004, 0.14, 0.14), rk, 0, 0, 0.4, 0, 0, (k / 4) * Math.PI);
    M(g, new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.5, 1.2) }), 0, 0, 0.5);
    g.visible = false; scene.add(g); busterPool.push(g);
  }
  // tracers: every round shows as a short bright streak
  const tg = new THREE.BoxGeometry(0.035, 0.035, 2.6), tm = new THREE.MeshBasicMaterial({ color: new THREE.Color(7, 3.4, 0.9) });
  for (let i = 0; i < 14; i++) { const m = new THREE.Mesh(tg, tm); m.visible = false; m.frustumCulled = false; scene.add(m); tracerPool.push(m); }
  // artillery shells, and the flare that marks the target
  const shg = new THREE.CapsuleGeometry(0.08, 0.5, 4, 8); shg.rotateX(H);
  for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(shg, rk); m.visible = false; m.frustumCulled = false; scene.add(m); shellPool.push(m); }
  flareMesh = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 0.7, 0.3) }));
  flareMesh.visible = false; scene.add(flareMesh);
  const gg = new THREE.CapsuleGeometry(0.05, 0.08, 4, 8);
  for (let i = 0; i < 28; i++) { const m = new THREE.Mesh(gg, gm); m.visible = false; m.castShadow = true; scene.add(m); grenPool.push(m); }
  const cm = new THREE.MeshStandardMaterial({ color: 0xa08a5e, roughness: 0.85 }), cs = new THREE.MeshStandardMaterial({ color: 0x343a25, roughness: 0.8 });
  for (let i = 0; i < 14; i++) {
    const g = new THREE.Group();
    M(g, box(0.36, 0.24, 0.12), cm); M(g, box(0.37, 0.04, 0.13), cs, 0, 0.06, 0); M(g, box(0.37, 0.04, 0.13), cs, 0, -0.06, 0);
    M(g, box(0.12, 0.08, 0.05), rk, 0.07, 0, 0.08);
    const led = M(g, new THREE.SphereGeometry(0.03, 8, 6), new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 0.3, 0.2) }), 0.03, 0.01, 0.12);
    g.userData.led = led;
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    g.visible = false; scene.add(g); chargePool.push(g);
  }
}

export function initWeapons(scene) {
  buildViewmodels();
  buildProjectiles(scene);
  vmGroups[0].visible = true;
  G.vm = { scene: vmScene, camera: vmCam };
  G.weapons = W;
}

// camera basis + muzzle position in world space
function aim(spread) {
  const cam = G.camera;
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  right.set(e[0], e[1], e[2]); up.set(e[4], e[5], e[6]); fwd.set(-e[8], -e[9], -e[10]);
  muz.copy(cam.position).addScaledVector(right, 0.24).addScaledVector(up, -0.16).addScaledVector(fwd, 0.75);
  const R = G.RAPIER;
  const hit = G.world.castRay(new R.Ray(cam.position, fwd), 600, true, undefined, GRP_RAY);
  const dist = hit ? hit.timeOfImpact : 600;
  if (dist > 4) dir.copy(cam.position).addScaledVector(fwd, dist).sub(muz).normalize();
  else { dir.copy(fwd); muz.copy(cam.position).addScaledVector(fwd, 0.3); }
  if (spread) { dir.x += (rnd() - 0.5) * spread; dir.y += (rnd() - 0.5) * spread; dir.z += (rnd() - 0.5) * spread; dir.normalize(); }
}

function fireRocket() {
  aim(0);
  const mesh = rocketPool.find((m) => !m.visible);
  if (!mesh) return;
  mesh.visible = true;
  W.rockets.push({ p: muz.clone(), d: dir.clone(), life: 6, mesh, acc: 0 });
  mesh.position.copy(muz); mesh.lookAt(tmp.copy(muz).add(dir)); mesh.rotateY(Math.PI);
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, true);
  G.audio.rocket();
  W.recoil = 1; W.flash = 0.07; G.shake += 0.35;
}
function fireGrenade() {
  aim(0.018);
  if (W.grenades.length >= 26) return;
  const mesh = grenPool.find((m) => !m.visible);
  if (!mesh) return;
  const R = G.RAPIER, sp = 36;
  dir.y += 0.07; dir.normalize();
  const body = G.world.createRigidBody(R.RigidBodyDesc.dynamic().setTranslation(muz.x, muz.y, muz.z).setLinvel(dir.x * sp + player.vel.x * 0.5, dir.y * sp, dir.z * sp + player.vel.z * 0.5).setAngvel({ x: rnd() * 20, y: rnd() * 20, z: rnd() * 20 }).setCcdEnabled(true).setLinearDamping(0.02));
  G.world.createCollider(R.ColliderDesc.ball(0.07).setDensity(2).setRestitution(0.42).setFriction(0.7).setCollisionGroups(GRP_GREN), body);
  mesh.visible = true;
  W.grenades.push({ body, mesh, fuse: 1.25, acc: 0 });
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, false);
  G.audio.grenade();
  W.recoil = 0.55; W.flash = 0.045; W.drum += Math.PI / 3; G.shake += 0.12;
}
function throwCharge() {
  if (W.charges.length >= 12) { G.audio.beep(300, 0.12, 0.06); return; }
  aim(0);
  const mesh = chargePool.find((m) => !m.visible);
  if (!mesh) return;
  mesh.visible = true;
  dir.y += 0.12; dir.normalize();
  W.charges.push({ mesh, stuck: false, p: muz.clone(), v: dir.clone().multiplyScalar(17).add(tmp.set(player.vel.x * 0.5, 0, player.vel.z * 0.5)), host: null, lp: [0, 0, 0], ln: [0, 0, 1], spin: rnd() * 6 });
  G.audio.toss();
  W.recoil = 0.5;
}
function detonate() {
  W.press = 1;
  if (!W.charges.length) { G.audio.beep(420, 0.05, 0.05); return; }
  G.audio.beep(2400, 0.05, 0.1);
  const cs = W.charges.splice(0);
  const wp = WEAPONS[2];
  // all placed charges go in the same frame
  for (const c of cs) { c.mesh.visible = false; G.explode(c.p.x, c.p.y, c.p.z, wp.R, wp.P, { c4: true, B: wp.B }); }
}

function fireBullet() {
  aim(0.013);
  const mesh = tracerPool.find((m) => !m.visible) || null;
  if (mesh) { mesh.visible = true; mesh.position.copy(muz); mesh.lookAt(tmp.copy(muz).add(dir)); }
  W.bullets.push({ p: muz.clone(), d: dir.clone(), left: 260, mesh, pen: 1, skip: -1 });
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, false);
  G.audio.mg();
  W.recoil = Math.min(1, W.recoil + 0.34); W.flash = 0.04; W.drum += 1; G.shake = Math.min(0.5, G.shake + 0.06);
}
function fireBuster() {
  aim(0);
  const mesh = busterPool.find((m) => !m.visible);
  if (!mesh) return;
  mesh.visible = true;
  W.rockets.push({ p: muz.clone(), d: dir.clone(), life: 6, mesh, acc: 0, buster: true, fuse: -1, skip: -1 });
  mesh.position.copy(muz); mesh.lookAt(tmp.copy(muz).add(dir)); mesh.rotateY(Math.PI);
  G.fx.muzzle(muz.x, muz.y, muz.z, dir.x, dir.y, dir.z, true);
  G.audio.rocket();
  W.recoil = 1; W.flash = 0.08; G.shake += 0.45;
}
// Mark a spot; a few seconds later four shells come in over the player's shoulder, steeply, and land round it.
function callFire() {
  const cam = G.camera, R = G.RAPIER;
  cam.updateMatrixWorld();
  const e = cam.matrixWorld.elements;
  fwd.set(-e[8], -e[9], -e[10]);
  for (let t = 20; t < 320; t += 22) G.activate(cam.position.x + fwd.x * t, cam.position.z + fwd.z * t, 16, true);
  const hit = G.world.castRay(new R.Ray(cam.position, fwd), 320, true, undefined, GRP_RAY);
  if (!hit || hit.timeOfImpact < 12) { G.audio.beep(300, 0.12, 0.06); return false; }   // nothing marked, or far too close
  const T = new THREE.Vector3().copy(cam.position).addScaledVector(fwd, hit.timeOfImpact - 0.15);
  let hx = -fwd.x, hz = -fwd.z; const hl = Math.hypot(hx, hz) || 1; hx /= hl; hz /= hl;
  W.missions.push({ T, hx, hz, t: 0, next: 3.2, left: 4, smoke: 0 });
  flareMesh.visible = true; flareMesh.position.copy(T);
  G.audio.beep(1250, 0.09, 0.09); G.audio.beep(1650, 0.16, 0.07);
  W.press = 1;
  return true;
}

// ---- what a .50 round does where it lands --------------------------------------------------------
const chew = new Map();   // wall panel -> { n, x, y, z, t }: rounds landed close together lately
function bulletHit(b, hit, code) {
  const x = b.p.x + b.d.x * hit.timeOfImpact, y = b.p.y + b.d.y * hit.timeOfImpact, z = b.p.z + b.d.z * hit.timeOfImpact;
  const w = WEAPONS[3], weak = b.pen ? 1 : 0.6;
  let through = false;
  if (code !== undefined && code >= CODE_PROP) { G.props.shoot(code - CODE_PROP, x, y, z); G.fx.pebbles(x, y, z, 3, 4, [2.2, 1.6, 0.8]); }
  else if (code !== undefined && code >= CODE_VEH) {
    G.vehicles.shoot(code - CODE_VEH, x, y, z, b.d, weak);
    G.fx.pebbles(x, y, z, 4, 5, [2.6, 1.9, 0.9]);
    through = true;
  } else {
    // masonry, the ground, rubble
    const wall = code !== undefined && code >= 0 && segKind(code) === 0;
    let B = w.B * weak, R = w.R;
    if (wall) {
      const root = segRoot(code);
      let c = chew.get(root);
      if (!c || G.time - c.t > 2.5 || Math.hypot(x - c.x, y - c.y, z - c.z) > 0.9) { c = { n: 0, x, y, z, t: G.time }; chew.set(root, c); if (chew.size > 60) chew.delete(chew.keys().next().value); }
      c.n++; c.t = G.time; c.x += (x - c.x) / c.n; c.y += (y - c.y) / c.n; c.z += (z - c.z) / c.n;
      if (c.n >= 7) {
        // enough rounds in one place and the brickwork gives: a ragged hole a man could put his shoulders through.
        // If it held (the rounds were landing on the rim of a hole already there), a couple more will do it.
        if (pierce(code, x - b.d.x * 0.05, y - b.d.y * 0.05, z - b.d.z * 0.05, 0.5)) { chew.delete(root); G.fx.dust(x, y, z, 1.6, 1); G.fx.pebbles(x, y, z, 10, 5, [0.55, 0.4, 0.33]); }
        else { c.n = 5; G.hit(x - b.d.x * 0.05, y - b.d.y * 0.05, z - b.d.z * 0.05, R, w.P, B); }
      } else G.hit(x - b.d.x * 0.05, y - b.d.y * 0.05, z - b.d.z * 0.05, R, w.P, B);
      through = true;
    } else G.hit(x - b.d.x * 0.05, y - b.d.y * 0.05, z - b.d.z * 0.05, R, w.P, B);
    G.fx.dust(x, y, z, 0.5 + rnd() * 0.4, 0.9);
    if (rnd() < 0.6) G.fx.pebbles(x, y, z, 2 + ((rnd() * 3) | 0), 4, [0.55, 0.48, 0.4]);
    G.audio.ricochet(x, y, z);
  }
  return through;
}

export function selectWeapon(i) {
  if (i < 0 || i >= WEAPONS.length || i === (W.next >= 0 ? W.next : W.cur)) return;
  if (i === W.cur) { W.next = -1; W.sw = 2 - W.sw; } // changed their mind mid-swap: raise the current weapon again
  else { W.next = i; W.sw = W.sw >= 1 ? 2 - W.sw : Math.max(W.sw, 0.0001); }
  G.audio.click();
}
export function fireOnce() {
  let ok = true;
  if (W.cur === 0) fireRocket(); else if (W.cur === 1) fireGrenade(); else if (W.cur === 2) throwCharge();
  else if (W.cur === 3) fireBullet(); else if (W.cur === 4) fireBuster(); else if (W.cur === 5) ok = callFire();
  else ok = G.tools.fire(W.cur);
  W.shots++;
  return ok;
}
export function altOnce() { if (W.cur === 2) detonate(); else if (W.cur >= 6) G.tools.alt(W.cur); }

const cp = [0, 0, 0], cq = [0, 0, 0, 1], cv3 = [0, 0, 0];
export function updateWeapons(dt) {
  const R = G.RAPIER, world = G.world;
  // each weapon keeps its own reload clock, so swapping away from a spent launcher does not reload it
  for (let i = 0; i < W.cds.length; i++) W.cds[i] -= dt;
  if (W.sw > 0) {
    W.sw += dt / 0.17;
    if (W.sw >= 1 && W.next >= 0) { vmGroups[W.cur].visible = false; W.cur = W.next; W.next = -1; vmGroups[W.cur].visible = true; }
    if (W.sw >= 2) W.sw = 0;
  } else if (input.locked || G.testFire) {
    const w = WEAPONS[W.cur];
    if (w.tool) { /* src/tools.js reads the buttons itself */ }
    else if (W.cur === 2 || W.cur === 5) {
      if (input.firePressed && W.cds[W.cur] <= 0) { if (fireOnce()) W.cds[W.cur] = w.cd; }
      if (input.altPressed && W.cur === 2) detonate();
    } else if (input.fire && W.cds[W.cur] <= 0) { fireOnce(); W.cds[W.cur] = w.cd; }
  }
  W.cd = W.cds[W.cur];
  if (G.toolsUpdate) G.toolsUpdate(dt);
  input.firePressed = input.altPressed = false;

  // rockets: swept ray per frame
  for (let i = W.rockets.length - 1; i >= 0; i--) {
    const r = W.rockets[i];
    const sp = 88, step = sp * dt;
    G.activate(r.p.x + r.d.x * 10, r.p.z + r.d.z * 10, 14, true); // wake colliders ahead of the rocket
    let hit = world.castRay(new R.Ray(r.p, r.d), step, true, undefined, GRP_RAY);
    // a rocket flies on through a hole already blown in a wall
    if (hit && inBreach(G.collMap.get(hit.collider.handle), r.p.x + r.d.x * hit.timeOfImpact, r.p.y + r.d.y * hit.timeOfImpact, r.p.z + r.d.z * hit.timeOfImpact)) hit = null;
    // into one gate, out of the other
    if (hit && G.tools.gateShot(r.p, r.d, hit.timeOfImpact)) { r.mesh.position.copy(r.p); r.mesh.lookAt(tmp.copy(r.p).add(r.d)); continue; }
    r.life -= dt;
    if (r.buster && hit) {
      const code = G.collMap.get(hit.collider.handle);
      const k = code !== undefined && code >= 0 && code < CODE_VEH ? segKind(code) : -1;
      if (r.fuse >= 0) { if (k >= 0) hit = null; }        // the fuse is running: it goes through partitions and floors until it bursts
      else if (k === 0 || k === 2) {
        // wall or roof: the precursor charge knocks a hole in it and the main charge carries on inside on a short fuse
        const hx = r.p.x + r.d.x * hit.timeOfImpact, hy = r.p.y + r.d.y * hit.timeOfImpact, hz = r.p.z + r.d.z * hit.timeOfImpact;
        G.hit(hx, hy, hz, 4, 120, 0.62);
        G.fx.dust(hx, hy, hz, 2.2, 1); G.fx.pebbles(hx, hy, hz, 8, 6, [0.6, 0.5, 0.42]);
        G.audio.explosion(hx, hy, hz, 0.45);
        r.fuse = 3.6 + step; hit = null; r.ent = [hx, hy, hz];
      }
    }
    if (r.fuse >= 0) r.fuse -= step;
    if (hit || r.life <= 0 || r.p.y < 0.05 || (r.buster && r.fuse >= 0 && r.fuse <= step)) {
      const t = hit ? Math.max(hit.timeOfImpact - 0.2, 0) : 0;
      r.p.addScaledVector(r.d, t);
      r.mesh.visible = false; W.rockets.splice(i, 1);
      const w = WEAPONS[r.buster ? 4 : 0];
      G.explode(r.p.x, Math.max(r.p.y, 0.3), r.p.z, w.R, w.P, { B: w.B });
      if (r.ent) {
        // the burst inside vents back out through the hole the round came in by: flame, then a rolling jet of dust
        const e = r.ent;
        G.fx.fire(e[0], e[1], e[2], 1.6); G.fx.light(e[0] - r.d.x, e[1], e[2] - r.d.z, 60, 0.35);
        for (let k = 0; k < 6; k++) G.fx.dust(e[0] - r.d.x * (0.4 + k * 0.7), e[1] - r.d.y * k * 0.3 + k * 0.12, e[2] - r.d.z * (0.4 + k * 0.7), 2.2 + k * 0.55, 1);
        G.fx.pebbles(e[0] - r.d.x * 0.5, e[1], e[2] - r.d.z * 0.5, 16, 9, [0.6, 0.5, 0.42]);
      }
      continue;
    }
    r.acc += step;
    while (r.acc > 0.7) { r.acc -= 0.7; G.fx.trail(r.p.x - r.d.x * r.acc, r.p.y - r.d.y * r.acc, r.p.z - r.d.z * r.acc); }
    r.p.addScaledVector(r.d, step);
    r.mesh.position.copy(r.p);
  }
  // machine-gun rounds: fast swept rays; a round that meets a wall, a pane or a car goes on through it once
  for (let i = W.bullets.length - 1; i >= 0; i--) {
    const b = W.bullets[i];
    let step = Math.min(430 * dt, b.left), done = false;
    G.activate(b.p.x + b.d.x * (step + 8), b.p.z + b.d.z * (step + 8), 14, true);
    for (let guard = 0; guard < 3 && step > 0.01; guard++) {
      const hit = world.castRay(new R.Ray(b.p, b.d), step, true, undefined, GRP_RAY);
      if (!hit) break;
      const code = G.collMap.get(hit.collider.handle), root = code !== undefined && code >= 0 && code < CODE_VEH ? segRoot(code) : code;
      const adv = hit.timeOfImpact + 0.45;
      if (root !== b.skip && !inBreach(code, b.p.x + b.d.x * hit.timeOfImpact, b.p.y + b.d.y * hit.timeOfImpact, b.p.z + b.d.z * hit.timeOfImpact)) {
        const through = bulletHit(b, hit, code);
        if (!through || !b.pen) { done = true; break; }
        b.pen = 0; b.left = Math.min(b.left, 16 + adv);
      }
      b.skip = root;
      b.p.addScaledVector(b.d, adv); step -= adv; b.left -= adv;
    }
    if (!done && step > 0) { b.p.addScaledVector(b.d, step); b.left -= step; }
    if (done || b.left <= 0.01 || b.p.y < 0) { if (b.mesh) b.mesh.visible = false; W.bullets.splice(i, 1); continue; }
    if (b.mesh) b.mesh.position.copy(b.p);
  }
  // fire missions: the flare burns on the mark, then the shells arrive one after another
  for (let i = W.missions.length - 1; i >= 0; i--) {
    const m = W.missions[i];
    m.t += dt; m.smoke -= dt;
    G.activate(m.T.x, m.T.z, 22, false);
    if (m.smoke <= 0) { m.smoke = 0.07; G.fx.fire(m.T.x, m.T.y + 0.2, m.T.z, 0.8); G.fx.smoke(m.T.x, m.T.y + 0.5, m.T.z, 1.1, false); }
    if (flareMesh) flareMesh.scale.setScalar(0.8 + 0.4 * Math.sin(G.time * 30));
    if (m.left > 0 && m.t >= m.next - 1.25 && !m.called) { m.called = true; G.audio.incoming(); }
    if (m.left > 0 && m.t >= m.next) {
      m.left--; m.next += 0.55 + rnd() * 0.45; m.called = false;
      const mesh = shellPool.find((q) => !q.visible);
      // each shell falls somewhere within about eight metres of the mark, steeply, from behind the observer
      const an = rnd() * 6.283, rr = (m.left === 3 ? 2 : 3 + rnd() * 6);
      const tx = m.T.x + Math.cos(an) * rr, tz = m.T.z + Math.sin(an) * rr;
      const d = new THREE.Vector3(-m.hx * 0.34, -0.94, -m.hz * 0.34).normalize();
      const p = new THREE.Vector3(tx, m.T.y, tz).addScaledVector(d, -230);
      if (mesh) { mesh.visible = true; mesh.position.copy(p); mesh.lookAt(tmp.copy(p).add(d)); }
      W.shells.push({ p, d, mesh, life: 3 });
    }
    if (m.left <= 0 && m.t > m.next + 1.5) { W.missions.splice(i, 1); if (!W.missions.length && flareMesh) flareMesh.visible = false; }
  }
  for (let i = W.shells.length - 1; i >= 0; i--) {
    const sh = W.shells[i];
    const step = 250 * dt;
    G.activate(sh.p.x + sh.d.x * 20, sh.p.z + sh.d.z * 20, 18, true);
    const hit = world.castRay(new R.Ray(sh.p, sh.d), step, true, undefined, GRP_RAY);
    sh.life -= dt;
    if (hit || sh.life <= 0 || sh.p.y < 0.1) {
      sh.p.addScaledVector(sh.d, hit ? Math.max(hit.timeOfImpact - 0.1, 0) : 0);
      // a delay fuse: the shell is through the roof before it bursts
      const deep = hit && sh.p.y > 4 ? 1.6 : 0;
      sh.p.addScaledVector(sh.d, deep);
      if (sh.mesh) sh.mesh.visible = false;
      W.shells.splice(i, 1);
      const w = WEAPONS[5];
      G.explode(sh.p.x, Math.max(sh.p.y, 0.4), sh.p.z, w.R, w.P, { B: w.B });
      continue;
    }
    sh.p.addScaledVector(sh.d, step);
    if (sh.mesh) sh.mesh.position.copy(sh.p);
  }
  // grenades: rigid bodies on a short fuse
  for (let i = W.grenades.length - 1; i >= 0; i--) {
    const g = W.grenades[i];
    const t = g.body.translation(), q = g.body.rotation();
    g.mesh.position.set(t.x, t.y, t.z); g.mesh.quaternion.set(q.x, q.y, q.z, q.w);
    g.fuse -= dt; g.acc += dt;
    G.activate(t.x, t.z, 10, true);
    if (g.acc > 0.035) { g.acc = 0; G.fx.dust(t.x, t.y, t.z, 0.22, 0.5); }
    if (g.fuse <= 0 || t.y < -5) {
      world.removeRigidBody(g.body);
      g.mesh.visible = false; W.grenades.splice(i, 1);
      G.explode(t.x, Math.max(t.y, 0.25), t.z, WEAPONS[1].R, WEAPONS[1].P, { B: WEAPONS[1].B });
    }
  }
  // satchel charges: fly, stick, follow their host
  const blink = Math.sin(G.time * 9) > 0.2;
  for (const c of W.charges) {
    if (!c.stuck) {
      G.activate(c.p.x, c.p.z, 8, true);
      c.v.y -= 13 * dt;
      const sp = c.v.length(), step = sp * dt;
      tmp.copy(c.v).multiplyScalar(1 / (sp || 1));
      const hit = sp > 0.01 ? world.castRayAndGetNormal(new R.Ray(c.p, tmp), step + 0.08, true, undefined, GRP_RAY) : null;
      if (hit) {
        c.p.addScaledVector(tmp, Math.max(hit.timeOfImpact - 0.07, 0));
        c.stuck = true;
        const n = hit.normal;
        c.mesh.position.copy(c.p);
        c.mesh.lookAt(c.p.x + n.x, c.p.y + n.y, c.p.z + n.z);
        const code = G.collMap.get(hit.collider.handle);
        c.host = null;
        let ok = false;
        if (code !== undefined && code >= 0 && code < CODE_VEH) { const root = segRoot(code); ok = segPose(root, cp, cq); if (ok) c.host = { seg: root }; }
        else if (code >= CODE_VEH && code < CODE_PROP) { ok = G.vehicles.pose(code - CODE_VEH, cp, cq); if (ok) c.host = { veh: code - CODE_VEH }; }
        if (ok) {
          cq[0] = -cq[0]; cq[1] = -cq[1]; cq[2] = -cq[2];
          qRot(cq, c.p.x - cp[0], c.p.y - cp[1], c.p.z - cp[2], c.lp);
          const mq = c.mesh.quaternion;
          // local orientation = conj(hostQ) * meshQ
          const ax = cq[0], ay = cq[1], az = cq[2], aw = cq[3];
          c.lq = [aw * mq.x + ax * mq.w + ay * mq.z - az * mq.y, aw * mq.y - ax * mq.z + ay * mq.w + az * mq.x, aw * mq.z + ax * mq.y - ay * mq.x + az * mq.w, aw * mq.w - ax * mq.x - ay * mq.y - az * mq.z];
        }
        G.audio.beep(1700, 0.04, 0.05);
      } else {
        c.p.addScaledVector(c.v, dt);
        c.spin += dt * 9;
        c.mesh.position.copy(c.p); c.mesh.rotation.set(c.spin, c.spin * 0.7, 0);
        if (c.p.y < -10) c.p.y = 0.2;
      }
    } else if (c.host) {
      const ok = c.host.seg !== undefined ? segPose(c.host.seg, cp, cq) : G.vehicles.pose(c.host.veh, cp, cq);
      if (!ok) { c.stuck = false; c.host = null; c.v.set(0, 0, 0); }
      else {
        qRot(cq, c.lp[0], c.lp[1], c.lp[2], cv3);
        c.p.set(cp[0] + cv3[0], cp[1] + cv3[1], cp[2] + cv3[2]);
        c.mesh.position.copy(c.p);
        const l = c.lq, ax = cq[0], ay = cq[1], az = cq[2], aw = cq[3];
        c.mesh.quaternion.set(aw * l[0] + ax * l[3] + ay * l[2] - az * l[1], aw * l[1] - ax * l[2] + ay * l[3] + az * l[0], aw * l[2] + ax * l[1] - ay * l[0] + az * l[3], aw * l[3] - ax * l[0] - ay * l[1] - az * l[2]);
      }
    }
    c.mesh.userData.led.visible = blink;
  }

  // ---- viewmodel animation ----
  W.recoil = Math.max(0, W.recoil - dt * 4.5);
  W.press = Math.max(0, W.press - dt * 5);
  W.flash -= dt;
  const g = vmGroups[W.cur], b = g.userData.base;
  const sw = W.sw > 0 ? (W.sw < 1 ? W.sw : 2 - W.sw) : 0;
  const tx = clamp(-(player.yawRate || 0) * 0.02, -0.05, 0.05), ty = clamp((player.pitchRate || 0) * 0.02, -0.05, 0.05);
  W.swayX += (tx - W.swayX) * Math.min(dt * 9, 1); W.swayY += (ty - W.swayY) * Math.min(dt * 9, 1);
  const bob = player.bobAmp, ph = player.bob;
  const rc = W.recoil * W.recoil;
  g.position.set(b.x + W.swayX + Math.cos(ph) * 0.008 * bob, b.y + W.swayY - sw * 0.42 + Math.sin(ph * 2) * 0.007 * bob - rc * 0.015, b.z + rc * 0.13);
  g.rotation.set(rc * 0.16 - sw * 0.7 + W.swayY * 0.8, 0.045 + W.swayX * 1.2, sw * 0.25 - W.swayX * 0.6);
  if (W.cur === 0 || W.cur === 4) g.userData.head.visible = W.cd < 0.3;
  if (W.cur === 3) { const bl = g.userData.belt; bl.position.x = -0.062 + ((W.drum % 1) + (W.recoil > 0.3 ? 0.5 : 0)) * 0.019 % 0.019; g.position.x += (rnd() - 0.5) * 0.004 * W.recoil; g.position.y += (rnd() - 0.5) * 0.004 * W.recoil; }
  if (W.cur === 5) { const rd = g.userData.radio; rd.position.y = -0.02 + W.press * 0.03; ledMat.color.setRGB(W.missions.length ? (blink ? 2.4 : 0.3) : W.cd > 0 ? 0.25 : 0.2, W.missions.length || W.cd > 0 ? 0.08 : 1.6, 0.04); }
  if (W.cur === 1) { const d = g.userData.drum; d.rotation.z += (W.drum - d.rotation.z) * Math.min(dt * 18, 1); }
  if (W.cur === 2) { g.userData.det.position.y = 0.01 - W.press * 0.02; g.userData.det.rotation.x = -0.35 + W.press * 0.25; ledMat.color.setRGB(blink || W.press > 0 ? 2.4 : 0.25, 0.08, 0.04); }
  if (W.flash > 0 && (W.cur < 2 || W.cur === 3 || W.cur === 4)) {
    flashMesh.visible = true;
    tmp.copy(g.userData.muzzle).applyEuler(g.rotation).add(g.position);
    flashMesh.position.copy(tmp);
    flashMesh.rotation.z = rnd() * 6.283;
    flashMesh.scale.setScalar(W.cur === 0 || W.cur === 4 ? 1.5 : W.cur === 3 ? 0.65 + rnd() * 0.3 : 0.8);
  } else flashMesh.visible = false;
  // light the viewmodel with the world sun, expressed in camera space
  tmp.copy(SUN_DIR).applyQuaternion(G.camera.quaternion.clone().invert());
  vmLight.position.copy(tmp);
}
export function resizeVM() { if (vmCam) { vmCam.aspect = innerWidth / innerHeight; vmCam.updateProjectionMatrix(); } }
