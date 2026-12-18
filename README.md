# DUSTFALL — Downtown Abilene Demolition Sandbox

A first-person 3D physics-destruction sandbox set in downtown Abilene, Texas, in a single self-contained `index.html`
(Three.js and the Rapier physics engine are inlined; no models, images, audio files or CDNs).

Open `index.html` in a desktop browser and click to deploy.

| Key | Action |
|---|---|
| WASD / mouse | move / look |
| Space, Shift | jump, sprint |
| 1 / 2 / 3 | rocket launcher, grenade launcher, satchel charges |
| 4 / 5 / 6 | .50 heavy machine gun, bunker-buster rocket, artillery fire mission |
| 7 / 8 | structural cutter, breaching torch (hold left click) |
| 9 | gravity gun: left click picks up what you aim at, left click again (or let go of a held click) slings it, right click puts it down |
| 0 | portal gun: the first shot opens one gate, the next shot the other; further shots move the older gate, right click moves the newer, X closes both |
| E | grapple hook: fires at the crosshair; hold to reel in, let go to drop off |
| Q | slow motion on / off |
| Wheel | cycle weapons and tools |
| Left click | fire / throw a charge / mark the target for the guns |
| Right click | detonate all charges |
| F, H, R | free-fly camera, hide HUD, respawn |

On startup the game asks the OpenStreetMap Overpass API for the building footprints, streets and rail lines within
350 m of 32.4487, -99.7331. If that request fails it uses an embedded street grid of the same area.

## Destruction

What a charge does depends on its size, not on how far the bang carries. Every weapon has a breach radius (how much
masonry it actually removes), which is far smaller than the radius over which it rattles windows: a rocket knocks a
ragged hole about two metres across through a brick wall, a 40 mm grenade a hole you could put your head through, a
satchel charge takes out a storefront bay. Wall panels are carved cell by cell along the brick joints, so a hit leaves
a hole with a scorched, broken rim and the wall round it standing; rockets fly on through holes already made. A panel
falls only once too little of it is left to carry itself. Piers, posts and floor slabs resist according to what they
are made of: an old block's brick piers go to a rocket, a tower's concrete columns need satchel charges.

A building comes down when too little of a storey is left to carry the ones above. Wall above a gap arches over it,
so a blown-out shopfront takes a stepped wedge of the facade with it and leaves the rest hanging on the posts inside;
shoot those out and the block goes. A bay that was mostly window drops only its frame and fascia, not a wall's worth
of brick. Nothing large falls in one piece: wall panels part into uneven lengths with torn,
brick-stepped edges, piers and cornices into two or three lengths, and nearly all of it shatters where it lands, into
irregular lumps of every size from slabs down to fist-sized grit, in the material of the wall it came from (brick,
limestone, painted stucco, concrete, timber floors).

The other three weapons work differently. A .50 round has no blast worth the name: it stars the pane it hits and
leaves the frame standing, chips a pale crater out of brickwork, passes through canvas awnings and signboards, and
goes on through a wall or a car once before it stops. A short burst only marks a wall; a dozen rounds kept on one
spot saw a hole through that panel and nothing else, and a long burst into a pier or a post cuts that down too. A
few rounds hole a car, a burst sets it alight. The bunker buster carries a small charge in front of the main one:
the first knocks a hole in the outer wall or the roof, and the main charge goes off a few metres inside, where the
posts are, blowing the windows outward and venting flame and dust back through the hole it came in by. The fire mission marks a spot for a battery out of sight: after about three
seconds four heavy shells come in steeply from behind you, a second apart, scattered up to nine metres round the
mark and fused to burst after they are through the roof. Stand well back.

Parked cars and street furniture answer to the size of the charge as well: a rocket wrecks the car it hits, shoves
it a metre or so and sets it alight, and leaves the rest of the street dented and unglazed; only a satchel charge
rolls one over. Lamp posts, meters and hydrants are uprooted only inside the breach radius. Masonry that comes down on a parked car
stoves in its roof and crazes its glass, without setting it alight.

## Tools

Four of the ten slots do not explode, and two more keys work whatever is in your hands.

- **Structural cutter (7).** A saw, not a blast. Hold the beam on a wall, a floor or a roof and draw: it leaves a
  clean cut a hand's width wide, held level, plumb or square unless you deliberately take it off at an angle. A line
  by itself brings nothing down. Close a shape (a rectangle, a triangle, anything) or run the line out to an edge, and
  the piece it cuts off drops out as it was cut: a doorway in a wall, a shaft through a roof to the floor below. A
  wall pier is sawn across the same way, and a free-standing column or a run of cornice is sawn through where the
  beam rests. The structure is worked out again after every piece that goes: a wall with most of its width cut away
  stands but carries nothing, so take out enough of what holds a floor up and it comes down.
