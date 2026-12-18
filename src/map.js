// Map data: live OpenStreetMap (Overpass) with an embedded procedural Abilene fallback.
import { rng } from './util.js';

export const CENTER = { lat: 32.4487, lon: -99.7331 };
export const RADIUS = 350;
const D2R = Math.PI / 180;
const MX = 111320 * Math.cos(CENTER.lat * D2R);
const MZ = 110574;
// local metres: +x east, +z south
export const project = (lat, lon) => [(lon - CENTER.lon) * MX, -(lat - CENTER.lat) * MZ];

export function overpassQuery() {
  const a = `(around:${RADIUS},${CENTER.lat},${CENTER.lon})`;
  const far = `(around:${RADIUS * 2},${CENTER.lat},${CENTER.lon})`;
  return (
    `[out:json][timeout:20];(` +
    `way["building"]${a};` +
    `relation["building"]${a};` +
    `way["highway"]${far};` +
    `way["railway"~"^(rail|light_rail|disused|siding)$"]${far};` +
    `way["amenity"="parking"]${a};` +
    `way["leisure"~"^(park|garden)$"]${a};` +
    `node["natural"="tree"]${a};` +
    `);out body geom;`
  );
}

const ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

async function fetchOne(url, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url + '?data=' + encodeURIComponent(overpassQuery()), { signal: ctl.signal });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    if (!json || !Array.isArray(json.elements)) throw new Error('bad payload');
    return json;
  } finally {
    clearTimeout(timer);
  }
}

// Returns parsed layout. Never throws: falls back to the procedural grid.
export async function loadMap(onStatus, opts = {}) {
  if (!opts.offline) {
    const budgets = [9000, 6000];
    for (let i = 0; i < ENDPOINTS.length; i++) {
      try {
        onStatus(`Querying OpenStreetMap Overpass API (${i + 1}/${ENDPOINTS.length})…`);
        const json = await fetchOne(ENDPOINTS[i], budgets[i]);
        const m = parseOSM(json);
        if (m.buildings.length >= 8 && m.roads.length >= 4) {
          m.source = 'osm';
          return m;
        }
        onStatus('Overpass returned too little data, trying next source…');
      } catch (e) {
        onStatus('Overpass unavailable (' + (e && e.name === 'AbortError' ? 'timeout' : (e && e.message) || 'error') + ')');
      }
    }
  }
  onStatus('Using embedded Abilene street-grid fallback');
  const m = fallbackLayout();
  m.source = 'fallback';
  return m;
}

