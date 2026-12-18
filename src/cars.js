// The eight cars, SUVs and the van, built by carbody.js. No badges, no lettering.
import { bodyGeo, pl, mix, sstep, BODY, GLASS, TRIM, LAMP, CHROME, GRILLE, TAIL, DRL, REFL } from './carbody.js';

// Sizes are the makers' published ones for the model each follows: overall length, width, height, wheelbase, track,
// tyre. s runs sideways across a face and on round the corner, y is height above the road, d is depth: minus is set
// back. `i` gives heights where the tail joins the body: yb belt, g0/g1 bottom and top of the side glass, eY roof edge.

// Full-size body-on-frame SUV: 5.35 x 2.06 x 1.93 m on a 3.07 m wheelbase. A tall square nose that is mostly grille
// with bright bars, slim lamps at its top corners over running lamps that drop into the bumper, squared arches, an
// upright tail with tall lamps on the corners.
export function bigSuvGeo(far) {
  return bodyGeo({
    kind: 3, grille: 1, zr: -2.675, zf: 2.675, zrBody: -2.625, zfBody: 2.625, w: 0.995, clear: 0.31, roofW: 0.85, roll: 0.035, tuck: 0.03, rocker: 0.13,
    top: [[-2.625, 1.86], [-2.30, 1.885], [-1.50, 1.90], [-0.20, 1.905], [0.50, 1.87], [1.19, 1.395], [1.42, 1.385], [2.20, 1.365], [2.625, 1.345]],
    belt: [[-2.625, 1.36], [-1.20, 1.35], [1.05, 1.33], [1.19, 1.355], [1.42, 1.345], [2.625, 1.31]],
    side: [0.80, 1.02, 0.16], sec: () => [0, 0.004, 0.008, -0.008],
    wheels: [-1.35, 1.72], wr: 0.41, ww: 0.285, track: 0.87,
    arch: { n: 4.0, rz: 0.50, top: 0.95, lip: 0.02, flare: 0.026, reach: 0.28 },
    windshield: [0.55, 1.17], rearGlass: [], sideGlass: [-2.27, 1.04], pillars: [0.05, -1.02, -1.80],
    doors: [1.16, 0.05, -1.00],
    dome: { f2: 0.62, f3: 0.50, h: 0.028 },
    cladding: false, blackFrame: true, mirror: BODY, handle: BODY, steps: [-0.95, 1.12], rails: [-2.05, 0.30, 0.74],
    mir: [0.095, 0.11, 0.05, 0.13, 0.105, 0.20],
    lampY: 1.34, tailY: 1.2,
    nose: {
      r: 0.16, rz: 0.20, bow: 0.04, yMin: 0.38, yMax: 1.37,
      prof: [[0.38, -0.05], [0.50, 0.035], [0.71, 0.035], [0.775, 0], [1.33, -0.02]],     // the bumper swells out of the face
      feats: [
        { y0: 0, y1: 0.50, s0: 0, d: -0.02, part: TRIM },                                   // air dam
        { y0: 0.535, y1: 0.675, s0: 0, s1: 0.56, d: -0.02, part: GRILLE },                   // lower intake
        { y0: 0.745, y1: 1.315, s0: 0, s1: 0.665, d: 0.008, part: CHROME },                 // grille surround
        { y0: 0.775, y1: 1.285, s0: 0, s1: 0.635, d: -0.04, part: GRILLE },                 // the opening
        { y0: 0.875, y1: 0.915, s0: 0, s1: 0.635, d: -0.006, part: CHROME },                // bright bars
        { y0: 1.005, y1: 1.075, s0: 0, s1: 0.635, d: -0.002, part: CHROME },
        { y0: 1.165, y1: 1.205, s0: 0, s1: 0.635, d: -0.006, part: CHROME },
        { y0: 1.135, y1: 1.305, s0: 0.665, s1: 1.12, d: -0.004, part: LAMP, soft: 1 },      // headlamps
        { y0: 1.165, y1: 1.255, s0: 0.70, s1: 0.80, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.165, y1: 1.255, s0: 0.825, s1: 0.925, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.275, y1: 1.305, s0: 0.69, s1: 1.02, d: -0.004, part: DRL, soft: 1 },        // running lamp along the top
        { y0: 0.775, y1: 1.135, s0: 0.80, s1: 0.955, d: -0.02, part: LAMP },                // and down into the bumper
        { y0: 0.80, y1: 1.135, s0: 0.875, s1: 0.915, d: -0.02, part: DRL, soft: 1 },
        { y0: 0.56, y1: 0.68, s0: 0.70, s1: 0.90, d: -0.018, part: TRIM },                    // fog lamp pockets
        { y0: 0.595, y1: 0.645, s0: 0.74, s1: 0.86, d: -0.018, part: REFL, soft: 1 },
        { y0: 1.315, y1: 9, s0: 0, d: 0.012, part: BODY },                                  // leading edge of the bonnet
      ],
    },
    tail: {
      len: 0.30, r: 0.10, rz: 0.12, bow: 0.02, yMin: 0.42,
      rake: [[0.9, 0], [1.33, 0.015], [1.86, 0.12]],
      prof: [[0.42, 0], [0.54, 0.04], [0.775, 0.04], [0.83, 0]],                            // the bumper
      feats: (i) => [
        { y0: 0, y1: 0.52, s0: 0, d: 0, part: TRIM, soft: 1 },                              // valance
        { y0: 0.772, y1: 0.80, s0: 0, s1: 0.62, d: 0, part: TRIM, soft: 1, fine: 1 },       // step pad
        { y0: 0.60, y1: 0.645, s0: 0.66, s1: 0.88, d: 0, part: TAIL, soft: 1, fine: 1 },    // reflectors
        { y0: 0.80, y1: 0.83, s0: 0, s1: 1.0, d: -0.03, part: TRIM },                       // gap under the liftgate
        { y0: 0.92, y1: 1.10, s0: 0, s1: 0.30, d: -0.022, part: BODY },                     // plate recess
        { y0: 1.145, y1: 1.20, s0: 0, s1: 0.735, d: 0.008, part: CHROME },                  // bright bar between the lamps
        { y0: 1.02, y1: i.g0 + 0.02, s0: 0.735, s1: 1.13, d: 0.006, part: TAIL },           // tall lamps
        { y0: 1.07, y1: 1.15, s0: 0.77, s1: 0.87, d: 0.006, part: REFL, soft: 1 },
        { y0: i.g0 + 0.03, y1: i.g1 - 0.03, s0: 0, s1: 0.80, d: -0.006, part: GLASS },      // liftgate glass
        { y0: i.g1 + 0.02, y1: 9, s0: 0, s1: 0.86, d: 0.045, part: BODY },                  // spoiler over it
        { y0: i.g1 + 0.035, y1: i.g1 + 0.06, s0: 0, s1: 0.22, d: 0.045, part: TAIL, soft: 1, fine: 1 },
      ],
    },
  }, far);
}