- **Breaching torch (8).** The same idea at arm's length: hold the flame on one spot for most of a second and a
  doorway-sized piece of the wall is simply gone, reinforced or not, with nothing thrown into the room behind.
- **Gravity gun (9).** Picks up what you point it at, from up to 36 m away, without needing to be dead on: a parked
  car, a lamp post, a bench, a hydrant, a signal mast, a fallen slab. It hangs in front of you; aim, and left click
  again (or let go of a held click) slings it. What it does on arrival goes by its weight and speed: a brick chips a
  wall, a slab holes it, a car goes through it and takes the lamp posts on the way with it. A glancing blow counts
  for less than a square one.
- **Portal gun (0).** Two linked doorways of light, teal and magenta, on any wall, floor or roof: the first shot
  opens one, the next shot the other. Each then shows, live, what lies beyond the other. Whatever enters one leaves
  the other at the same speed, turned to face out of it: you, grenades, rockets, bullets, falling debris, loose
  street furniture and cars on the move. A gate closes when the wall it is on comes down.
- **Grapple hook (E).** Fires a line at whatever the crosshair is on, up to 80 m away. You swing on it at its
  length; holding E reels you in, letting go drops you with the speed you had. If the building it is hooked to
  starts to fall, the hook lets go.
- **Slow motion (Q).** The world runs at about a quarter speed and you at about half, for eight seconds a charge;
  it refills in sixteen.

A rocket, charge or shell that goes off at street level digs a crater in proportion to its size: a bowl of torn
fill with a heaved rim of broken paving, cracks running out from it, and slabs of asphalt thrown across the street.
A second burst in the same place deepens it. The last twelve craters are kept.

Up to 800 fragments at a time are full rigid bodies; the small ones fly, bounce and settle with a much cheaper
simulation, and 14,000 pieces of rubble stay on the ground before the oldest are recycled. The simulation times its
own ticks: when a collapse starts to cost too much on the machine at hand it gives fewer pieces rigid bodies, settles
them sooner and throws less grit, so a falling tower slows a modest CPU about as much as a fast one.

## Performance

