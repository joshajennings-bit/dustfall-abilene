// Dynamic resolution scaling: picks the render scale (canvas pixels per CSS pixel) and a shadow tier from measured
// frame times so the game holds its frame-rate target on whatever GPU it lands on.
//
// Pure logic, no DOM or WebGL: feed it one sample per displayed frame, apply what it returns.
//   frameMs  time since the previous frame was presented (requestAnimationFrame delta)
//   cpuMs    JavaScript time of one simulation step (not draw submission, which can block on a busy GPU)
//   gpuMs    GPU time of the frame from a timer query, or null where the browser has none
//
// Policy
//   * 60 FPS is the hard floor: scale may fall to `minScale` (a third of full resolution), then quality tiers step
//     down (shadow resolution, ambient occlusion, bloom, how often shadows are redrawn), to hold it.
//   * The display's own refresh rate (up to 120 Hz) is a soft goal: scale may fall to `softFloor` to reach it.
//   * With headroom the scale climbs again, one step at a time. A GPU timer says whether there is room for the
//     next step; without one the frame rate is pinned at vsync and says nothing, so the controller just tries.
//     Either way a step up that costs frame rate is undone at once and the next try waits longer.
//   * When JavaScript, not the GPU, is what is slow (a huge collapse), resolution is left alone.

const STEPS = [0.33, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0, 1.15, 1.3, 1.5, 1.75, 2.0];
const PIXEL_SHARE = 0.75;   // assumed share of GPU frame time that scales with the pixel count
const FLOOR_MS = 1000 / 60;