const CAR_MIR = [0.085, 0.062, 0.045, 0.118, 0.075, 0.16];

// Compact crossover: 4.60 x 1.86 x 1.69 m on a 2.69 m wheelbase. A slim six-sided grille between slim angular lamps
// over a big lower intake, black lower bumpers and arch mouldings, a glass line that kicks up at the back, lamps
// across the tail joined by a dark strip.
export function suvGeo(far) {
  const gu = pl([[0.745, 0.34], [0.83, 0.44], [0.915, 0.38]]), gl = pl([[0.41, 0.64], [0.63, 0.46]]);
  const hl = pl([[0.86, 0.56], [0.985, 0.44]]);
  const lt = pl([[0.99, 0.46], [1.125, 0.38]]);          // inner edge of the tail lamps
  return bodyGeo({
    kind: 2, grille: 2, zr: -2.30, zf: 2.30, zrBody: -2.26, zfBody: 2.265, w: 0.905, clear: 0.21, roofW: 0.71, roll: 0.05, tuck: 0.035, rocker: 0.13,
    top: [[-2.26, 1.61], [-1.85, 1.66], [-1.30, 1.68], [-0.30, 1.69], [0.36, 1.645], [1.03, 1.215], [1.22, 1.195], [1.865, 1.125], [2.265, 1.005]],
    belt: [[-2.26, 1.21], [-1.70, 1.17], [-1.0, 1.10], [0.90, 1.07], [1.03, 1.17], [1.22, 1.155], [1.865, 1.09], [2.265, 0.975]],
    side: [0.52, 0.80, 0.14], sec: () => [-0.006, 0.006, 0.0, -0.016],
    wheels: [-1.30, 1.39], wr: 0.365, ww: 0.24, track: 0.81,
    arch: { n: 3.0, rz: 0.44, top: 0.80, lip: 0.016, flare: 0.03, reach: 0.22, mould: 0.055 },
    windshield: [0.38, 1.01], rearGlass: [], sideGlass: [-1.84, 0.92], pillars: [-0.05, -1.10],
    doors: [1.00, -0.05, -1.04],
    dome: { f2: 0.70, f3: 0.50, h: 0.018 },
    cladding: true, blackFrame: true, mirror: BODY, handle: BODY, mir: CAR_MIR, rails: [-1.55, 0.20, 0.60],
    lampY: 1.0, tailY: 1.05,
    nose: {
      r: 0.30, rz: 0.25, bow: 0.07, yMin: 0.25, yMax: 1.03, rake: [[0.68, 0], [1.0, 0.05]],
      prof: [[0.25, -0.05], [0.40, 0], [0.66, 0], [0.75, -0.025], [1.0, -0.06]],
      feats: [
        { y0: 0, y1: 0.47, s0: 0, d: 0.0, part: TRIM },                                     // black lower bumper
        { y0: 0.26, y1: 0.345, s0: 0, s1: 0.46, d: 0.008, part: CHROME, fine: 1 },          // skid plate
        { y0: 0.41, y1: 0.63, s0: 0, s1: gl, d: -0.035, part: GRILLE },                     // lower intake
        { y0: 0.47, y1: 0.62, s0: 0.70, s1: 0.90, d: -0.022, part: TRIM },                  // fog lamp pockets
        { y0: 0.515, y1: 0.565, s0: 0.74, s1: 0.86, d: -0.022, part: REFL, soft: 1 },
        { y0: 0.725, y1: 0.935, s0: 0, s1: (y) => gu(y) + 0.028, d: 0.004, part: TRIM },    // upper grille and its frame
        { y0: 0.745, y1: 0.915, s0: 0, s1: gu, d: -0.03, part: GRILLE },
        { y0: 0.86, y1: 0.985, s0: hl, s1: 1.12, d: -0.004, part: LAMP, soft: 1 },          // headlamps
        { y0: 0.885, y1: 0.95, s0: 0.60, s1: 0.71, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.885, y1: 0.95, s0: 0.74, s1: 0.85, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.963, y1: 0.985, s0: 0.50, s1: 1.02, d: -0.004, part: DRL, soft: 1 },
        { y0: 0.995, y1: 9, s0: 0, d: 0.010, part: BODY },                                  // leading edge of the bonnet
      ],
    },
    tail: {
      len: 0.36, r: 0.10, rz: 0.12, bow: 0.02, yMin: 0.30,
      rake: [[0.8, 0], [1.05, 0.02], [1.20, 0.05], [1.62, 0.18]],
      prof: [[0.30, 0], [0.44, 0.035], [0.72, 0.035], [0.775, 0]],                          // the bumper
      feats: (i) => [
        { y0: 0, y1: 0.56, s0: 0, d: 0, part: TRIM, soft: 1 },                              // black lower bumper
        { y0: 0.31, y1: 0.39, s0: 0, s1: 0.42, d: 0.008, part: CHROME, fine: 1 },           // skid plate
        { y0: 0.47, y1: 0.51, s0: 0.60, s1: 0.82, d: 0, part: TAIL, soft: 1, fine: 1 },     // reflectors
        { y0: 0.76, y1: 0.785, s0: 0, s1: 0.92, d: -0.02, part: TRIM },                     // gap under the liftgate
        { y0: 0.81, y1: 0.96, s0: 0, s1: 0.30, d: -0.02, part: BODY },                      // plate recess
        { y0: 1.0, y1: 1.115, s0: 0, s1: lt, d: 0.008, part: TRIM },                        // dark strip between the lamps
        { y0: 0.99, y1: 1.125, s0: lt, s1: 1.11, d: 0.008, part: TAIL },
        { y0: 1.03, y1: 1.075, s0: 0.48, s1: 0.62, d: 0.008, part: REFL, soft: 1 },
        { y0: i.g0 + 0.035, y1: i.g1 - 0.03, s0: 0, s1: 0.71, d: -0.006, part: GLASS },     // liftgate glass
        { y0: i.g1 + 0.015, y1: 9, s0: 0, s1: 0.78, d: 0.06, part: BODY },                  // spoiler over it
        { y0: i.g1 + 0.03, y1: i.g1 + 0.052, s0: 0, s1: 0.20, d: 0.06, part: TAIL, soft: 1, fine: 1 },
      ],
    },
  }, far);
}

