// DOM heads-up display.
import { G } from './ctx.js';
import { WEAPONS, W } from './weapons.js';
import { player } from './player.js';
import { nearestRoad, inPark } from './city.js';
import { MAX_DYN, counts } from './segs.js';
import { TOOL } from './tools.js';

const $ = (id) => document.getElementById(id);
let el = {};
let acc = 0, fpsS = 60, flash = 0;

export function initHUD() {
  for (const id of ['overlay', 'status', 'deploy', 'hud', 'street', 'source', 'fps', 'rscale', 'debris', 'destroyed', 'collapsed', 'wname', 'whint', 'cdbar', 'flash', 'compass', 'reticle', 'slots', 'paused', 'mode', 'slowfx', 'slowbar', 'uhook', 'uslow']) el[id] = $(id);
}
export function setStatus(t) { if (el.status) el.status.textContent = t; }
export function showReady(info) {
  el.deploy.classList.add('on');
  el.status.textContent = info;
}
export function setOverlay(on, paused) {
  el.overlay.style.display = on ? 'flex' : 'none';
  el.hud.style.opacity = on ? '0.0' : '1';
  if (paused) el.paused.style.display = 'block';
}
export function hudFlash(k) { flash = Math.min(1, flash + k); }

const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export function updateHUD(dt, rawDt) {
  if (rawDt > 0) fpsS += (1 / rawDt - fpsS) * 0.06;
  flash = Math.max(0, flash - dt * 2.5);
  el.flash.style.opacity = (flash * 0.7).toFixed(3);
  const w = WEAPONS[W.cur];
  const cd = Math.max(0, Math.min(1, 1 - W.cd / w.cd));
  el.cdbar.style.transform = `scaleX(${W.cur === 1 || w.tool ? 1 : cd.toFixed(3)})`;
  // slow motion: a cool veil over the picture while it runs, and what is left of it
  const sk = 1 - (TOOL.ts - 0.28) / 0.72;
  el.slowfx.style.opacity = (sk * 0.9).toFixed(3);
  el.slowbar.style.transform = `scaleX(${TOOL.energy.toFixed(3)})`;
  acc += dt;
  if (acc < 0.2) return;
  acc = 0;
  const c = counts();
  el.fps.textContent = Math.round(fpsS);
  el.debris.textContent = c.dyn + ' / ' + MAX_DYN;
  el.destroyed.textContent = G.stats.segsDestroyed.toLocaleString('en-US');
  el.collapsed.textContent = G.stats.collapsed;
  const r = nearestRoad(player.pos.x, player.pos.z, true);
  const pk = inPark(player.pos.x, player.pos.z);
  el.street.textContent = pk && pk.name ? pk.name.toUpperCase() : r && r.d < 40 && r.s.name ? r.s.name.toUpperCase() : 'DOWNTOWN ABILENE';
  let hdg = ((-player.yaw * 180) / Math.PI) % 360;
  if (hdg < 0) hdg += 360;
  el.compass.textContent = CARD[Math.round(hdg / 45) % 8] + ' ' + String(Math.round(hdg)).padStart(3, '0') + '\u00b0';
  el.wname.textContent = w.name;
  el.whint.textContent = W.cur === 2 ? `CHARGES SET ${W.charges.length}/12 \u00b7 LMB THROW \u00b7 RMB DETONATE` : W.cur === 1 ? 'HOLD LMB \u00b7 1.25 s FUSE'
    : W.cur === 3 ? 'HOLD LMB \u00b7 KEEP IT ON ONE SPOT TO CUT THROUGH' : W.cur === 4 ? 'LMB FIRE \u00b7 BURSTS INSIDE THE BUILDING'
    : W.cur === 6 ? 'HOLD LMB \u00b7 KERFS WALLS \u00b7 DROPS FLOOR BAYS AND COLUMNS CLEAN'
    : W.cur === 7 ? 'HOLD LMB AT ARM\u2019S LENGTH \u00b7 MELTS A DOORWAY \u00b7 NO RUBBLE'
    : W.cur === 8 ? (TOOL.held ? 'LMB THROW \u00b7 RMB PUT DOWN' : 'LMB PICK UP RUBBLE, SLABS OR A CAR')
    : W.cur === 9 ? `LMB GATE A${TOOL.gates[0] ? ' \u2713' : ''} \u00b7 RMB GATE B${TOOL.gates[1] ? ' \u2713' : ''} \u00b7 X CLOSE`
    : W.cur === 5 ? (W.missions.length ? 'SHOT, OVER \u00b7 ROUNDS IN THE AIR' : W.cd > 0 ? `BATTERY RELOADING ${Math.ceil(W.cd)} s` : 'LMB MARK TARGET \u00b7 4 SHELLS \u00b7 STAND WELL BACK') : 'LMB FIRE';
  el.reticle.className = 'r' + [0, 1, 2, 3, 0, 5, 6, 6, 8, 9][W.cur];
  el.uhook.classList.toggle('on', !!TOOL.hook);
  el.uslow.classList.toggle('on', TOOL.slow);
  el.mode.textContent = player.fly ? 'FREE-FLY CAMERA' : '';
  const s = el.slots.children;
  for (let i = 0, k = 0; i < s.length; i++) { if (s[i].className.indexOf('sep') >= 0) continue; s[i].classList.toggle('on', k === W.cur); k++; }
}
export const hudFps = () => fpsS;
export function setScaleHUD(pct, tier) { if (el.rscale) el.rscale.textContent = Math.round(pct) + '%' + (tier ? ' \u00b7 ' + (tier > 2 ? 'DETAIL MIN' : tier > 1 ? 'SHADOWS LOW' : 'SHADOWS MED') : ''); }