export function makeDRS(opts = {}) {
  const maxScale = Math.max(0.5, opts.maxScale || 1);
  const minScale = Math.min(opts.minScale || 0.5, maxScale);
  const softFloor = Math.min(opts.softFloor || 0.8, maxScale);
  const steps = STEPS.filter((s) => s >= minScale - 1e-6 && s <= maxScale + 1e-6);
  if (!steps.length || Math.abs(steps[steps.length - 1] - maxScale) > 0.03) steps.push(maxScale);
  const maxTier = opts.shadowTiers == null ? 2 : opts.shadowTiers;
  const nearest = (v) => { let b = 0; for (let i = 1; i < steps.length; i++) if (Math.abs(steps[i] - v) < Math.abs(steps[b] - v)) b = i; return b; };

  const S = {
    i: nearest(Math.min(opts.startScale || 1, maxScale)),
    tier: Math.min(maxTier, Math.max(0, opts.startTier || 0)),
    refreshMs: Math.min(FLOOR_MS, Math.max(opts.refreshMs || FLOOR_MS, 1000 / 240)),   // best estimate of the display's refresh interval
    timerOk: true, mismatch: 0,
    win: [], winCpu: 0, winGpu: 0, winGpuN: 0, winT: 0,
    skip: 0,                  // frames to ignore after a change (buffer reallocation hitch)
    good: 0,                  // seconds of continuous headroom
    over: 0,                  // consecutive overloaded windows at the minimum scale
    probe: null,              // { i, tier, windows } while a step up is on probation
    cool: 0,                  // seconds until the next probe is allowed
    backoff: 8,
    changes: 0,
    last: { ms: 0, cpu: 0, gpu: null, target: FLOOR_MS },
  };

  const predict = (ms, from, to) => ms * (1 - PIXEL_SHARE + PIXEL_SHARE * (to * to) / (from * from));
  const out = () => ({ scale: steps[S.i], tier: S.tier });
  function setIndex(i) { if (i === S.i) return false; S.i = i; S.skip = 4; S.good = 0; S.changes++; return true; }

  function decide(dtSec) {
    const w = S.win.slice().sort((a, b) => a - b);
    const keep = Math.max(1, Math.ceil(w.length * 0.9));          // drop the slowest 10 % (hitches, GC)
    let ms = 0; for (let k = 0; k < keep; k++) ms += w[k]; ms /= keep;
    const cpu = S.winCpu / S.win.length;
    const gpuRaw = S.winGpuN ? S.winGpu / S.winGpuN : null;
    const gpu = S.timerOk ? gpuRaw : null;
    // refresh interval = the fastest sustained pace seen so far
    const fast = w[Math.floor(w.length * 0.2)];
    if (fast < S.refreshMs * 0.94 && fast <= FLOOR_MS * 1.05) S.refreshMs = Math.max(fast, 1000 / 240);
    const softMs = Math.min(FLOOR_MS, Math.max(S.refreshMs, 1000 / 120));
    const scale = steps[S.i];
    S.last = { ms, cpu, gpu: gpuRaw, target: softMs };
    if (!S.firstMs) S.firstMs = ms;
    S.cool = Math.max(0, S.cool - dtSec);

    const overHard = ms > FLOOR_MS * 1.1;
    const overSoft = ms > softMs * 1.1;
    const goalMs = overHard ? FLOOR_MS : softMs;
    const cpuBound = cpu > goalMs * 0.8;            // the simulation alone eats the frame: pixels are not the problem

    // a step up that cost frame rate is undone at once, and the next try waits longer
    if (S.probe) {
      if (overSoft && !cpuBound) {
        const p = S.probe; S.probe = null;
        S.cool = S.backoff; S.backoff = Math.min(300, S.backoff * 2);
        S.tier = p.tier; if (!setIndex(p.i)) { S.skip = 6; S.changes++; }
        return out();
      }
      if (--S.probe.windows <= 0) { S.probe = null; S.backoff = 8; }
      return null;
    }

    if ((overHard || (overSoft && scale > softFloor + 1e-6)) && !cpuBound) {
      S.good = 0;
      if (gpu != null && gpu < goalMs * 0.55) {
        // the GPU timer says the GPU is idle yet frames are late: something else is slow. If that persists the
        // timer is not telling the truth on this machine, so stop trusting it.
        if (++S.mismatch >= 6) { S.timerOk = false; S.mismatch = 0; }
        return null;
      }
      S.mismatch = 0;
      const goal = goalMs * 0.94;
      const floorI = overHard ? 0 : nearest(softFloor);
      const basis = gpu != null ? Math.max(gpu / 0.85, ms) : ms;
      let i = S.i;
      while (i > floorI && predict(basis, scale, steps[i]) > goal) i--;
      if (i === S.i && i > floorI) i--;
      if (i !== S.i) { S.over = 0; setIndex(i); return out(); }
      if (overHard) {
        // already at the smallest scale: shed shadow resolution
        if (++S.over >= 2 && S.tier < maxTier) { S.over = 0; S.tier++; S.skip = 6; S.changes++; return out(); }
      }
      return null;
    }
    S.over = 0; S.mismatch = 0;
    if (overSoft || cpuBound) { S.good = 0; return null; }

    // headroom: climb one step at a time, each step on probation
    S.good += dtSec;
    if (S.good < 2 || S.cool > 0) return null;
    const top = S.i >= steps.length - 1;
    if (S.tier > 0 && (top || scale >= 1 - 1e-6) && S.good >= 6) {
      if (gpu == null || gpu * 1.25 < softMs * 0.7) {
        S.probe = { i: S.i, tier: S.tier, windows: 3 };
        S.tier--; S.skip = 6; S.good = 0; S.changes++;
        return out();
      }
    }
    if (top) return null;
    const next = steps[S.i + 1];
    if (gpu != null) {
      if (predict(gpu, scale, next) >= softMs * 0.78) return null;
    } else if (ms >= S.refreshMs * 1.06) {
      // not pinned at the refresh rate (variable-refresh display): the frame time itself shows the load
      if (predict(ms, scale, next) >= softMs * 0.93) return null;
    }
    S.probe = { i: S.i, tier: S.tier, windows: 3 };
    setIndex(S.i + 1);
    return out();
  }

  return {
    steps,
    get scale() { return steps[S.i]; },
    get tier() { return S.tier; },
    get stats() { return { ...S.last, firstMs: S.firstMs || 0, refreshMs: S.refreshMs, changes: S.changes, probing: !!S.probe, cool: S.cool }; },
    // returns { scale, tier } when something should change, otherwise null
    sample(frameMs, cpuMs, gpuMs) {
      if (!(frameMs > 0) || frameMs > 5000) { S.win.length = 0; S.winCpu = S.winGpu = S.winGpuN = S.winT = 0; return null; }   // 0 = caller says the frame does not count
      if (S.skip > 0) { S.skip--; return null; }
      S.win.push(frameMs); S.winCpu += cpuMs || 0; S.winT += frameMs;
      if (gpuMs != null) { S.winGpu += gpuMs; S.winGpuN++; }
      if (S.winT < 500 || S.win.length < 8) { if (S.winT < 1400 || S.win.length < 3) return null; }      // very slow machines: decide on a few frames
      const r = decide(S.winT / 1000);
      S.win.length = 0; S.winCpu = S.winGpu = S.winGpuN = S.winT = 0;
      return r;
    },
  };
}
