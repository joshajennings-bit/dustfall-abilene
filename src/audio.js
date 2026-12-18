// All sound is synthesised live with the Web Audio API: no samples.
import { G } from './ctx.js';

let ctx = null, master, wet, white, brown, voices = 0, tone = null;
const last = {};
const throttle = (k, ms) => { const t = performance.now(); if (last[k] && t - last[k] < ms) return true; last[k] = t; return false; };

function noiseBuf(sec, brownian) {
  const n = (ctx.sampleRate * sec) | 0;
  const b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let l = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brownian) { l = (l + 0.02 * w) / 1.02; d[i] = l * 3.5; } else d[i] = w;
  }
  return b;
}
function impulse(sec) {
  const n = (ctx.sampleRate * sec) | 0;
  const b = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) {
      const t = i / n;
      // early slap-back off brick facades, then a diffuse tail
      const slap = i % ((ctx.sampleRate * (0.071 + c * 0.013)) | 0) < 40 ? 0.6 : 0;
      d[i] = (Math.random() * 2 - 1 + slap) * Math.pow(1 - t, 3.2);
    }
  }
  return b;
}
// spatialised output bus for a world-space sound: distance gain, pan, speed-of-sound delay
function bus(x, y, z, base, refDist) {
  const cam = G.camera;
  let dist = 0, pan = 0;
  if (cam && x !== undefined) {
    const dx = x - cam.position.x, dy = y - cam.position.y, dz = z - cam.position.z;
    dist = Math.hypot(dx, dy, dz);
    const e = cam.matrixWorld.elements;
    pan = dist > 0.5 ? (dx * e[0] + dy * e[1] + dz * e[2]) / dist : 0;
  }
  const g = ctx.createGain();
  const k = dist / (refDist || 20);
  g.gain.value = base / (1 + k * k);
  const p = ctx.createStereoPanner();
  p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
  g.connect(p); p.connect(master);
  const send = ctx.createGain(); send.gain.value = 0.35 + Math.min(dist / 150, 0.5);
  p.connect(send); send.connect(wet);
  return { g, dist, t: ctx.currentTime + Math.min(dist / 343, 1.5), lp: Math.max(0.12, 1 / (1 + dist / 70)) };
}
function src(buf, t, dur, rate) {
  const s = ctx.createBufferSource();
  s.buffer = buf; s.loop = true; s.playbackRate.value = rate || 1;
  s.start(t, Math.random() * (buf.duration - 0.1)); s.stop(t + dur);
  voices++; s.onended = () => { voices--; };
  return s;
}
function env(param, t, peak, attack, decay) {
  param.setValueAtTime(0.0001, t);
  param.linearRampToValueAtTime(peak, t + attack);
  param.exponentialRampToValueAtTime(0.0001, t + attack + decay);
}
function filt(type, f, q) { const b = ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q || 0.7; return b; }
function grain(out, t, f, q, dur, gain, useBrown) {
  const s = src(useBrown ? brown : white, t, dur + 0.02, 0.7 + Math.random() * 0.8);
  const b = filt('bandpass', f, q), g = ctx.createGain();
  env(g.gain, t, gain, 0.002, dur);
  s.connect(b); b.connect(g); g.connect(out);
}