// Mid-size four-door saloon: 4.88 x 1.84 x 1.44 m on a 2.83 m wheelbase. Slim swept lamps either side of a thin slot,
// a very wide slatted lower grille, a fast rear screen, a short boot with lamps across its corners.
export function sedanGeo(far) {
  const gl = pl([[0.265, 0.50], [0.40, 0.66], [0.555, 0.56]]);
  const lt = pl([[0.80, 0.50], [0.935, 0.38]]);          // inner edge of the tail lamps
  return bodyGeo({
    kind: 0, grille: 1, zr: -2.44, zf: 2.44, zrBody: -2.41, zfBody: 2.415, w: 0.905, clear: 0.17, roofW: 0.63, roll: 0.06, tuck: 0.04, rocker: 0.055,
    top: [[-2.41, 1.02], [-2.03, 1.068], [-1.76, 1.09], [-0.98, 1.385], [-0.25, 1.44], [0.22, 1.405], [0.96, 1.005], [1.16, 0.985], [1.895, 0.905], [2.415, 0.755]],
    belt: [[-2.41, 0.99], [-1.70, 1.02], [0.86, 0.955], [0.96, 0.975], [1.16, 0.955], [1.895, 0.875], [2.415, 0.725]],
    side: [0.47, 0.70, 0.13], sec: () => [-0.012, 0.004, 0.0, -0.02],
    wheels: [-1.37, 1.46], wr: 0.335, ww: 0.235, track: 0.795,
    arch: { n: 2.3, rz: 0.40, top: 0.715, lip: 0.014, flare: 0.022, reach: 0.22 },
    windshield: [0.27, 0.94], rearGlass: [-1.70, -1.03], sideGlass: [-1.40, 0.88], pillars: [-0.10, -1.04],
    doors: [0.97, -0.10, -1.10],
    dome: { f2: 0.70, f3: 0.50, h: 0.012 },
    cladding: true, blackFrame: true, mirror: BODY, handle: BODY, mir: CAR_MIR,
    lampY: 0.74, tailY: 0.86,
    nose: {
      r: 0.34, rz: 0.33, bow: 0.10, yMin: 0.21, yMax: 0.80, rake: [[0.50, 0], [0.76, 0.06]],
      prof: [[0.21, -0.05], [0.30, 0], [0.56, 0], [0.75, -0.05]],
      feats: [
        { y0: 0, y1: 0.245, s0: 0, d: -0.012, part: TRIM },                                 // chin
        { y0: 0.265, y1: 0.555, s0: 0, s1: gl, d: -0.03, part: GRILLE },                    // the wide lower grille
        { y0: 0.31, y1: 0.50, s0: 0.75, s1: 0.87, d: -0.025, part: TRIM },                  // upright vents at the corners
        { y0: 0.622, y1: 0.652, s0: 0, s1: 0.40, d: -0.012, part: TRIM },                   // slot under the bonnet
        { y0: 0.65, y1: 0.752, s0: pl([[0.65, 0.52], [0.752, 0.42]]), s1: pl([[0.65, 0.93], [0.752, 1.10]]), d: -0.004, part: LAMP, soft: 1 },
        { y0: 0.672, y1: 0.722, s0: 0.56, s1: 0.67, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.672, y1: 0.722, s0: 0.70, s1: 0.81, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.734, y1: 0.752, s0: 0.47, s1: 1.03, d: -0.004, part: DRL, soft: 1 },
      ],
    },
    tail: {
      len: 0.38, r: 0.22, rz: 0.20, bow: 0.05, yMin: 0.24,
      rake: [[0.5, 0], [1.0, 0.045]],
      prof: [[0.24, 0], [0.37, 0.028], [0.60, 0.028], [0.655, 0]],                          // the bumper
      feats: () => [
        { y0: 0, y1: 0.37, s0: 0, s1: 0.66, d: 0, part: TRIM, soft: 1 },                    // black lower panel
        { y0: 0.42, y1: 0.455, s0: 0.62, s1: 0.82, d: 0.0, part: TAIL, soft: 1, fine: 1 },  // reflectors
        { y0: 0.63, y1: 0.648, s0: 0, s1: 0.98, d: -0.015, part: TRIM, fine: 1 },           // gap over the bumper
        { y0: 0.69, y1: 0.84, s0: 0, s1: 0.30, d: -0.02, part: BODY },                      // plate recess
        { y0: 0.80, y1: 0.935, s0: lt, s1: 1.16, d: 0.006, part: TAIL },
        { y0: 0.842, y1: 0.888, s0: 0.52, s1: 0.64, d: 0.006, part: REFL, soft: 1 },
        { y0: 0.89, y1: 0.912, s0: 0, s1: lt, d: 0.006, part: CHROME, fine: 1 },            // bright strip between the lamps
        { y0: 0.965, y1: 9, s0: 0, d: 0.022, part: BODY },                                  // lip on the boot lid
      ],
    },
  }, far);
}

