// First-person controller: WASD + mouse look on a Rapier kinematic character controller.
import * as THREE from 'three';
import { G, GRP_PLAYER } from './ctx.js';
import { clamp } from './util.js';

export const player = { pos: new THREE.Vector3(0, 0.95, 0), vel: new THREE.Vector3(), yaw: 0, pitch: 0, fly: false, grounded: true, bob: 0, bobAmp: 0, eye: 0.72, spawn: [0, 0, 0] };
export const input = { keys: {}, fire: false, alt: false, firePressed: false, altPressed: false, dmx: 0, dmy: 0, locked: false };
let body, collider, cc;

export function initPlayer(x, z, yaw) {
  const R = G.RAPIER;
  player.pos.set(x, 0.95, z);
  player.yaw = yaw;
  player.spawn = [x, z, yaw];
  body = G.world.createRigidBody(R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, 0.95, z));
  collider = G.world.createCollider(R.ColliderDesc.capsule(0.5, 0.38).setCollisionGroups(GRP_PLAYER), body);
  cc = G.world.createCharacterController(0.03);
  cc.enableAutostep(0.6, 0.2, false);
  cc.enableSnapToGround(0.4);
  cc.setMaxSlopeClimbAngle((55 * Math.PI) / 180);
  cc.setMinSlopeSlideAngle((65 * Math.PI) / 180);
  cc.setApplyImpulsesToDynamicBodies(false);
  G.playerPos = player.pos;
  G.player = player;
}
export function teleport(x, y, z) {
  player.pos.set(x, y, z);
  player.vel.set(0, 0, 0);
  body.setTranslation({ x, y, z }, true);
  body.setNextKinematicTranslation({ x, y, z });
}
export function knock(vx, vy, vz) {
  player.vel.x += vx; player.vel.y += vy; player.vel.z += vz;
  player.grounded = false;
}

export function updatePlayer(dt) {
  const k = input.keys, p = player;
  p.yaw -= input.dmx * 0.0022;
  p.pitch = clamp(p.pitch - input.dmy * 0.0022, -1.52, 1.52);
  input.dmx = input.dmy = 0;
  const sprint = k.ShiftLeft || k.ShiftRight;
  const f = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0), s = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
  const sy = Math.sin(p.yaw), cy = Math.cos(p.yaw);
  let wx = -sy * f + cy * s, wz = -cy * f - sy * s;
  const wl = Math.hypot(wx, wz);
  if (wl > 0) { wx /= wl; wz /= wl; }
  if (p.fly) {
    const sp = sprint ? 75 : 26;
    const cp = Math.cos(p.pitch);
    p.pos.x += (-sy * f * cp + cy * s) * sp * dt;
    p.pos.z += (-cy * f * cp - sy * s) * sp * dt;
    p.pos.y += (Math.sin(p.pitch) * f + (k.Space ? 1 : 0) - (k.KeyC || k.ControlLeft ? 1 : 0)) * sp * dt;
    p.pos.y = Math.max(p.pos.y, 0.95);
    p.vel.set(0, 0, 0);
    p.bobAmp = 0;
    body.setNextKinematicTranslation(p.pos);
    return;
  }
  const target = sprint ? 9.6 : 5.6;
  const acc = (p.grounded ? 60 : 9) * dt;
  p.vel.x += clamp(wx * target - p.vel.x, -acc, acc);
  p.vel.z += clamp(wz * target - p.vel.z, -acc, acc);
  p.vel.y -= 20 * dt;
  if (p.grounded && k.Space) { p.vel.y = 7.2; p.grounded = false; }
  if (G.rope) G.rope(p, dt);
  const d = { x: p.vel.x * dt, y: p.vel.y * dt, z: p.vel.z * dt };
  cc.computeColliderMovement(collider, d, undefined, GRP_PLAYER);
  let m = cc.computedMovement();
  let onGround = cc.computedGrounded();
  // The controller now and then reports the flat ground underfoot as an obstacle and returns no movement at all,
  // which stops a walking player dead. When the only contacts are floor-like, take the step again without the
  // downward push: nothing is actually in the way.
  if ((d.x !== 0 || d.z !== 0) && Math.hypot(m.x - d.x, m.z - d.z) > 0.5 * Math.hypot(d.x, d.z) && d.y <= 0) {
    let floorOnly = cc.numComputedCollisions() > 0;
    for (let i = 0; i < cc.numComputedCollisions(); i++) if (cc.computedCollision(i).normal1.y < 0.7) { floorOnly = false; break; }
    if (floorOnly) {
      const d2 = { x: d.x, y: 0.004, z: d.z };
      cc.computeColliderMovement(collider, d2, undefined, GRP_PLAYER);
      const m2 = cc.computedMovement();
      if (Math.hypot(m2.x, m2.z) > Math.hypot(m.x, m.z)) { m = { x: m2.x, y: 0, z: m2.z }; d.x = d2.x; d.z = d2.z; d.y = 0; onGround = true; }
    }
  }
  p.pos.x += m.x; p.pos.y += m.y; p.pos.z += m.z;
  const was = p.grounded;
  p.grounded = onGround;
  if (p.grounded && p.vel.y < 0) { if (!was && p.vel.y < -9) G.shake += 0.25; p.vel.y = -1; }
  if (p.vel.y > 0 && m.y < d.y * 0.5) p.vel.y = 0;
  if (Math.abs(m.x - d.x) > 1e-4) p.vel.x = m.x / dt;
  if (Math.abs(m.z - d.z) > 1e-4) p.vel.z = m.z / dt;
  if (p.pos.y < -20) { p.pos.set(p.spawn[0], 3, p.spawn[1]); p.vel.set(0, 0, 0); }
  body.setNextKinematicTranslation(p.pos);
  const hs = Math.hypot(p.vel.x, p.vel.z);
  const moving = p.grounded && hs > 0.8;
  p.bobAmp += ((moving ? Math.min(hs / 5.6, 1.6) : 0) - p.bobAmp) * Math.min(dt * 10, 1);
  if (moving) p.bob += dt * hs * 1.25;
}