export function parseOSM(json) {
  const out = { buildings: [], roads: [], rails: [], parking: [], trees: [], parks: [] };
  const closed = (g) => g.length > 3 && Math.abs(g[0].lat - g[g.length - 1].lat) < 1e-9 && Math.abs(g[0].lon - g[g.length - 1].lon) < 1e-9;
  for (const el of json.elements) {
    const t = el.tags || {};
    if (el.type === 'node') {
      if (t.natural === 'tree' && el.lat != null) out.trees.push(project(el.lat, el.lon));
      continue;
    }
    if (el.type === 'way' && el.geometry) {
      const pts = el.geometry.map((g) => project(g.lat, g.lon));
      if (t.building && t.building !== 'no') {
        if (closed(el.geometry)) out.buildings.push({ id: el.id, pts, tags: t });
      } else if (t.highway) {
        if (t.highway !== 'proposed' && t.highway !== 'construction' && t.area !== 'yes') out.roads.push({ pts, tags: t });
      } else if (t.railway) {
        if (t.tunnel !== 'yes') out.rails.push({ pts, tags: t });
      } else if (t.amenity === 'parking') {
        if (closed(el.geometry) && t.parking !== 'multi-storey' && t.parking !== 'underground') out.parking.push({ pts });
      } else if (t.leisure === 'park' || t.leisure === 'garden') {
        if (closed(el.geometry)) out.parks.push({ pts, name: t.name || '' });
      }
    } else if (el.type === 'relation' && t.building && el.members) {
      let k = 0;
      for (const m of el.members) {
        if (m.type === 'way' && m.role !== 'inner' && m.geometry && closed(m.geometry)) {
          out.buildings.push({ id: el.id * 131 + k++, pts: m.geometry.map((g) => project(g.lat, g.lon)), tags: t });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Procedural fallback: Abilene's orthogonal downtown grid split by the T&P / Union Pacific corridor.
// Streets run true N-S / E-W on a ~116 m pitch; numbered streets count away from the tracks.
// ---------------------------------------------------------------------------------------------
export function fallbackLayout() {
  const R = rng(1881); // Abilene founded 1881
  const out = { buildings: [], roads: [], rails: [], parking: [], trees: [], parks: [] };
  const EXT = 700;
  const NS = [
    { x: -620, n: 'Grape Street', s: 'Grape Street', cross: true, w: 13 },
    { x: -504, n: 'Mulberry Street', s: 'Poplar Street', cross: false, w: 11 },
    { x: -388, n: 'Orange Street', s: 'Peach Street', cross: false, w: 11 },
    { x: -272, n: 'Hickory Street', s: 'Butternut Street', cross: true, w: 13 },
    { x: -156, n: 'Cedar Street', s: 'Chestnut Street', cross: false, w: 13 },
    { x: -40, n: 'Cypress Street', s: 'Oak Street', cross: false, w: 14 },
    { x: 76, n: 'Pine Street', s: 'Sycamore Street', cross: true, w: 15 },
    { x: 192, n: 'Walnut Street', s: 'Elm Street', cross: false, w: 13 },
    { x: 308, n: 'Mesquite Street', s: 'Locust Street', cross: true, w: 13 },
    { x: 424, n: 'Plum Street', s: 'Palm Street', cross: false, w: 11 },
    { x: 540, n: 'Beech Street', s: 'Jeanette Street', cross: true, w: 11 },
    { x: 656, n: 'Ash Street', s: 'Meander Street', cross: false, w: 11 },
  ];
  const EWN = [-34, -150, -266, -382, -498, -614];
  const EWS = [58, 174, 290, 406, 522, 638];
  const ord = (i) => ['1st', '2nd', '3rd', '4th', '5th', '6th'][i];
  const road = (pts, name, highway, w) => out.roads.push({ pts, tags: { highway, name, width: String(w) } });
  for (const s of NS) {
    if (s.cross) road([[s.x, -EXT], [s.x, EXT]], s.n, 'tertiary', s.w);
    else {
      road([[s.x, -EXT], [s.x, EWN[0]]], s.n, 'tertiary', s.w);
      road([[s.x, EWS[0]], [s.x, EXT]], s.s, 'residential', s.w);
    }
  }
  EWN.forEach((z, i) => road([[-EXT, z], [EXT, z]], 'North ' + ord(i) + ' Street', i === 0 ? 'secondary' : 'tertiary', i === 0 ? 15 : 13));
  EWS.forEach((z, i) => road([[-EXT, z], [EXT, z]], 'South ' + ord(i) + ' Street', i === 0 ? 'secondary' : 'residential', i === 0 ? 15 : 12));
  // Union Pacific (ex Texas & Pacific) main + siding
  for (const z of [5, 10.2, 18.5]) out.rails.push({ pts: [[-1500, z], [1500, z]], tags: { railway: 'rail', operator: 'Union Pacific Railroad' } });

  let bid = 1;
  const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
  const addB = (pts, tags = {}) => out.buildings.push({ id: bid++, pts, tags: Object.assign({ building: 'commercial' }, tags) });

  // The lots we know: keyed by "block|band|side" -> [{z0,z1,depth,tags}], north end first. Abilene numbers its
  // north-south streets from the tracks (the 100 block runs from North 1st to North 2nd) with even numbers on the
  // west side, so 352 Cypress is on the west side of Cypress half way up the 300 block.
  const L = (z0, z1, depth, name, levels, more) => ({ z0, z1, depth, tags: Object.assign({ name, 'building:levels': String(levels) }, more || {}) });
  const LOT = (z0, z1) => ({ z0, z1, lot: true });   // open ground: a car park
  const forced = {
    // Hickory to Cedar: the east side of Hickory and the west side of Cedar
    '3|N0|W': [L(-139.4, -122, 30, '12th Armored Division Memorial Museum', 2), L(-62, -44.6, 26, 'Datroo Technologies', 2)],
    '3|N1|W': [L(-176, -160.6, 26, 'Abilene Printing & Stationery', 1)],
    '3|N0|E': [L(-108, -80, 34, 'NCCIL Parking Garage', 2, { building: 'garage' }), L(-78, -44.6, 30, 'NCCIL', 1)],
    '3|N1|E': [L(-255.4, -240, 28, 'Wagstaff LLP', 2), L(-204, -193.5, 24, 'Cedar Street Coffee', 1), L(-192, -160.6, 34, 'Abilene Public Library', 2)],
    '3|N2|E': [L(-303, -291.5, 24, 'New Life Counseling', 1), L(-290, -276.6, 24, '3rd Street Printing & Sign Co', 1)],
    // Cedar to Cypress: the Elks on North 1st at Cedar, then the west side of Cypress from the Grace to the Paramount
    '4|N0|W': [L(-139.4, -127, 22, "Aylin's Bridal", 1), L(-70, -44.6, 30, 'Elks Building', 2)],
    '4|N1|W': [L(-172, -160.6, 22, 'The Leaf', 1)],
    '4|N2|W': [L(-290, -276.6, 26, 'Blizzard & Zimmerman', 2)],
    '4|N0|E': [L(-139.4, -112, 28, 'Cypress Building', 3), L(-110, -86, 30, 'Compton Building', 2), L(-84, -44.6, 44, 'The Grace Museum', 4, { tourism: 'museum' })],
    '4|N1|E': [L(-255.4, -238, 30, "O'Kelley Building", 4), L(-215, -203, 26, 'Free Play Arcade', 2), L(-201, -190, 26, 'United Way of Abilene', 2), L(-188, -172, 28, 'Center for Contemporary Arts', 2), L(-171, -160.6, 22, 'Bodegish', 1)],
    '4|N2|E': [L(-352, -327, 42, 'Paramount Theatre', 3, { amenity: 'theatre' }), L(-313, -302, 26, 'IN-Focus Digital', 2), L(-300.6, -276.6, 30, 'Hotel Wooten', 16, { building: 'hotel' })],
    // Cypress to Pine: east side of Cypress, west side of Pine
    '5|N1|W': [L(-255.4, -230, 30, 'Mims Building', 8, { building: 'office' }), L(-204, -194.5, 24, "Bogie's Deli", 2), L(-193.5, -183, 24, 'Monks Coffee Shop', 2)],
    '5|N2|W': [L(-300, -276.6, 30, 'Landmark on Cypress', 3, { building: 'apartments' })],
    '5|N0|E': [L(-72, -44.6, 32, 'Alexander Building', 7, { building: 'office' })],
    '5|N1|E': [L(-222, -210, 26, 'The Hallows', 2), L(-209, -197, 32, 'Under One Roof', 2), L(-196, -186.5, 24, 'Art Attack Tattoo', 2), L(-185, -173.5, 26, "Fat Boss's Pub", 2), L(-172.5, -160.6, 26, 'Grain Theory', 2)],
    '5|N2|E': [L(-300, -276.6, 30, 'Grant Building', 3, { building: 'office' })],
    // east side of Pine
    '6|N0|W': [L(-139.4, -127, 24, 'Betty & June', 2), L(-125.5, -115, 24, 'Majestic Coffee', 2), L(-113.5, -104, 22, 'Superior Hair Studio', 1)],
    '6|N1|W': [L(-212, -188, 32, 'Abilene ISD', 2, { building: 'government' })],
    '6|N2|W': [L(-352, -308, 34, 'Federal Building', 3, { building: 'government' })],
    // east side of Walnut (333 and 357 Walnut, Bible Hardware and The Arrangement, are past the edge of this map);
    // the ground south of the Fulwiler Building is left open so the motor company's sign on its side wall can be seen
    '7|N0|W': [L(-139.4, -127.5, 24, 'The Kings Barbers', 1), L(-126, -113.5, 28, 'The Ice House at Lone Star Dry Goods', 2), L(-112, -92, 30, 'Fulwiler Building', 2), LOT(-91, -61), L(-60, -44.6, 30, 'Pfeifer Building', 2)],
    '7|N1|W': [L(-236, -223, 28, 'SIPCO', 2), L(-176, -160.6, 28, 'Living Chic', 2)],
  };
  // Shops whose door is on a numbered street stand behind the corner lot, facing that street. Abilene gives the
  // north side of an east-west street the even numbers, so 1138 North 2nd is on the north side, a third of the way
  // from Cypress to Cedar. [x0, x1, z0, z1, name, storeys]
  const sideLots = [
    [-230.4, -217, -139.4, -124, 'Abilene Lodge No. 559', 2],          // 1265 1/2 North 2nd
    [-122.5, -102, -139.4, -127.5, 'Limone Rush', 1],                  // 1167
    [-94.5, -80, -139.4, -125, 'Cockerell Galleries', 2],              // 1133
    [-122.5, -102, -172, -160.6, 'Traditions Real Estate Group', 1],   // 1150
    [-94.5, -74, -171.5, -160.6, 'Seven and One Books', 2],            // 1138
    [-1.5, 14.5, -175, -160.6, 'Vagabond Pizza', 2],                   // 1056
    [21, 38, -172.5, -160.6, 'Lily Lane Plant Co', 2],                 // 202 Pine, the suites along North 2nd
    [112.5, 131, -139.4, -127.5, 'Golden Girls Tanning', 1],           // 959
  ];

  const fillHalf = (xa, xb, z0, z1, faceWest, key, dense) => {
    // xa = street-side x, xb = alley-side x. lots are stacked along z.
    const depthMax = Math.abs(xb - xa);
    const dir = xb > xa ? 1 : -1;
    const spans = [];
    const f = (forced[key] || []).slice().sort((p, q) => p.z0 - q.z0);
    let cur = z0;
    for (const L of f) {
      if (L.z0 > cur + 6) spans.push([cur, L.z0, null]);
      spans.push([Math.max(L.z0, z0), Math.min(L.z1, z1), L]);
      cur = L.z1;
    }
    if (z1 > cur + 6) spans.push([cur, z1, null]);
    for (const [a, b, L] of spans) {
      if (L && L.lot) { out.parking.push({ pts: rect(Math.min(xa, xb), a + 0.5, Math.max(xa, xb), b - 0.5) }); continue; }
      if (L) {
        const d = Math.min(L.depth, depthMax);
        addB(rect(Math.min(xa, xa + dir * d), a, Math.max(xa, xa + dir * d), b), L.tags);
        continue;
      }
      let z = a;
      while (z < b - 5) {
        let w = 7.5 + R() * R() * 22;
        if (b - (z + w) < 7) w = b - z;
        const zz = z + w;
        const roll = R();
        if (roll < (dense ? 0.1 : 0.34)) {
          if (w > 12) out.parking.push({ pts: rect(Math.min(xa, xb), z + 0.5, Math.max(xa, xb), zz - 0.5) });
          else if (R() < 0.5) out.trees.push([xa + dir * depthMax * 0.5, z + w / 2]);
        } else {
          const d = depthMax * (0.55 + R() * 0.45);
          const x0 = Math.min(xa, xa + dir * d), x1 = Math.max(xa, xa + dir * d);
          if (R() < 0.12 && w > 14 && d > 22) {
            // L-shaped footprint with a rear notch
            const nx = xa + dir * d * 0.55, nz = z + w * 0.5;
            const p = dir > 0 ? [[xa, z], [x1, z], [x1, nz], [nx, nz], [nx, zz], [xa, zz]] : [[x0, z], [xa, z], [xa, zz], [nx, zz], [nx, nz], [x0, nz]];
            addB(p);
          } else addB(rect(x0, z, x1, zz));
        }
        z = zz;
      }
    }
  };

  const zBands = [];
  for (let j = 0; j < EWN.length - 1; j++) zBands.push({ a: EWN[j + 1], b: EWN[j], key: 'N' + j });
  for (let j = 0; j < EWS.length - 1; j++) zBands.push({ a: EWS[j], b: EWS[j + 1], key: 'S' + j });
  for (let i = 0; i < NS.length - 1; i++) {
    const A = NS[i], B = NS[i + 1];
    const x0 = A.x + A.w / 2 + 3.6, x1 = B.x - B.w / 2 - 3.6;
    const xm = (x0 + x1) / 2;
    for (const band of zBands) {
      const z0 = band.a + 10.6, z1 = band.b - 10.6;
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      if (Math.hypot(cx, cz) > RADIUS + 70) continue;
      const dense = Math.hypot(cx + 20, cz + 180) < 230;
      // N-S service alley through the block
      road([[xm, band.a], [xm, band.b]], '', 'service', 5);
      fillHalf(x0, xm - 3, z0, z1, true, i + '|' + band.key + '|W', dense);
      fillHalf(x1, xm + 3, z0, z1, false, i + '|' + band.key + '|E', dense);
    }
  }
  // Railroad strip: depot and freight sheds between North 1st and the tracks, warehouses to the south.
  addB(rect(-132, -21, -62, -9.5), { name: 'Texas & Pacific Railway Depot', building: 'train_station', 'building:levels': '1' });
  addB(rect(-204, -21, -170, -9), { building: 'retail', 'building:levels': '1', name: 'Candies by Vletas' });   // the old express baggage building
  addB(rect(110, -21, 176, -8), { building: 'warehouse', 'building:levels': '1', name: 'T&P Freight Warehouse' });
  addB(rect(208, -21, 262, -9), { building: 'industrial', 'building:levels': '2' });
  addB(rect(-250, 27, -190, 44), { building: 'warehouse', 'building:levels': '1' });
  addB(rect(-140, 27, -70, 45), { building: 'industrial', 'building:levels': '2' });
  addB(rect(-20, 28, 40, 45), { building: 'warehouse', 'building:levels': '1' });
  addB(rect(120, 27, 170, 46), { building: 'industrial', 'building:levels': '3' });
  out.parking.push({ pts: rect(-56, -21, 0, -9) });
  out.parking.push({ pts: rect(214, 28, 280, 46) });
  // The downtown greens: Everman Park on North 1st beside the depot, Minter Park on Cypress at North 2nd, and
  // Cypress Plaza on the corner the newspaper building used to stand on. (The lots
  // generated on that ground are dropped when the city is built.)
  out.parks.push({ pts: rect(2, -23, 63, -1), name: 'Everman Park' });
  out.parks.push({ pts: rect(-29.4, -181, -3, -160.6), name: 'Minter Park' });   // 209 Cypress: the east side, at North 2nd
  out.parks.push({ pts: rect(-29.4, -84, 12, -44.6), name: 'Cypress Plaza' });
  // the side-street shops take their ground from whatever was dealt onto it
  for (const [x0, x1, z0, z1, name, levels] of sideLots) {
    const hit = (pts) => { let ax = 1e9, bx = -1e9, az = 1e9, bz = -1e9; for (const q of pts) { ax = Math.min(ax, q[0]); bx = Math.max(bx, q[0]); az = Math.min(az, q[1]); bz = Math.max(bz, q[1]); } return ax < x1 - 0.3 && bx > x0 + 0.3 && az < z1 - 0.3 && bz > z0 + 0.3; };
    out.buildings = out.buildings.filter((b) => b.tags.name || !hit(b.pts));
    out.parking = out.parking.filter((b) => !hit(b.pts));
    addB(rect(x0, z0, x1, z1), { name, 'building:levels': String(levels) });
  }
  // keep only buildings inside the query radius (+ a little slack, as Overpass returns whole ways)
  out.buildings = out.buildings.filter((b) => {
    let cx = 0, cz = 0;
    for (const p of b.pts) { cx += p[0]; cz += p[1]; }
    return Math.hypot(cx / b.pts.length, cz / b.pts.length) < RADIUS + 25;
  });
  for (let i = 0; i < 26; i++) {
    const a = R() * 6.283, r = 60 + R() * 330;
    out.trees.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return out;
}