// Three-row mid-size SUV: 5.05 x 2.00 x 1.78 m on a 3.03 m wheelbase. A wide mesh grille with slim lamps at its top
// corners, black front and rear roof pillars with one in the body colour between, a roof that falls towards the tail,
// glass that runs dark right round the back.
export function midSuvGeo(far) {
  const gO = pl([[0.69, 0.47], [1.01, 0.62]]);
  const lt = pl([[1.07, 0.58], [1.20, 0.47]]);           // inner edge of the tail lamps
  return bodyGeo({
    kind: 10, grille: 0, zr: -2.525, zf: 2.525, zrBody: -2.49, zfBody: 2.49, w: 0.975, clear: 0.22, roofW: 0.77, roll: 0.05, tuck: 0.035, rocker: 0.13,
    top: [[-2.49, 1.645], [-2.15, 1.695], [-1.50, 1.75], [-0.30, 1.775], [0.40, 1.735], [1.10, 1.265], [1.30, 1.245], [2.025, 1.175], [2.49, 1.07]],
    belt: [[-2.49, 1.25], [-1.90, 1.225], [-1.0, 1.17], [0.98, 1.13], [1.10, 1.225], [1.30, 1.205], [2.025, 1.14], [2.49, 1.04]],
    side: [0.55, 0.84, 0.15], sec: () => [-0.006, 0.006, 0.0, -0.016],
    wheels: [-1.50, 1.53], wr: 0.385, ww: 0.26, track: 0.86,
    arch: { n: 2.7, rz: 0.46, top: 0.845, lip: 0.016, flare: 0.03, reach: 0.24, mould: 0.035 },
    windshield: [0.42, 1.08], rearGlass: [], sideGlass: [-9, 1.00], pillars: [0.0, -1.05], solid: [[-1.78, -1.60]],
    doors: [1.06, 0.0, -1.02],
    dome: { f2: 0.66, f3: 0.48, h: 0.022 },
    cladding: true, blackFrame: true, mirror: BODY, handle: BODY, mir: [0.095, 0.075, 0.048, 0.125, 0.085, 0.17], rails: [-1.80, 0.20, 0.66],
    lampY: 1.06, tailY: 1.13,
    nose: {
      r: 0.26, rz: 0.27, bow: 0.07, yMin: 0.27, yMax: 1.10, rake: [[0.70, 0], [1.04, 0.07]],
      prof: [[0.27, -0.05], [0.42, 0], [0.70, 0], [1.03, -0.055]],
      feats: [
        { y0: 0, y1: 0.41, s0: 0, d: -0.01, part: TRIM },                                   // black lower edge
        { y0: 0.43, y1: 0.60, s0: 0, s1: 0.58, d: -0.025, part: GRILLE },                   // lower intake
        { y0: 0.47, y1: 0.69, s0: 0.72, s1: 0.90, d: -0.025, part: TRIM },                  // corner pockets and their lamps
        { y0: 0.655, y1: 0.675, s0: 0.74, s1: 0.88, d: -0.025, part: DRL, soft: 1 },
        { y0: 0.69, y1: 1.012, s0: 0, s1: gO, d: 0.006, part: CHROME },                     // grille surround
        { y0: 0.715, y1: 0.987, s0: 0, s1: (y) => gO(y) - 0.028, d: -0.035, part: GRILLE },
        { y0: 0.925, y1: 1.025, s0: gO, s1: 1.10, d: -0.004, part: LAMP, soft: 1 },         // headlamps
        { y0: 0.948, y1: 1.0, s0: 0.67, s1: 0.78, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.948, y1: 1.0, s0: 0.81, s1: 0.92, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.006, y1: 1.025, s0: 0.64, s1: 1.02, d: -0.004, part: DRL, soft: 1 },
        { y0: 1.035, y1: 9, s0: 0, d: 0.010, part: BODY },
      ],
    },
    tail: {
      len: 0.34, r: 0.10, rz: 0.12, bow: 0.02, yMin: 0.30,
      rake: [[0.85, 0], [1.20, 0.035], [1.66, 0.16]],
      prof: [[0.30, 0], [0.45, 0.04], [0.74, 0.04], [0.79, 0]],                             // the bumper
      feats: (i) => [
        { y0: 0, y1: 0.58, s0: 0, d: 0, part: TRIM, soft: 1 },                              // black lower bumper
        { y0: 0.355, y1: 0.43, s0: 0.50, s1: 0.72, d: 0.006, part: CHROME, fine: 1 },       // tailpipe trims
        { y0: 0.77, y1: 0.795, s0: 0, s1: 0.94, d: -0.02, part: TRIM },                     // gap under the liftgate
        { y0: 0.87, y1: 1.02, s0: 0, s1: 0.30, d: -0.02, part: BODY },                      // plate recess
        { y0: 1.07, y1: 1.20, s0: lt, s1: 1.13, d: 0.008, part: TAIL },
        { y0: 1.105, y1: 1.15, s0: 0.60, s1: 0.74, d: 0.008, part: REFL, soft: 1 },
        { y0: 1.118, y1: 1.152, s0: 0, s1: lt, d: 0.008, part: CHROME },                    // bright bar between the lamps
        { y0: i.g0, y1: i.g1, s0: 0, s1: 99, d: 0, part: GLASS, soft: 1 },                  // glass right round the back
        { y0: i.g1 + 0.015, y1: 9, s0: 0, s1: 0.84, d: 0.07, part: BODY },                  // spoiler
        { y0: i.g1 + 0.03, y1: i.g1 + 0.052, s0: 0, s1: 0.22, d: 0.07, part: TAIL, soft: 1, fine: 1 },
      ],
    },
  }, far);
}