export function applyCamera(cam, shake) {
  const p = player;
  const by = Math.sin(p.bob * 2) * 0.035 * p.bobAmp, bx = Math.cos(p.bob) * 0.02 * p.bobAmp;
  cam.position.set(p.pos.x + Math.cos(p.yaw) * bx, p.pos.y + p.eye + by, p.pos.z - Math.sin(p.yaw) * bx);
  cam.rotation.order = 'YXZ';
  const sh = shake * shake;
  cam.rotation.set(p.pitch + (Math.random() - 0.5) * 0.05 * sh, p.yaw + (Math.random() - 0.5) * 0.05 * sh, (Math.random() - 0.5) * 0.04 * sh);
  if (sh > 0) { cam.position.x += (Math.random() - 0.5) * 0.12 * sh; cam.position.y += (Math.random() - 0.5) * 0.12 * sh; }
}

export function bindInput(canvas, onLockChange) {
  const k = input.keys;
  addEventListener('keydown', (e) => {
    if (e.repeat) return;
    k[e.code] = true;
    if (G.onKey) G.onKey(e.code);
    if (['Space', 'ArrowUp', 'ArrowDown', 'Tab'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', (e) => { k[e.code] = false; });
  addEventListener('blur', () => { for (const c in k) k[c] = false; input.fire = input.alt = false; });
  document.addEventListener('pointerlockchange', () => {
    input.locked = document.pointerLockElement === canvas;
    if (!input.locked) { input.fire = input.alt = false; for (const c in k) k[c] = false; }
    onLockChange(input.locked);
    // the key reminder steps aside once play is under way; it is back whenever the game is paused
    const bl = document.getElementById('bl');
    if (bl) { clearTimeout(bl._t); bl.classList.remove('gone'); if (input.locked) bl._t = setTimeout(() => bl.classList.add('gone'), 25000); }
  });
  document.addEventListener('mousemove', (e) => {
    if (!input.locked) return;
    const mx = e.movementX || 0, my = e.movementY || 0;
    if (Math.abs(mx) > 350 || Math.abs(my) > 350) return; // some browsers report a warp-sized delta on (re)lock
    input.dmx += mx; input.dmy += my;
  });
  canvas.addEventListener('mousedown', (e) => {
    if (!input.locked) return;
    if (e.button === 0) { input.fire = true; input.firePressed = true; }
    if (e.button === 2) { input.alt = true; input.altPressed = true; }
  });
  addEventListener('mouseup', (e) => { if (e.button === 0) input.fire = false; if (e.button === 2) input.alt = false; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('wheel', (e) => { if (input.locked && G.onWheel) G.onWheel(e.deltaY > 0 ? 1 : -1); }, { passive: true });
}