export const audio = {
  ready: false,
  start() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch (e) { return; }
    master = ctx.createGain(); master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 6; comp.attack.value = 0.003; comp.release.value = 0.25;
    tone = filt('lowpass', 20000, 0.5);
    master.connect(tone); tone.connect(comp); comp.connect(ctx.destination);
    white = noiseBuf(2, false); brown = noiseBuf(4, true);
    const conv = ctx.createConvolver(); conv.buffer = impulse(2.6);
    wet = ctx.createGain(); wet.gain.value = 0.5;
    wet.connect(conv); conv.connect(master);
    this.ready = true;
    this.wind();
  },
  // West Texas wind: band-passed brown noise with slow gusting + a thin whistle
  wind() {
    const s = ctx.createBufferSource(); s.buffer = brown; s.loop = true;
    const bp = filt('bandpass', 380, 0.5), g = ctx.createGain(); g.gain.value = 0.16;
    const lfo = ctx.createOscillator(), lg = ctx.createGain(); lfo.frequency.value = 0.09; lg.gain.value = 0.09;
    const lfo2 = ctx.createOscillator(), lg2 = ctx.createGain(); lfo2.frequency.value = 0.23; lg2.gain.value = 170;
    lfo.connect(lg); lg.connect(g.gain); lfo2.connect(lg2); lg2.connect(bp.frequency);
    s.connect(bp); bp.connect(g); g.connect(master);
    const s2 = ctx.createBufferSource(); s2.buffer = white; s2.loop = true;
    const hp = filt('bandpass', 2300, 5), g2 = ctx.createGain(); g2.gain.value = 0.006;
    const lfo3 = ctx.createOscillator(), lg3 = ctx.createGain(); lfo3.frequency.value = 0.13; lg3.gain.value = 0.006;
    const lfo4 = ctx.createOscillator(), lg4 = ctx.createGain(); lfo4.frequency.value = 0.07; lg4.gain.value = 600;
    lfo3.connect(lg3); lg3.connect(g2.gain); lfo4.connect(lg4); lg4.connect(hp.frequency);
    s2.connect(hp); hp.connect(g2); g2.connect(master);
    s.start(); s2.start(); lfo.start(); lfo2.start(); lfo3.start(); lfo4.start();
  },
  explosion(x, y, z, size) {
    if (!ctx || voices > 70) return;
    const o = bus(x, y, z, 1.5 * size, 45), t = o.t;
    const sh = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) { const v = (i / 128 - 1) * 2.6; curve[i] = Math.tanh(v); }
    sh.curve = curve; sh.connect(o.g);
    // sub thump
    const osc = ctx.createOscillator(), og = ctx.createGain();
    osc.type = 'sine'; osc.frequency.setValueAtTime(105, t); osc.frequency.exponentialRampToValueAtTime(30, t + 0.55);
    env(og.gain, t, 1.0, 0.004, 1.0); osc.connect(og); og.connect(sh); osc.start(t); osc.stop(t + 1.2);
    // body: low-passed noise with a long rolling tail
    const s = src(brown, t, 2.6, 1), lp = filt('lowpass', 1400 * o.lp, 0.6), ng = ctx.createGain();
    lp.frequency.setValueAtTime(Math.max(1600 * o.lp, 120), t); lp.frequency.exponentialRampToValueAtTime(70, t + 1.8);
    env(ng.gain, t, 1.3, 0.003, 2.3); s.connect(lp); lp.connect(ng); ng.connect(sh);
    // crack
    if (o.dist < 160) {
      const c = src(white, t, 0.12, 1), hp = filt('highpass', 1500, 0.7), cg = ctx.createGain();
      env(cg.gain, t, 0.7 * o.lp, 0.001, 0.09); c.connect(hp); hp.connect(cg); cg.connect(o.g);
    }
  },
  rocket() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const s = src(white, t, 1.5, 1), bp = filt('bandpass', 2600, 0.9), g = ctx.createGain();
    bp.frequency.setValueAtTime(3200, t); bp.frequency.exponentialRampToValueAtTime(260, t + 1.2);
    env(g.gain, t, 0.5, 0.015, 1.3); s.connect(bp); bp.connect(g); g.connect(master); g.connect(wet);
    const s2 = src(brown, t, 0.5, 1.4), g2 = ctx.createGain(); env(g2.gain, t, 0.9, 0.003, 0.35); s2.connect(g2); g2.connect(master);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(45, t + 0.18);
    env(og.gain, t, 0.6, 0.002, 0.22); o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.3);
  },
  // .50 cal: a hard crack, a short low thump under it and the report rolling off the buildings
  mg() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const s = src(white, t, 0.2, 1), hp = filt('highpass', 900, 0.5), g = ctx.createGain();
    env(g.gain, t, 0.55, 0.001, 0.09); s.connect(hp); hp.connect(g); g.connect(master); g.connect(wet);
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'triangle';
    o.frequency.setValueAtTime(210 + Math.random() * 20, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.09);
    env(og.gain, t, 0.75, 0.001, 0.12); o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.2);
    const s2 = src(brown, t, 0.25, 1.2), g2 = ctx.createGain(); env(g2.gain, t, 0.5, 0.002, 0.16); s2.connect(g2); g2.connect(master); g2.connect(wet);
  },
  // a round striking masonry: a dull smack, now and then a whine as it glances off
  ricochet(x, y, z) {
    if (!ctx || voices > 60 || throttle('rico', 70)) return;
    const o = bus(x, y, z, 0.4, 20), t = o.t;
    const s = src(white, t, 0.12, 1), bp = filt('bandpass', 1800 + Math.random() * 1500, 1.2), g = ctx.createGain();
    env(g.gain, t, 0.6, 0.001, 0.07); s.connect(bp); bp.connect(g); g.connect(o.g);
    if (Math.random() < 0.22) {
      const w = ctx.createOscillator(), wg = ctx.createGain(); w.type = 'sine';
      const f = 2600 + Math.random() * 1800;
      w.frequency.setValueAtTime(f, t); w.frequency.exponentialRampToValueAtTime(f * 0.45, t + 0.4);
      env(wg.gain, t, 0.07, 0.004, 0.38); w.connect(wg); wg.connect(o.g); w.start(t); w.stop(t + 0.5);
    }
  },
  // a shell coming in: the falling whistle that ends where the bang begins
  incoming() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const w = ctx.createOscillator(), wg = ctx.createGain(); w.type = 'sawtooth';
    w.frequency.setValueAtTime(1900, t); w.frequency.exponentialRampToValueAtTime(420, t + 1.2);
    const lp = filt('lowpass', 2400, 0.7);
    wg.gain.setValueAtTime(0.0001, t); wg.gain.exponentialRampToValueAtTime(0.11, t + 1.05); wg.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
    w.connect(lp); lp.connect(wg); wg.connect(master); wg.connect(wet); w.start(t); w.stop(t + 1.3);
    const s = src(white, t, 1.3, 1), bp = filt('bandpass', 1500, 2.5), g = ctx.createGain();
    bp.frequency.setValueAtTime(3000, t); bp.frequency.exponentialRampToValueAtTime(700, t + 1.2);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 1.05); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.25);
    s.connect(bp); bp.connect(g); g.connect(master);
  },
  grenade() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), og = ctx.createGain(); o.type = 'triangle';
    o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(52, t + 0.13);
    env(og.gain, t, 0.75, 0.002, 0.16); o.connect(og); og.connect(master); o.start(t); o.stop(t + 0.25);
    const s = src(white, t, 0.1, 1), lp = filt('lowpass', 1500, 0.8), g = ctx.createGain();
    env(g.gain, t, 0.35, 0.001, 0.06); s.connect(lp); lp.connect(g); g.connect(master); g.connect(wet);
  },
  // ---- tools ----
  cutter() {
    if (!ctx || throttle('cut', 90)) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = 118 + Math.random() * 6;
    const bp = filt('bandpass', 1900, 2.5); env(g.gain, t, 0.07, 0.01, 0.12); o.connect(bp); bp.connect(g); g.connect(master); o.start(t); o.stop(t + 0.2);
    grain(master, t, 5200, 1.5, 0.08, 0.10, false);
  },
  torch() {
    if (!ctx || throttle('torch', 110)) return;
    const t = ctx.currentTime;
    const s = src(white, t, 0.2, 1.3), hp = filt('highpass', 2600, 0.6), g = ctx.createGain();
    env(g.gain, t, 0.09, 0.02, 0.14); s.connect(hp); hp.connect(g); g.connect(master);
    const s2 = src(brown, t, 0.2, 0.9), g2 = ctx.createGain(); env(g2.gain, t, 0.12, 0.02, 0.14); s2.connect(g2); g2.connect(master);
  },
  thump() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(190, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    env(g.gain, t, 0.5, 0.003, 0.2); o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.3);
    grain(master, t, 700, 1, 0.07, 0.18, true);
  },
  // a gate opening (0, 1) or something going through one (2)
  gate(k) {
    if (!ctx) return;
    const t = ctx.currentTime, f = k === 2 ? 300 : k ? 392 : 523;
    for (const m of [1, 1.5]) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'triangle';
      o.frequency.setValueAtTime(f * m * (k === 2 ? 2 : 0.5), t); o.frequency.exponentialRampToValueAtTime(f * m, t + 0.18);
      env(g.gain, t, 0.09, 0.01, 0.45); o.connect(g); g.connect(master); g.connect(wet); o.start(t); o.stop(t + 0.6);
    }
  },
  // slow motion: the whole mix drops under a low-pass, with a falling (or rising) tone as it goes
  slow(on) {
    if (!ctx) return;
    const t = ctx.currentTime;
    tone.frequency.cancelScheduledValues(t); tone.frequency.setTargetAtTime(on ? 750 : 20000, t, on ? 0.12 : 0.2);
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine';
    o.frequency.setValueAtTime(on ? 420 : 90, t); o.frequency.exponentialRampToValueAtTime(on ? 70 : 380, t + 0.5);
    env(g.gain, t, 0.22, 0.02, 0.55); o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + 0.7);
  },
  beep(f, dur, vol) {
    if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = f || 1800;
    env(g.gain, t, vol || 0.08, 0.002, dur || 0.07); o.connect(g); g.connect(master); o.start(t); o.stop(t + (dur || 0.07) + 0.05);
  },
  click() {
    if (!ctx) return;
    const t = ctx.currentTime;
    grain(master, t, 2400, 3, 0.02, 0.25, false); grain(master, t + 0.05, 900, 2, 0.03, 0.2, true);
  },
  toss() {
    if (!ctx) return;
    const t = ctx.currentTime;
    const s = src(white, t, 0.3, 1), bp = filt('bandpass', 900, 1.2), g = ctx.createGain();
    bp.frequency.setValueAtTime(500, t); bp.frequency.linearRampToValueAtTime(1500, t + 0.2);
    env(g.gain, t, 0.12, 0.05, 0.2); s.connect(bp); bp.connect(g); g.connect(master);
  },
  glass(x, y, z) {
    if (!ctx || voices > 60 || throttle('glass', 55)) return;
    const o = bus(x, y, z, 0.55, 22), t = o.t;
    const s = src(white, t, 0.4, 1), bp = filt('bandpass', 6200, 0.8), g = ctx.createGain();
    env(g.gain, t, 0.7, 0.001, 0.28); s.connect(bp); bp.connect(g); g.connect(o.g);
    for (let i = 0; i < 5; i++) {
      const tt = t + 0.02 + Math.random() * 0.3;
      const p = ctx.createOscillator(), pg = ctx.createGain(); p.type = 'sine'; p.frequency.value = 2400 + Math.random() * 5200;
      env(pg.gain, tt, 0.12, 0.001, 0.08 + Math.random() * 0.25); p.connect(pg); pg.connect(o.g); p.start(tt); p.stop(tt + 0.5);
    }
  },
  masonry(x, y, z, k) {
    if (!ctx || voices > 55 || throttle('mas', 65)) return;
    const o = bus(x, y, z, 0.9 * k, 28), t = o.t;
    const n = 4 + ((Math.random() * 4) | 0);
    for (let i = 0; i < n; i++) grain(o.g, t + Math.random() * 0.32, 350 + Math.random() * 1700, 2.5, 0.015 + Math.random() * 0.04, 0.8, Math.random() < 0.5);
    const th = ctx.createOscillator(), tg = ctx.createGain(); th.frequency.setValueAtTime(95, t); th.frequency.exponentialRampToValueAtTime(48, t + 0.16);
    env(tg.gain, t, 0.5, 0.003, 0.2); th.connect(tg); tg.connect(o.g); th.start(t); th.stop(t + 0.3);
  },
  rubble(x, y, z, k) {
    if (!ctx || voices > 55 || throttle('rub', 120)) return;
    const o = bus(x, y, z, 1.1 * k, 32), t = o.t;
    const dur = 0.8 + Math.random() * 0.7;
    const s = src(brown, t, dur + 0.1, 1.2), lp = filt('lowpass', 900 * o.lp + 200, 0.6), g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    const steps = 7;
    for (let i = 1; i <= steps; i++) g.gain.linearRampToValueAtTime((0.3 + Math.random() * 0.9) * (1 - i / (steps + 1)), t + (dur * i) / steps);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.08);
    s.connect(lp); lp.connect(g); g.connect(o.g);
    for (let i = 0; i < 5; i++) grain(o.g, t + Math.random() * dur, 250 + Math.random() * 900, 2, 0.03 + Math.random() * 0.05, 0.6, true);
  },
  collapse(x, y, z, k, dur) {
    if (!ctx) return;
    const o = bus(x, y, z, 2.2 * k, 60), t = o.t;
    const s = src(brown, t, dur + 1.2, 0.8), lp = filt('lowpass', 260, 0.7), g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(1.2, t + 0.5); g.gain.setValueAtTime(1.2, t + dur * 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 1.1);
    s.connect(lp); lp.connect(g); g.connect(o.g);
    const sub = ctx.createOscillator(), sg = ctx.createGain(); sub.frequency.value = 36;
    sg.gain.setValueAtTime(0.0001, t); sg.gain.linearRampToValueAtTime(0.6, t + 0.6); sg.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.8);
    const trem = ctx.createOscillator(), tg = ctx.createGain(); trem.frequency.value = 7; tg.gain.value = 0.3; trem.connect(tg); tg.connect(sg.gain);
    sub.connect(sg); sg.connect(o.g); sub.start(t); sub.stop(t + dur + 1); trem.start(t); trem.stop(t + dur + 1);
    const n = Math.min(26, (dur * 7) | 0);
    for (let i = 0; i < n; i++) grain(o.g, t + 0.2 + Math.random() * dur, 200 + Math.random() * 1500, 2.2, 0.03 + Math.random() * 0.07, 0.9, Math.random() < 0.6);
  },
  fire(x, y, z) {
    if (!ctx || voices > 40 || throttle('fire', 140)) return;
    const o = bus(x, y, z, 0.35, 14);
    for (let i = 0; i < 3; i++) grain(o.g, o.t + Math.random() * 0.14, 900 + Math.random() * 2500, 4, 0.008 + Math.random() * 0.02, 0.7, false);
  },
  state: () => (ctx ? ctx.state : 'none'),
};
G.audio = audio;