// Upright four-door off-roader: 4.79 x 1.88 x 1.87 m on a 3.01 m wheelbase. A narrow flat bonnet behind seven upright
// slots and two round lamps, wheels standing outside the body under flat black wings, a black hard top, flat glass,
// the spare on the tailgate.
export function jeepGeo(far) {
  const zw = [-1.43, 1.58], at = 0.98, rz = 0.47;
  const slot = (s0, s1) => ({ y0: 0.815, y1: 1.085, s0, s1, d: -0.035, part: TRIM });
  return bodyGeo({
    kind: 8, zr: -2.20, zf: 2.20, zrBody: -2.03, zfBody: 2.155, w: 0.80, clear: 0.28, roofW: 0.72, roll: 0.022, tuck: 0.0, rocker: 0.10,
    plan: (z) => -0.10 * sstep(0.84, 1.10, z),
    top: [[-2.03, 1.82], [-1.50, 1.86], [0.30, 1.87], [0.54, 1.85, 1], [0.86, 1.25, 1], [1.0, 1.235], [2.0, 1.20], [2.155, 1.185]],
    belt: [[-2.03, 1.225], [0.80, 1.22], [0.86, 1.225], [1.0, 1.205], [2.155, 1.155]],
    side: [0.62, 0.90, 0.10],
    wheels: zw, wr: 0.42, ww: 0.29, track: 0.80,
    arch: { n: 2.2, rz, top: at, lip: 0, flare: 0, reach: 0.10 },
    windshield: [0.56, 0.845], rearGlass: [], sideGlass: [-1.86, 0.50], pillars: [-0.30, -1.22],
    doors: [0.72, -0.30, -1.22], roofPart: [[-9, 0.50], TRIM],
    dome: { f2: 0.72, f3: 0.60, h: 0.012 },
    cladding: true, blackFrame: true, mirror: TRIM, handle: TRIM, mir: [0.07, 0.085, 0.04, 0.105, 0.10, 0.10], handleOut: 0.006,
    spare: [0.385, 0.25, 1.11, -2.05], dish: 0.42,
    lampY: 1.17, tailY: 1.0,
    extras: [
      { b: [0.80, at + 0.035, zw[1] + 0.005, 0.165, 0.04, rz + 0.095], part: TRIM, pw: 0.25, both: 1, seg: 12, up: 1, droop: [0.03, 0.24] },   // wings, flat on top, falling away behind the wheel
      { b: [0.855, at + 0.035, zw[0], 0.115, 0.04, rz + 0.09], part: TRIM, pw: 0.25, both: 1, seg: 12, up: 1, droop: [0.22, 0.22] },
      { b: [0.83, at + 0.002, zw[1] + rz + 0.092, 0.075, 0.012, 0.012], part: DRL, both: 1, fine: 1 },           // running lamps in their ends
      { b: [0, 0.60, 2.165, 0.84, 0.075, 0.04], part: TRIM, pw: 0.22, seg: 8 },                                  // bumpers
      { b: [0.50, 0.60, 2.20, 0.05, 0.035, 0.012], part: REFL, both: 1, fine: 1 },
      { b: [0, 0.58, -2.085, 0.82, 0.07, 0.045], part: TRIM, pw: 0.22, seg: 8 },
      { b: [0.78, 0.44, 0.07, 0.07, 0.022, 0.92], part: TRIM, pw: 0.3, both: 1, fine: 1 },                       // rock rails
    ],
    nose: {
      r: 0.045, rz: 0.04, bow: 0.0, yMin: 0.66, yMax: 1.20, cornerN: 3, fill: 0.3,
      feats: [
        { y0: 0, y1: 0.70, s0: 0, d: -0.03, part: TRIM },
        slot(0, 0.031), slot(0.088, 0.150), slot(0.207, 0.269), slot(0.326, 0.388),      // seven slots
        { round: [0.545, 0.955, 0.10], d: -0.012, part: LAMP },                            // round lamps
        { round: [0.545, 0.955, 0.074], d: -0.012, part: REFL, soft: 1 },
      ],
    },
    tail: {
      len: 0.10, r: 0.045, rz: 0.04, bow: 0.0, yMin: 0.52, cornerN: 3, fill: 0.3, lidPart: TRIM,
      feats: (i) => [
        { y0: 0, y1: 0.60, s0: 0, d: -0.02, part: TRIM },
        { y0: 0.90, y1: 1.07, s0: 0.60, s1: 0.76, d: 0.03, part: TAIL },                    // square lamps standing proud
        { y0: 0.955, y1: 1.015, s0: 0.65, s1: 0.71, d: 0.03, part: REFL, soft: 1, fine: 1 },
        { y0: 0.66, y1: i.yb - 0.03, s0: 0.565, s1: 0.577, d: -0.012, part: TRIM, fine: 1 },   // tailgate shut line
        { y0: i.yb + 0.012, y1: 9, s0: 0, s1: 99, d: 0, part: TRIM, soft: 1 },               // the hard top
        { y0: i.g0 + 0.05, y1: i.g1 - 0.04, s0: 0, s1: 0.60, d: -0.008, part: GLASS },
      ],
    },
  }, far);
}

