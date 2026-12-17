// Simulates the resolution-scaling controller against model GPUs. Run: node test/drs-sim.mjs
import { makeDRS } from '../src/drs.js';

// A model machine: GPU time = fixed + perPixel * scale^2 (ms at scale 1), CPU time, display refresh, timer support.
function run(name, m, seconds, expect) {
  const drs = makeDRS({ maxScale: m.maxScale || 1, startScale: m.startScale || Math.min(1, m.maxScale || 1), refreshMs: m.blind ? 0 : 1000 / m.hz });
  const refresh = 1000 / m.hz;
  let scale = drs.scale, tier = drs.tier, t = 0, changes = 0, frames = 0, slow = 0;
  const history = [];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  let lateChanges = 0;
  while (t < seconds * 1000) {
    const load = m.load ? m.load(t / 1000) : 1;
    const shadowCost = [1, 0.8, 0.7][tier];
    const gpu = (m.fixed * shadowCost + m.perPixel * scale * scale) * load * (0.96 + 0.08 * rnd());
    const cpu = (m.cpu ? (typeof m.cpu === 'function' ? m.cpu(t / 1000) : m.cpu) : 2) * (0.9 + 0.2 * rnd());
    const work = Math.max(gpu, cpu) + 0.3;
    let frame = Math.ceil(work / refresh - 1e-9) * refresh;          // vsync
    if (rnd() < 0.01) frame += refresh * 2;                         // occasional hitch
    t += frame; frames++;
    if (frame > 1000 / 60 * 1.15) slow += frame;
    const r = drs.sample(frame, cpu, m.timer ? gpu * (m.lie || 1) : null);
    if (r) { scale = r.scale; tier = r.tier; changes++; if (t > seconds * 500) lateChanges++; history.push(`${(t / 1000).toFixed(1)}s→${scale}${tier ? '/t' + tier : ''}`); }
  }
  const res = { scale, tier, changes, lateChanges, slowShare: slow / t, fps: frames / (t / 1000) };
  const errs = expect(res) || [];
  console.log(`${errs.length ? 'FAIL' : 'ok  '} ${name}: scale ${scale} tier ${tier} fps ${res.fps.toFixed(1)} changes ${changes} (late ${lateChanges}) slow ${(res.slowShare * 100).toFixed(1)}%`);
  if (errs.length || process.env.V) console.log('     ' + history.join(' '));
  for (const e of errs) console.log('     ✗ ' + e);
  return errs.length;
}

let bad = 0;
const chk = (...c) => c.filter((x) => x[0]).map((x) => x[1]);
for (const timer of [true, false]) {
  const T = timer ? ' [gpu timer]' : ' [no timer]';
  bad += run('fast GPU 60 Hz dpr 1' + T, { fixed: 1, perPixel: 3, hz: 60, timer }, 60, (r) => chk(
    [r.scale !== 1, 'should stay at full scale'], [r.changes > 0, 'should never change'], [r.fps < 58, 'fps']));
  bad += run('fast GPU 60 Hz dpr 2' + T, { fixed: 1, perPixel: 2, hz: 60, timer, maxScale: 2 }, 90, (r) => chk(
    [r.scale < 1.5, 'should climb toward native'], [r.fps < 57, 'fps'], [r.lateChanges > 2, 'should settle']));
  bad += run('mid GPU 60 Hz dpr 2 (can do ~1.3)' + T, { fixed: 3, perPixel: 6, hz: 60, timer, maxScale: 2 }, 120, (r) => chk(
    [r.scale < 1.0 || r.scale > 1.5, 'should settle between 1.0 and 1.5'], [r.fps < 55, 'fps'], [r.lateChanges > 6, 'oscillating'], [r.slowShare > 0.12, 'too many slow frames']));
  bad += run('integrated GPU 60 Hz' + T, { fixed: 4, perPixel: 28, hz: 60, timer }, 60, (r) => chk(
    [r.scale > 0.7, 'should drop scale'], [r.fps < 55, 'should reach ~60'], [r.lateChanges > 5, 'oscillating'], [r.tier > 0, 'shadows should stay']));
  bad += run('very weak GPU' + T, { fixed: 14, perPixel: 60, hz: 60, timer }, 60, (r) => chk(
    [r.scale > 0.5, 'should hit the minimum scale'], [r.tier < 1, 'should shed shadows'], [r.lateChanges > 3, 'oscillating']));
  bad += run('144 Hz strong GPU' + T, { fixed: 1, perPixel: 3, hz: 144, timer }, 60, (r) => chk(
    [r.scale < 1, 'should keep full scale'], [r.fps < 110, 'should run >110 fps']));
  bad += run('144 Hz mid GPU (8.5 ms at full)' + T, { fixed: 2, perPixel: 6.5, hz: 144, timer }, 90, (r) => chk(
    [r.scale !== 0.8, 'should settle at the soft floor'], [r.fps < 130, 'should reach ~144'], [r.lateChanges > 6, 'oscillating']));
  bad += run('144 Hz mid GPU, refresh rate unknown' + T, { fixed: 2, perPixel: 7, hz: 144, timer, blind: true }, 90, (r) => chk(
    [r.scale < 0.8, 'soft target must not go below 0.8'], [r.fps < 70, 'fps'], [r.lateChanges > 6, 'oscillating']));
  bad += run('GPU timer under-reports (says 3 ms, really 30)' + T, { fixed: 4, perPixel: 26, hz: 60, timer, lie: 0.1 }, 60, (r) => chk(
    [r.scale > 0.7, 'should still drop scale'], [r.fps < 50, 'fps']));
  bad += run('CPU-bound collapse (GPU fine)' + T, { fixed: 1, perPixel: 3, hz: 60, timer, cpu: (s) => (s > 10 && s < 25 ? 24 : 2) }, 40, (r) => chk(
    [r.scale !== 1, 'resolution must not drop for CPU load'], [r.tier !== 0, 'shadows must not drop']));
  bad += run('explosion burst on mid GPU' + T, { fixed: 3, perPixel: 9, hz: 60, timer, load: (s) => (s > 20 && s < 26 ? 1.8 : 1) }, 90, (r) => chk(
    [r.scale < 0.9, 'should recover after the burst'], [r.fps < 55, 'fps'], [r.lateChanges > 6, 'oscillating']));
}
console.log(bad ? `\n${bad} scenario(s) FAILED` : '\nall scenarios ok');
process.exit(bad ? 1 : 0);
