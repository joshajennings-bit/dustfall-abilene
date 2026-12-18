// The three full-size pickups, built by carbody.js. No badges, no lettering.
import { bodyGeo, pl, mix, sstep, BODY, TRIM, LAMP, CHROME, GRILLE, TAIL, DRL, REFL } from './carbody.js';

// ---- the models --------------------------------------------------------------------------------
// Sizes are the makers' published ones for a four-door cab with the short bed on four-wheel drive: overall length,
// width, height, wheelbase, track, tyre. Heights of the bonnet, belt and bed rails, the arch openings and the layout
// of each face follow the current trucks. s runs sideways across the face and on round the corner (the corner
// begins about 0.8 m out and is done by about 1.15), y is height above the road, d is depth: minus is set back.

// 5.89 x 2.03 x 1.96 m on a 3.68 m wheelbase. Bracket-shaped running lamps round stacked headlamps, a wide bright
// grille with two heavy bars, a bright bumper, a domed bonnet, a glass line that steps down at the front doors.
export function pickupGeo(far) {
  const gs = pl([[0.905, 0.52], [0.975, 0.595], [1.31, 0.595]]);       // grille opening, lower corners cut off
  return bodyGeo({
    kind: 1, zr: -2.945, zf: 2.945, zrBody: -2.855, zfBody: 2.875, w: 1.0, clear: 0.43, roofW: 0.86, roll: 0.035, tuck: 0.03, rocker: 0.13,
    top: [[-2.855, 1.42], [-1.18, 1.42, 1], [-1.172, 1.50, 1], [-1.142, 1.84, 1], [-1.13, 1.905, 1], [-0.60, 1.955], [0.10, 1.96], [0.56, 1.925], [1.27, 1.435], [1.50, 1.425], [2.30, 1.40], [2.875, 1.375]],
    belt: [[-2.855, 1.40], [-1.12, 1.40], [0.30, 1.40], [0.52, 1.35], [1.10, 1.35], [1.27, 1.39], [1.50, 1.385], [2.875, 1.335]],
    side: [0.80, 1.02, 0.15],
    wheels: [-1.75, 1.93], wr: 0.415, ww: 0.285, track: 0.862,
    arch: { n: 2.9, rz: 0.505, top: 0.955, lip: 0.022, flare: 0.022, reach: 0.26 },
    windshield: [0.60, 1.25], rearGlass: [-1.172, -1.142], sideGlass: [-0.98, 1.10], pillars: [0.02],
    doors: [1.19, 0.02, -1.02], bed: [-2.855, -1.176, 0.90], seam: -1.196,
    dome: { f2: 0.74, f3: 0.64, h: 0.026 },
    cladding: false, blackFrame: true, mirror: BODY, handle: BODY, steps: [-1.0, 1.15], vent: [1.305, 1.25, TRIM],
    lampY: 1.385, tailY: 1.21,
    nose: {
      r: 0.20, rz: 0.26, bow: 0.05, yMin: 0.40, yMax: 1.40,
      prof: [[0.40, -0.06], [0.57, -0.02], [0.90, 0], [1.37, -0.022]],
      yBot: (s) => (s < 0.74 ? 0.40 : s < 0.80 ? mix(0.40, 0.46, (s - 0.74) / 0.06) : 0.46),
      feats: [
        { y0: 0, y1: 0.565, s0: 0, d: -0.02, part: TRIM },                                  // valance and air dam
        { y0: 0.565, y1: 0.885, s0: 0, s1: 'end', d: 0.07, part: CHROME },                  // bumper
        { y0: 0.635, y1: 0.775, s0: 0, s1: 0.40, d: 0.025, part: GRILLE },                  // intake in the bumper
        { y0: 0.665, y1: 0.765, s0: 0.64, s1: 0.86, d: 0.05, part: LAMP },                  // fog lamps
        { y0: 0.685, y1: 0.745, s0: 0.67, s1: 0.83, d: 0.05, part: REFL, soft: 1 },
        { y0: 0.885, y1: 1.325, s0: 0, s1: 0.625, d: 0.006, part: CHROME },                 // grille surround
        { y0: 0.905, y1: 1.305, s0: 0, s1: gs, d: -0.045, part: GRILLE },                   // the opening
        { y0: 0.995, y1: 1.050, s0: 0, s1: gs, d: -0.004, part: CHROME },                   // two bars
        { y0: 1.160, y1: 1.215, s0: 0, s1: gs, d: -0.004, part: CHROME },
        { y0: 0.93, y1: 1.315, s0: 0.625, s1: 1.15, d: -0.004, part: LAMP, soft: 1 },       // headlamp
        { y0: 1.272, y1: 1.315, s0: 0.66, s1: 1.01, d: -0.004, part: DRL, soft: 1 },        // running lamp: top
        { y0: 0.93, y1: 1.315, s0: 0.965, s1: 1.01, d: -0.004, part: DRL, soft: 1 },        // outer stroke
        { y0: 0.93, y1: 0.973, s0: 0.66, s1: 1.01, d: -0.004, part: DRL, soft: 1 },         // bottom
        { y0: 1.005, y1: 1.115, s0: 0.70, s1: 0.925, d: -0.004, part: REFL, soft: 1 },      // two stacked lamps
        { y0: 1.135, y1: 1.245, s0: 0.70, s1: 0.925, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.325, y1: 9, s0: 0, d: 0.012, part: BODY },                                  // leading edge of the bonnet
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.52 : 0.43),
      feats: [
        { y0: 0, y1: 0.80, s0: 0, s1: 1.20, d: 0.09, part: CHROME },                        // step bumper
        { y0: 0.765, y1: 0.80, s0: 0, s1: 0.56, d: 0.09, part: TRIM, soft: 1, fine: 1 },             // its step pad
        { y0: 0.58, y1: 0.70, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },                       // plate recess
        { y0: 0.80, y1: 0.865, s0: 0, s1: 1.06, d: -0.05, part: TRIM },                     // gap under the gate
        { y0: 0.865, y1: 9, s0: 0.80, s1: 0.812, d: -0.014, part: TRIM, fine: 1 },                   // gate shut line
        { y0: 0.975, y1: 1.30, s0: 0, s1: 0.67, d: -0.012, part: BODY },                    // pressed panel, and one inside it
        { y0: 1.045, y1: 1.23, s0: 0, s1: 0.52, d: -0.024, part: BODY },
        { y0: 1.315, y1: 1.365, s0: 0, s1: 0.10, d: -0.014, part: TRIM, fine: 1 },                   // handle
        { y0: 1.02, y1: 1.395, s0: 0.83, s1: 1.14, d: 0.006, part: TAIL },                  // tail lamps: a red bracket
        { y0: 1.10, y1: 1.315, s0: 0.83, s1: 0.945, d: 0.006, part: LAMP, soft: 1 },
        { y0: 1.165, y1: 1.25, s0: 0.85, s1: 0.925, d: 0.006, part: REFL, soft: 1 },
        { y0: 1.385, y1: 9, s0: 0, s1: 0.80, d: 0.014, part: BODY },                        // lip along the top of the gate
      ],
    },
  }, far);
}
// 5.89 x 2.06 x 1.92 m on a 3.75 m wheelbase. A tall square nose that is nearly all black grille, one bar in the body
// colour across it joining slim lamps, running lamps that turn down at the outer ends, squared-off wheel arches, a
// glass line that kicks up at the back doors, and steps let into the corners of the rear bumper.
export function pickupSGeo(far) {
  return bodyGeo({
    kind: 6, grille: 1, zr: -2.945, zf: 2.945, zrBody: -2.855, zfBody: 2.885, w: 1.015, clear: 0.43, roofW: 0.88, roll: 0.03, tuck: 0.025, rocker: 0.13,
    top: [[-2.855, 1.44], [-1.21, 1.44, 1], [-1.202, 1.52, 1], [-1.172, 1.82, 1], [-1.16, 1.875, 1], [-0.60, 1.915], [0.15, 1.92], [0.62, 1.885], [1.31, 1.475], [1.55, 1.47], [2.35, 1.46], [2.885, 1.445]],
    belt: [[-2.855, 1.42], [-1.215, 1.428], [-1.16, 1.465], [-0.82, 1.47], [-0.55, 1.425], [1.15, 1.42], [1.31, 1.44], [1.55, 1.435], [2.885, 1.41]],
    side: [0.82, 1.04, 0.17], sec: () => [0, 0.004, 0.010, -0.008],
    wheels: [-1.78, 1.97], wr: 0.42, ww: 0.285, track: 0.875,
    arch: { n: 4.6, rz: 0.52, top: 0.955, lip: 0.02, flare: 0.028, reach: 0.30 },
    windshield: [0.66, 1.29], rearGlass: [-1.202, -1.172], sideGlass: [-1.02, 1.13], pillars: [0.04],
    doors: [1.22, 0.04, -1.05], bed: [-2.855, -1.206, 0.92], seam: -1.226,
    dome: { f2: 0.60, f3: 0.48, h: 0.032 },
    cladding: false, blackFrame: true, mirror: TRIM, handle: BODY,
    lampY: 1.455, tailY: 1.205,
    nose: {
      r: 0.16, rz: 0.20, bow: 0.04, yMin: 0.40, yMax: 1.48,
      prof: [[0.40, -0.05], [0.52, -0.01], [0.745, 0], [1.44, -0.012]],
      yBot: (s) => (s < 0.9 ? 0.40 : 0.47),
      feats: [
        { y0: 0, y1: 0.475, s0: 0, d: -0.02, part: TRIM },
        { y0: 0.475, y1: 0.745, s0: 0, s1: 'end', d: 0.065, part: BODY },                   // bumper, painted
        { y0: 0.525, y1: 0.695, s0: 0, s1: 0.50, d: 0.02, part: GRILLE },                   // lower intake
        { y0: 0.555, y1: 0.655, s0: 0.68, s1: 0.88, d: 0.045, part: LAMP },                 // fog lamps
        { y0: 0.575, y1: 0.635, s0: 0.705, s1: 0.855, d: 0.045, part: REFL, soft: 1 },
        { y0: 0.745, y1: 1.41, s0: 0, s1: 0.69, d: 0.004, part: TRIM },                     // grille surround
        { y0: 0.765, y1: 1.39, s0: 0, s1: 0.665, d: -0.04, part: GRILLE },
        { y0: 1.185, y1: 1.265, s0: 0, s1: 0.665, d: -0.002, part: BODY },                  // the bar
        { y0: 1.165, y1: 1.285, s0: 0.69, s1: 1.11, d: -0.004, part: LAMP, soft: 1 },       // slim headlamps
        { y0: 1.183, y1: 1.248, s0: 0.715, s1: 0.83, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.183, y1: 1.248, s0: 0.845, s1: 0.945, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.015, y1: 1.15, s0: 0.705, s1: 0.99, d: -0.004, part: LAMP, soft: 1 },       // the main lamps, stacked under them
        { y0: 1.04, y1: 1.125, s0: 0.73, s1: 0.925, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.262, y1: 1.285, s0: 0.70, s1: 0.99, d: -0.004, part: DRL, soft: 1 },        // running lamp along the top
        { y0: 1.015, y1: 1.285, s0: 0.955, s1: 0.99, d: -0.004, part: DRL, soft: 1 },       // and down the outer end
        { y0: 1.41, y1: 9, s0: 0, d: 0.012, part: BODY },
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.50 : 0.43),
      feats: [
        { y0: 0, y1: 0.78, s0: 0, s1: 1.20, d: 0.09, part: BODY },                          // bumper, painted
        { y0: 0.60, y1: 0.715, s0: 0.76, s1: 0.99, d: 0.04, part: TRIM },                   // corner steps
        { y0: 0.745, y1: 0.78, s0: 0, s1: 0.70, d: 0.09, part: TRIM, soft: 1, fine: 1 },
        { y0: 0.56, y1: 0.68, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },
        { y0: 0.78, y1: 0.85, s0: 0, s1: 1.06, d: -0.05, part: TRIM },
        { y0: 0.85, y1: 9, s0: 0.83, s1: 0.842, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.10, y1: 1.30, s0: 0, s1: 0.70, d: -0.012, part: BODY },                     // pressed band
        { y0: 1.33, y1: 1.385, s0: 0, s1: 0.11, d: -0.014, part: TRIM, fine: 1 },
        { y0: 0.985, y1: 0.997, s0: 0, s1: 0.83, d: -0.012, part: BODY },                   // crease across the gate
        { y0: 0.99, y1: 1.415, s0: 0.86, s1: 1.13, d: 0.006, part: TAIL },                  // tall lamps with a clear band
        { y0: 1.16, y1: 1.225, s0: 0.875, s1: 1.03, d: 0.006, part: REFL, soft: 1 },
        { y0: 1.405, y1: 9, s0: 0, s1: 0.83, d: 0.014, part: BODY },
      ],
    },
  }, far);
}
// 5.93 x 2.04 x 1.98 m on a 3.70 m wheelbase. A six-sided grille in a heavy dark frame that runs from the bonnet down
// into the bumper, slim lamps over an upright dark duct at each corner, blistered wheel arches, a scoop along the
// bottom of the doors.
export function pickupTGeo(far) {
  const go = pl([[0.50, 0.50], [0.72, 0.635], [1.02, 0.675], [1.345, 0.615]]), gi = (y) => go(y) - 0.065;
  return bodyGeo({
    kind: 7, grille: 2, zr: -2.965, zf: 2.965, zrBody: -2.875, zfBody: 2.90, w: 1.0, clear: 0.43, roofW: 0.85, roll: 0.04, tuck: 0.035, rocker: 0.14,
    top: [[-2.875, 1.43], [-1.20, 1.43, 1], [-1.192, 1.51, 1], [-1.162, 1.86, 1], [-1.15, 1.925, 1], [-0.60, 1.975], [0.10, 1.98], [0.56, 1.945], [1.25, 1.445], [1.50, 1.44], [2.30, 1.42], [2.90, 1.385]],
    belt: [[-2.875, 1.41], [-1.13, 1.41], [1.10, 1.40], [1.25, 1.405], [1.50, 1.40], [2.90, 1.345]],
    side: [0.82, 1.04, 0.16],
    sec: (z) => { const k = sstep(-1.15, -0.85, z) * sstep(1.30, 1.0, z); return [-0.024 * k, -0.005 * k, 0, 0]; },
    wheels: [-1.75, 1.95], wr: 0.42, ww: 0.295, track: 0.868,
    arch: { n: 3.3, rz: 0.515, top: 0.96, lip: 0.03, flare: 0.05, reach: 0.20 },
    windshield: [0.60, 1.23], rearGlass: [-1.192, -1.162], sideGlass: [-1.00, 1.07], pillars: [0.02],
    doors: [1.16, 0.02, -1.03], bed: [-2.875, -1.196, 0.91], seam: -1.216,
    dome: { f2: 0.66, f3: 0.54, h: 0.03 },
    cladding: true, blackFrame: true, mirror: TRIM, handle: BODY,
    lampY: 1.395, tailY: 1.21,
    nose: {
      r: 0.22, rz: 0.28, bow: 0.06, yMin: 0.38, yMax: 1.42,
      prof: [[0.38, -0.07], [0.55, -0.02], [0.90, 0], [1.39, -0.03]],
      yBot: (s) => (s < 0.8 ? 0.38 : 0.47),
      feats: [
        { y0: 0, y1: 0.50, s0: 0, d: -0.02, part: TRIM },
        { y0: 0.50, y1: 0.90, s0: 0, s1: 'end', d: 0.055, part: BODY },                     // bumper corners, painted
        { y0: 0.585, y1: 0.665, s0: 0.74, s1: 0.92, d: 0.035, part: LAMP },
        { y0: 0.60, y1: 0.65, s0: 0.76, s1: 0.90, d: 0.035, part: REFL, soft: 1 },
        { y0: 0.92, y1: 1.215, s0: 0.83, s1: 0.99, d: -0.03, part: TRIM },                  // upright duct under each lamp
        { y0: 1.19, y1: 1.335, s0: 0.62, s1: 1.13, d: -0.004, part: LAMP, soft: 1 },        // slim headlamps
        { y0: 1.205, y1: 1.29, s0: 0.70, s1: 0.80, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.205, y1: 1.29, s0: 0.815, s1: 0.90, d: -0.004, part: REFL, soft: 1 },
        { y0: 1.308, y1: 1.335, s0: 0.66, s1: 0.96, d: -0.004, part: DRL, soft: 1 },
        { y0: 1.19, y1: 1.335, s0: 0.925, s1: 0.96, d: -0.004, part: DRL, soft: 1 },
        { y0: 0.44, y1: 1.345, s0: 0, s1: go, d: 0.03, part: TRIM },                        // the frame
        { y0: 0.56, y1: 1.285, s0: 0, s1: gi, d: -0.035, part: GRILLE },
        { y0: 0.80, y1: 0.875, s0: 0, s1: gi, d: 0.012, part: TRIM },                       // bar across the lower third
        { y0: 1.345, y1: 9, s0: 0, d: 0.012, part: BODY },
      ],
    },
    tail: {
      len: 0.40, r: 0.07, rz: 0.08, bow: 0.012, yMin: 0.43,
      yBot: (s) => (s < 1.20 ? 0.52 : 0.43),
      feats: [
        { y0: 0, y1: 0.80, s0: 0, s1: 1.20, d: 0.09, part: CHROME },
        { y0: 0.66, y1: 0.80, s0: 0, s1: 0.60, d: 0.09, part: TRIM, soft: 1 },              // black step across the middle
        { y0: 0.58, y1: 0.70, s0: 0, s1: 0.20, d: 0.06, part: TRIM, fine: 1 },
        { y0: 0.80, y1: 0.865, s0: 0, s1: 1.06, d: -0.05, part: TRIM },
        { y0: 0.865, y1: 9, s0: 0.80, s1: 0.812, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.07, y1: 1.27, s0: 0, s1: 0.62, d: -0.012, part: BODY },
        { y0: 1.30, y1: 1.35, s0: 0, s1: 0.10, d: -0.014, part: TRIM, fine: 1 },
        { y0: 1.00, y1: 1.41, s0: 0.83, s1: 1.20, d: 0.006, part: TAIL },                   // lamps that reach round onto the side
        { y0: 1.05, y1: 1.36, s0: 0.85, s1: 0.89, d: 0.006, part: REFL, soft: 1 },
        { y0: 0.90, y1: 0.912, s0: 0, s1: 0.80, d: -0.012, part: BODY },
        { y0: 1.375, y1: 9, s0: 0, s1: 0.80, d: 0.022, part: BODY },
      ],
    },
  }, far);
}