// Two-door fastback coupe: 4.81 x 1.92 x 1.40 m on a 2.72 m wheelbase. A long bonnet behind a blunt nose with a big
// six-sided mesh grille, lamps with three slashes of running light, wide hips over the back wheels, and three upright
// bars a side for tail lamps on a black panel.
export function coupeGeo(far) {
  const gO = pl([[0.485, 0.40], [0.60, 0.51], [0.745, 0.53]]);
  const bar = (s0) => ({ y0: 0.74, y1: 0.895, s0, s1: s0 + 0.07, d: 0.006, part: TAIL });
  const slash = (s0) => ({ y0: 0.688, y1: 0.748, s0, s1: s0 + 0.02, d: -0.004, part: DRL, soft: 1 });
  return bodyGeo({
    kind: 9, grille: 2, zr: -2.405, zf: 2.405, zrBody: -2.375, zfBody: 2.38, w: 0.94, clear: 0.15, roofW: 0.60, roll: 0.06, tuck: 0.045, rocker: 0.055,
    stations: [-0.50, -0.62, -0.74, -0.86, -0.98, -1.92, -2.0, 1.2, 1.5, 1.9],
    plan: (z) => -0.035 * sstep(1.1, 2.2, z),
    top: [[-2.375, 0.985], [-2.0, 1.055], [-1.05, 1.315], [-0.50, 1.395], [-0.08, 1.375], [0.56, 1.0], [0.78, 0.985], [1.745, 0.945], [2.38, 0.815]],
    belt: [[-2.375, 0.955], [-1.85, 1.02], [-1.2, 1.0], [0.46, 0.955], [0.56, 0.97], [0.78, 0.955], [1.745, 0.91], [2.38, 0.785]],
    side: [0.46, 0.70, 0.13],
    sec: (z) => { const k = sstep(-0.55, -1.25, z) * sstep(-2.3, -1.8, z); return [-0.012 + 0.012 * k, 0.004 + 0.022 * k, 0.026 * k, -0.02 + 0.016 * k]; },
    wheels: [-1.42, 1.30], wr: 0.345, ww: 0.26, track: 0.82,
    arch: { n: 2.3, rz: 0.41, top: 0.735, lip: 0.014, flare: 0.03, reach: 0.24 },
    windshield: [-0.03, 0.54], rearGlass: [-1.86, -1.10], sideGlass: [-1.20, 0.50], pillars: [-0.56],
    doors: [0.60, -0.52, -0.52],
    dome: { f2: 0.62, f3: 0.42, h: 0.03 },
    cladding: true, blackFrame: true, mirror: BODY, handle: BODY, mir: CAR_MIR,
    lampY: 0.79, tailY: 0.82,
    nose: {
      r: 0.32, rz: 0.36, bow: 0.10, yMin: 0.20, yMax: 0.86,
      prof: [[0.20, -0.07], [0.30, -0.03], [0.48, 0], [0.80, 0.0]],
      feats: [
        { y0: 0, y1: 0.255, s0: 0, d: 0.02, part: TRIM },                                   // splitter
        { y0: 0.275, y1: 0.42, s0: 0, s1: 0.52, d: -0.025, part: GRILLE },                  // lower intake
        { y0: 0.30, y1: 0.47, s0: 0.68, s1: 0.86, d: -0.03, part: TRIM },                   // corner ducts
        { y0: 0.465, y1: 0.765, s0: 0, s1: (y) => gO(y) + 0.026, d: 0.004, part: TRIM },    // grille and its frame
        { y0: 0.485, y1: 0.745, s0: 0, s1: gO, d: -0.045, part: GRILLE },
        { y0: 0.665, y1: 0.768, s0: pl([[0.665, 0.66], [0.768, 0.585]]), s1: 1.04, d: -0.004, part: LAMP, soft: 1 },
        slash(0.635), slash(0.682), slash(0.729),
        { y0: 0.69, y1: 0.745, s0: 0.80, s1: 0.94, d: -0.004, part: REFL, soft: 1 },
      ],
    },
    tail: {
      len: 0.36, r: 0.20, rz: 0.18, bow: 0.04, yMin: 0.23,
      rake: [[0.5, 0], [0.95, 0.035]],
      prof: [[0.23, 0], [0.40, 0.022], [0.64, 0.022], [0.70, 0]],                           // the bumper
      feats: () => [
        { y0: 0, y1: 0.40, s0: 0, s1: 0.74, d: 0, part: TRIM, soft: 1 },                    // diffuser
        { y0: 0.255, y1: 0.335, s0: 0.40, s1: 0.48, d: 0.012, part: CHROME, fine: 1 },      // four tailpipes
        { y0: 0.255, y1: 0.335, s0: 0.52, s1: 0.60, d: 0.012, part: CHROME, fine: 1 },
        { y0: 0.46, y1: 0.60, s0: 0, s1: 0.28, d: -0.016, part: BODY },                     // plate recess
        { y0: 0.72, y1: 0.915, s0: 0, s1: 0.86, d: -0.014, part: TRIM },                    // black panel across the tail
        bar(0.50), bar(0.60), bar(0.70),                                                    // three bars a side
        { y0: 0.945, y1: 9, s0: 0, d: 0.03, part: BODY },                                   // spoiler lip
      ],
    },
  }, far);
}