The game picks its own render resolution. It measures frame times while you play and lowers the render scale (shown
as RENDER SCALE in the HUD, 100% = the display's native resolution) until it holds 60 FPS, down to a third of full resolution if it has to, and then steps down through quality tiers:
shadow-map resolution, ambient occlusion, bloom and the size of the views through the gates, and at the last
shadows redrawn only every fourth frame. With headroom it climbs back up. When it is the simulation rather than the
graphics card that is slow (a big collapse), more of the debris falls as cheap free-flying rubble instead. On displays faster than 60 Hz it will go down to 80% of a
CSS pixel to reach the display's refresh rate. The chosen scale is remembered for the next visit.

Buildings are drawn as one batch each and skipped when they are off screen.

| URL parameter | Effect |
|---|---|
| `?scale=0.7` | pin the render scale (pixels per CSS pixel) and turn automatic scaling off |
| `?dpr=1` | upper limit for automatic scaling (default: the display's pixel ratio, at most 2) |
| `?shadow=2048` | shadow-map size (default 4096) |
| `?post=0` | turn the post-processing (ambient occlusion, bloom, colour grade) off |

## Rendering

The scene is drawn once into a multisampled HDR target. `src/post.js` then adds half-resolution ambient occlusion
computed from the depth buffer, bloom from a small mip chain (so fire, sparks, lamps and sun glints glow), and a final
pass that tone-maps, grades the colour and adds a light vignette. Facades have real relief: window sills, lintels,
keystones, belt courses, storefront cornices and the towers' piers are separate boxes standing proud of the wall, so
they catch the sun, cast shadows and break off with the wall they hang on. Windows are single flat panes whose shader
traces a small room behind the glass (shelves and counters in shops, plain rooms upstairs, a few with a lamp on),
reflects the sky and the skyline, and lets the sun fall on the floor inside when the pane is in sunlight; no extra
geometry is involved. Shops come in four trades (general store, clothing, cafe, furniture) with their own back walls
and window displays. Everything else is procedural shading too: brick, stone, asphalt, sky and smoke are all computed
in GLSL.

There are eleven parked vehicles, drawn to the dimensions and the faces of what fills a Texas kerb today, with no
maker's badges and no number plates. All of them are built the same way (`src/carbody.js`). A shell is lofted from
just ahead of the tail to just ahead of the front wheels: a rounded cross-section swept along the model's side
profile, smooth-shaded, with glass, pillars, sills, arch mouldings and wheel arches cut along the grid. The nose and
the tail are then built as grids wrapped round the plan outline of the body, in which every lamp, grille opening, bar,
bumper, pressing and shut line is a region set in or out by its real depth with its own material (lens, reflector,
running-lamp strip, bright metal, grille mesh, red lens, glass), so the faces have relief and hold up from any angle.
A tail can lean with height, which is how a liftgate and its glass are raked, and a region can be round, which is how
the off-roader gets its lamps. Mirrors, door handles, roof rails, side steps, the off-roader's flat wings, bumpers and
spare wheel are separate small pieces. The paint shader adds only the door shut lines, the dust and the sky's
reflection.

The eight cars (`src/cars.js`): a full-size SUV with a tall barred grille, running lamps that drop into the bumper
and tall lamps on the corners of an upright tail; a compact crossover with a six-sided grille over a big lower intake,
black lower bumpers and arch mouldings; a mid-size sedan with swept lamps over a very wide slatted grille; a three-row
SUV with a wide mesh grille, one roof pillar in the body colour between black ones and glass that runs dark right
round the back; an upright off-roader with seven slots between round lamps, a narrow bonnet, wheels standing outside
the body under flat black wings, a black hard top and the spare on the tailgate; a fastback coupe with a blunt nose,
a big six-sided mesh grille, hips over the back wheels and three upright bars a side for tail lamps; a low-roof cargo
van with a steep short bonnet, heavy grille bars, black bumpers and twin back doors; and a hatchback with a thin
grille strip joining slim lamps.

The three crew-cab pickups (`src/trucks.js`): one has bracket-shaped running lamps round stacked headlamps, a bright
two-bar grille and bright bumpers under a domed bonnet, with a glass line that steps down at the front doors; one has
a tall square nose that is nearly all black grille, crossed by a body-colour bar joining slim lamps whose running
lamps turn down at the outer ends, squared-off wheel arches, a glass line that kicks up at the back doors and steps
let into the corners of its rear bumper; one has a six-sided grille in a heavy dark frame that runs from the bonnet
down into the bumper, slim lamps over an upright dark duct at each corner, blistered arches and a scoop along the
bottom of its doors. Their tails go over the top of the tailgate and down into the bed. `node test/studio.mjs <dir>
sedanGeo,pickupGeo` renders any vehicle alone on a plain floor from fixed angles.

Each vehicle has a lighter model for distance, and only those whose body or shadow can be on screen are drawn. Hits
push smooth dents into the panels; a burnt-out car keeps its shape as a crushed, sooty shell with the glass gone.

That shell is not the end of it. Every further hit tears more off: the bonnet and a door fly off as loose sheet
metal, then the other door, the boot lid, the wheels and the roof skin; the roof comes down to the waistline and the
body settles onto the road. After three or four rockets (or one satchel charge) there is no car left, only a floor
pan, an engine, an axle and torn panels on a scorched patch. The pieces are ordinary debris and can be pushed about.

The street trees (`src/trees.js`) are a branching trunk of tapered tubes under a crown of small leaf cards. The
foliage shader cuts clumps of leaf shapes out of each card, shades both faces with the crown's rounded normal, lets
the low sun glow through, and sways the crown in the wind; the same cut-out drives the shadow pass, so the crowns throw
dappled shadows. There are two species, and only trees whose crown or shadow can be on screen are drawn. The traffic
signals are mast arms with three-lens heads, visors and backplates.

Damage is shaded rather than drawn on: scorched walls take a warm soot, lose patches of their finish to show the rough
core, and crack along a warped fracture net with chipped edges. A window blown out by a nearby blast keeps teeth of
glass in its frame and still opens onto its room until the wall itself goes.
Every storey also has real partitions and a few desks, cabinets and counters riding on its slab, so a floor that is
blown open shows rooms, and the furniture goes down with the floor.

Around the edges of the picture: the ground darkens softly at the foot of every building, awnings carry scalloped
valances, each shop has its own name and a room fitted out for that trade, the blades on the signal arms
name the cross street, kerb bays downtown are filled with parked cars, and the streets cross the railway on timber
grade crossings. Beyond the destructible core stand a water tower with the town's name on the tank and a concrete
grain elevator beside the tracks, with flat-topped mesas along the horizon.

## Downtown Abilene

The built-in map puts the town's own buildings at their addresses (`src/abilene.js` is the table; with live map
data the same table is matched by name or by `addr:housenumber` + `addr:street`). On the west side of Cypress:
the Paramount Theatre at 352 and the Hotel Wooten at the corner of North 3rd, the
O'Kelley building, Free Play Arcade, United Way and the Center for Contemporary Arts in the 200 block, the Cypress and Compton buildings and the Grace Museum in the
100 block. On the east side: the Mims Building, Bogie's Deli and Monks Coffee Shop. On Pine: the Alexander
Building, the Grant Building and the old Federal Building and post office. On Cedar: the NCCIL and its parking
garage. Along North 1st: the Elks Building, the Texas & Pacific depot, the T&P freight warehouse and Candies by
Vletas. The Windsor and the Enterprise Tower stand on the skyline outside the destructible core.

Signs are made the way each one is made downtown, all as plain lettering in stock typefaces with no logos:

- The Paramount has a three-sided marquee (the name in neon over a programme board on each face, chasing bulbs
  under the canopy) and a vertical blade with a sunburst crown rising above the parapet.
- The Hotel Wooten carries an open-frame rooftop sign, HOTEL in red over WOOTEN in blue, and the Grace a
  three-faced rooftop GRACE. These are separate pieces of structure: knock out the roof and they fall.
- Institutions have their names in mounted letters on the wall (THE GRACE MUSEUM, MIMS BUILDING, UNITED STATES
  POST OFFICE, NCCIL, ABILENE on the depot) and no shop signs.
- A shop takes one to three bays of a front and gets one of: a painted signboard across the whole shop, mounted
  letters on the brick, a hanging board on a bracket, a vertical blade (some in neon), or a board and a hanging
  sign together; plus an awning in its own colour, plain or striped, or none. Some fifty-five businesses and
  buildings that are really there are lettered at their own addresses. Shops with a North 2nd address stand on
  North 2nd behind the corner lot, on the side of the street their number puts them (even numbers on the north
  side); those with North 1st or North 3rd addresses are on the corner of their block. A lot nobody has identified
  carries no invented trading name, only a plain word such as OFFICES, ANTIQUES or FOR LEASE. The names and
  addresses were looked up, not surveyed, and storey counts for the smaller buildings are guesses. Bible Hardware
  and The Arrangement (333 and 357 Walnut) are just past the edge of the built-in map.
- A green dinosaur in a red cap stands on the roof of the NCCIL parking garage beside a small orange car.
- All the lettering is drawn once onto one sheet (4096 px square on a desktop graphics card, 2048 otherwise). Pale
  and gilt letters fixed to a wall have a dark edge and shadow so they read across striped brick; a name too long
  for its bay goes on a board; hanging and blade signs keep the lettering in proportion.
- Blind side walls carry faded painted signs. Two belong to their buildings: FULWILER MOTOR CO. on the side of
  the Fulwiler Building and ROBERTS STUDIO on the bookshop that was the Roberts Studio Building. The rest name a
  trade and no firm (HARDWARE, STORAGE & TRANSFER, GARAGE).

Sign colours, and the exact form of several signs, are guesses from descriptions rather than photographs.

Three blocks are parks: Everman Park in front of the depot, with a bandstand, Minter Park with a fountain on Cypress at
North 2nd, and a plaza on Cypress. All have a watered lawn, brick walks, shade trees,
benches and lamps, and the bandstand and the fountain come apart like everything else. With live map data, any
`leisure=park` or `garden` area in range is laid out the same way.

The streets carry manhole lids, kerb drains and worn lanes, and along the kerbs stand parking meters, litter bins,
benches and fire hydrants, all of which a blast throws loose (a sheared hydrant runs for a while). Blind brick side
walls carry faded painted wall signs. Past the mapped streets the town carries on to the haze as a grid of
residential blocks with houses and yard trees: scenery only, with no physics. Collapsed buildings leave heaps of
broken masonry in their footprint.

The ground collider is a grid of 100 m slabs, not one huge box: against a shape kilometres across, the collision
maths loses enough precision that the walking controller sees a wall where there is none. The controller also
retakes a step whenever the only thing it reports in the way is the floor underfoot.

## Building

```bash
npm install
node build.mjs
```

`build.mjs` bundles `src/` with the two libraries into `index.html`.

## Tests

`test/verify.mjs` drives the game in headless Chromium (Playwright) and writes screenshots and `report.json` to `shots/`.
`test/drs-sim.mjs` runs the resolution-scaling controller against simulated GPUs (plain Node, no browser).
`test/live-osm.mjs` runs the same build against the live Overpass API. Both expect Playwright at
`/opt/node-tools/node_modules/`; change the `createRequire` path at the top of each script to use another install.

Map data © OpenStreetMap contributors.
