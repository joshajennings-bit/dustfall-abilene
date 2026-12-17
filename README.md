# DUSTFALL — Downtown Abilene Demolition Sandbox

A first-person 3D physics-destruction sandbox set in downtown Abilene, Texas, in a single self-contained `index.html`
(Three.js and the Rapier physics engine are inlined; no models, images, audio files or CDNs).

**Play it:** https://joshajennings-bit.github.io/dustfall-abilene/ (desktop browser, keyboard and mouse) — or download `index.html` and open it locally. Click to deploy.

| Key | Action |
|---|---|
| WASD / mouse | move / look |
| Space, Shift | jump, sprint |
| 1 / 2 / 3 or wheel | rocket launcher, grenade launcher, satchel charges |
| Left click | fire / throw a charge |
| Right click | detonate all charges |
| F, H, R | free-fly camera, hide HUD, respawn |

On startup the game asks the OpenStreetMap Overpass API for the building footprints, streets and rail lines within
350 m of 32.4487, -99.7331. If that request fails it uses an embedded street grid of the same area.

## Building

```bash
npm install
node build.mjs
```

`build.mjs` bundles `src/` with the two libraries into `index.html`.

## Tests

`test/verify.mjs` drives the game in headless Chromium (Playwright) and writes screenshots and `report.json` to `shots/`.
`test/live-osm.mjs` runs the same build against the live Overpass API. Both expect Playwright at
`/opt/node-tools/node_modules/`; change the `createRequire` path at the top of each script to use another install.

Map data © OpenStreetMap contributors.