// Low-roof cargo van: 5.59 x 2.03 x 2.08 m on a 3.30 m wheelbase. A short steep bonnet, a tall grille with heavy
// bars between tall swept lamps, black bumpers, slab sides without glass, twin back doors with tall lamps on the
// corner posts.
export function vanGeo(far) {
  const gO = pl([[0.67, 0.42], [1.0, 0.52]]);
  return bodyGeo({
    kind: 4, grille: 0, zr: -2.795, zf: 2.795, zrBody: -2.765, zfBody: 2.76, w: 0.995, clear: 0.25, roofW: 0.90, roll: 0.03, tuck: 0.03, rocker: 0.12,
    top: [[-2.765, 2.045], [-2.30, 2.075], [0.60, 2.08], [1.25, 2.03], [1.93, 1.245], [2.08, 1.215], [2.265, 1.165], [2.76, 1.02]],
    belt: [[-2.765, 1.27], [1.78, 1.215], [1.93, 1.215], [2.08, 1.185], [2.265, 1.135], [2.76, 0.99]],
    side: [0.62, 0.95, 0.20], sec: () => [0, 0.004, 0.006, -0.006],
    wheels: [-1.52, 1.78], wr: 0.37, ww: 0.25, track: 0.86,
    arch: { n: 2.6, rz: 0.45, top: 0.855, lip: 0.016, flare: 0.022, reach: 0.22, mould: 0.04 },
    windshield: [1.27, 1.905], rearGlass: [], sideGlass: [1.00, 1.84], pillars: [],
    doors: [1.86, 0.98, -0.36],
    dome: { f2: 0.70, f3: 0.50, h: 0.01 },
    cladding: true, blackFrame: true, mirror: TRIM, handle: TRIM, mir: [0.085, 0.14, 0.05, 0.14, 0.10, 0.22], dish: 0.2,
    lampY: 1.0, tailY: 1.25,
    handles: [1.16, 0.80],
    nose: {
      r: 0.24, rz: 0.28, bow: 0.06, yMin: 0.29, yMax: 1.10,
      prof: [[0.29, -0.03], [0.38, 0], [0.64, 0], [0.67, -0.03], [1.0, -0.07]],
      feats: [
        { y0: 0, y1: 0.645, s0: 0, s1: 'end', d: 0.03, part: TRIM },                        // black bumper
        { y0: 0.37, y1: 0.53, s0: 0, s1: 0.56, d: 0.008, part: GRILLE },                    // intake in it
        { y0: 0.42, y1: 0.50, s0: 0.70, s1: 0.86, d: 0.03, part: REFL, soft: 1, fine: 1 },  // fog lamps
        { y0: 0.67, y1: 1.0, s0: 0, s1: gO, d: 0.006, part: TRIM },                         // grille surround
        { y0: 0.695, y1: 0.975, s0: 0, s1: (y) => gO(y) - 0.03, d: -0.03, part: GRILLE },
        { y0: 0.77, y1: 0.81, s0: 0, s1: (y) => gO(y) - 0.03, d: -0.004, part: CHROME },    // heavy bars
        { y0: 0.865, y1: 0.905, s0: 0, s1: (y) => gO(y) - 0.03, d: -0.004, part: CHROME },
        { y0: 0.80, y1: 1.045, s0: pl([[0.80, 0.52], [1.045, 0.60]]), s1: 1.07, d: -0.004, part: LAMP, soft: 1 },   // tall lamps
        { y0: 0.84, y1: 0.93, s0: 0.60, s1: 0.72, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.84, y1: 0.93, s0: 0.75, s1: 0.87, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.955, y1: 0.98, s0: 0.60, s1: 1.0, d: -0.004, part: DRL, soft: 1 },
      ],
    },
    tail: {
      len: 0.18, r: 0.06, rz: 0.06, bow: 0.008, yMin: 0.36, cornerN: 3, fill: 0.4,
      feats: (i) => [
        { y0: 0, y1: 0.62, s0: 0, s1: 'end', d: 0.03, part: TRIM },                         // black bumper and step
        { y0: 0.64, y1: i.g1 + 0.02, s0: 0, s1: 0.012, d: -0.014, part: TRIM, fine: 1 },    // where the doors meet
        { y0: 0.64, y1: i.g1 + 0.02, s0: 0.86, s1: 0.872, d: -0.014, part: TRIM, fine: 1 }, // and where they hinge
        { y0: 1.04, y1: 1.12, s0: 0.04, s1: 0.09, d: 0.012, part: TRIM, fine: 1 },          // handle
        { y0: 0.595, y1: 0.62, s0: 0, s1: 0.70, d: 0.045, part: TRIM, fine: 1 },            // step on the bumper
        { y0: 0.45, y1: 0.50, s0: 0.72, s1: 0.92, d: 0.03, part: TAIL, soft: 1, fine: 1 },  // reflectors
        { y0: 0.86, y1: 1.02, s0: 0.14, s1: 0.66, d: -0.016, part: BODY },                  // plate recess
        { y0: 1.37, y1: 1.80, s0: 0.07, s1: 0.76, d: -0.008, part: GLASS },                 // door windows
        { y0: 0.95, y1: 1.56, s0: 0.905, s1: 1.07, d: 0.008, part: TAIL },                  // tall lamps on the posts
        { y0: 1.02, y1: 1.12, s0: 0.925, s1: 1.0, d: 0.008, part: REFL, soft: 1 },
        { y0: i.eY - 0.02, y1: i.eY + 0.012, s0: 0, s1: 0.20, d: 0.012, part: TAIL, fine: 1 },
      ],
    },
  }, far);
}

// Compact five-door hatchback: 4.28 x 1.79 x 1.46 m on a 2.64 m wheelbase. A thin grille strip joining slim lamps, a
// wide low intake, a thick rear pillar, lamps across the corners of an upright tail.
export function hatchGeo(far) {
  const gl = pl([[0.27, 0.66], [0.50, 0.52]]);
  return bodyGeo({
    kind: 5, grille: 1, zr: -2.14, zf: 2.14, zrBody: -2.11, zfBody: 2.115, w: 0.875, clear: 0.16, roofW: 0.64, roll: 0.055, tuck: 0.04, rocker: 0.055,
    top: [[-2.11, 1.345], [-1.70, 1.42], [-0.90, 1.455], [-0.20, 1.46], [0.30, 1.42], [0.98, 1.025], [1.16, 1.005], [1.70, 0.945], [2.115, 0.805]],
    belt: [[-2.11, 1.03], [-1.50, 1.01], [0.88, 0.97], [0.98, 0.995], [1.16, 0.975], [1.70, 0.915], [2.115, 0.775]],
    side: [0.46, 0.70, 0.13], sec: () => [-0.012, 0.004, 0.0, -0.02],
    wheels: [-1.36, 1.28], wr: 0.32, ww: 0.22, track: 0.775,
    arch: { n: 2.3, rz: 0.385, top: 0.69, lip: 0.014, flare: 0.022, reach: 0.20 },
    windshield: [0.34, 0.96], rearGlass: [], sideGlass: [-1.52, 0.90], pillars: [-0.12, -1.06],
    doors: [0.96, -0.12, -1.06],
    dome: { f2: 0.70, f3: 0.50, h: 0.012 },
    cladding: true, blackFrame: true, mirror: BODY, handle: BODY, mir: CAR_MIR,
    lampY: 0.79, tailY: 0.92,
    nose: {
      r: 0.30, rz: 0.26, bow: 0.07, yMin: 0.20, yMax: 0.85, rake: [[0.50, 0], [0.78, 0.055]],
      prof: [[0.20, -0.05], [0.28, 0], [0.50, 0], [0.77, -0.05]],
      feats: [
        { y0: 0, y1: 0.245, s0: 0, d: -0.012, part: TRIM },                                 // chin
        { y0: 0.27, y1: 0.50, s0: 0, s1: gl, d: -0.025, part: GRILLE },                     // wide low intake
        { y0: 0.31, y1: 0.42, s0: 0.72, s1: 0.84, d: -0.02, part: LAMP, fine: 1 },          // fog lamps
        { y0: 0.34, y1: 0.39, s0: 0.745, s1: 0.815, d: -0.02, part: REFL, soft: 1 },
        { y0: 0.64, y1: 0.728, s0: 0, s1: 0.44, d: -0.018, part: GRILLE },                  // grille strip
        { y0: 0.652, y1: 0.664, s0: 0, s1: 0.44, d: -0.006, part: CHROME, fine: 1 },
        { y0: 0.636, y1: 0.75, s0: pl([[0.636, 0.48], [0.75, 0.44]]), s1: 1.0, d: -0.004, part: LAMP, soft: 1 },
        { y0: 0.662, y1: 0.716, s0: 0.52, s1: 0.63, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.662, y1: 0.716, s0: 0.66, s1: 0.77, d: -0.004, part: REFL, soft: 1 },
        { y0: 0.73, y1: 0.75, s0: 0.48, s1: 0.94, d: -0.004, part: DRL, soft: 1 },
      ],
    },
    tail: {
      len: 0.32, r: 0.085, rz: 0.085, bow: 0.015, yMin: 0.22,
      rake: [[0.70, 0], [0.98, 0.035], [1.36, 0.20]],
      prof: [[0.22, 0], [0.36, 0.025], [0.55, 0.025], [0.60, 0]],                           // the bumper
      feats: (i) => [
        { y0: 0, y1: 0.36, s0: 0, s1: 0.70, d: 0, part: TRIM, soft: 1 },                    // black lower panel
        { y0: 0.40, y1: 0.435, s0: 0.60, s1: 0.80, d: 0.0, part: TAIL, soft: 1, fine: 1 },  // reflectors
        { y0: 0.595, y1: 0.613, s0: 0, s1: 0.90, d: -0.015, part: TRIM, fine: 1 },          // gap under the hatch
        { y0: 0.68, y1: 0.815, s0: 0, s1: 0.27, d: -0.016, part: BODY },                    // plate recess
        { y0: 0.80, y1: 0.99, s0: pl([[0.80, 0.52], [0.99, 0.40]]), s1: 1.07, d: 0.006, part: TAIL },
        { y0: 0.875, y1: 0.925, s0: 0.54, s1: 0.68, d: 0.006, part: REFL, soft: 1 },
        { y0: i.yb - 0.005, y1: i.g1 - 0.025, s0: 0, s1: 0.70, d: -0.006, part: GLASS },    // hatch glass
        { y0: i.g1 + 0.012, y1: 9, s0: 0, s1: 0.74, d: 0.06, part: BODY },                  // spoiler
        { y0: i.g1 + 0.026, y1: i.g1 + 0.046, s0: 0, s1: 0.18, d: 0.06, part: TAIL, soft: 1, fine: 1 },
      ],
    },
  }, far);
}
