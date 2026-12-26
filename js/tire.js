// A tire as the ground feels it: an inflated carcass with a belt of tread around it.
//
// Spokes from the hub find how far the ground reaches into the tire. The belt ties neighbouring spokes
// together, so the tread lifts off smoothly beside a rock and lies over an edge instead of being cut by it.
// The shape it settles in carries the load and is also the shape that is drawn (see tread.js).

import { surfacesAt } from './surfaces.js';

export const SPOKES = 57; // per row, from -105 to +105 degrees around straight down
export const ROWS = [-0.14, -0.07, 0, 0.07, 0.14]; // metres across the tread
const COUNT = ROWS.length;
const NODES = SPOKES * COUNT;
export const SPAN = (105 * Math.PI) / 180;
export const STEP = (2 * SPAN) / (SPOKES - 1);
export const ANGLE = Float64Array.from({ length: SPOKES }, (_, i) => i * STEP - SPAN);
export const SIN = ANGLE.map(Math.sin);
export const COS = ANGLE.map(Math.cos);
const CROWN = [0.0035, 0, 0, 0, 0.0035]; // the shoulders are this much lower

// How far a dent spreads along the belt, in radians. Measured footprints are 71 to 84 % as long as a plain
// circle pressed into the ground would leave, at any pressure, and this gives the same.
const SPREAD = 0.095;
const ALONG = (SPREAD / STEP) ** 2;
const ACROSS = 0.35;
const REACH = 9; // a dent has faded away this many spokes beyond the ground that makes it

/** Height over the ground, `t` metres out along a spoke from x, y, z. */
const above = (world, x, y, z, dx, dy, dz, t) => y + t * dy - world.heightAt(x + t * dx, z + t * dz);

const G = 9.81;
const PSI = 6.895; // kPa

/** Vertical stiffness in N/m from Rhyne's equation for radial tires. `size` is in mm, as on the sidewall. */
export function stiffness(psi, { width, aspect, rim }) {
  return 1000 * G * (0.00028 * psi * PSI * Math.sqrt((1.03 - 0.004 * aspect) * width * ((width * aspect) / 50 + rim)) + 3.45);
}

/**
 * What a pressure does to a tire. The stiffness follows the equation above. The rest are estimates, scaled
 * from a `known` pressure at which they are as given: the tire drags and leans more on softer sidewalls, and grips
 * each kind of ground a little better as more of the tread lies on it (see surfaces.js).
 */
export function inflate(psi, size, radius, load = 5000) {
  const soft = size.known / psi, sink = load / stiffness(psi, size);
  const tire = new Tire(radius);
  for (let r = 0; r < COUNT; r++) {
    for (let i = 0; i < SPOKES; i++) tire.ground[r * SPOKES + i] = COS[i] > 0.2 ? Math.max(0, radius - CROWN[r] - (radius - sink) / COS[i]) : 0;
  }
  tire.settle(120);
  let lift = 0;
  for (let n = 0; n < NODES; n++) lift += tire.push[n] * COS[n % SPOKES] ** 2;
  return { psi, spring: load / lift, on: surfacesAt(psi, size.known), drag: size.drag * soft ** 0.5, give: soft ** 0.5 };
}

export class Tire {
  constructor(radius) {
    this.radius = radius;
    this.least = radius * 0.5; // spokes end at the rim
    this.ground = new Float64Array(NODES); // how far the ground reaches in along each spoke
    this.depth = new Float64Array(NODES); // how far the tread is pushed in
    this.push = new Float64Array(NODES); // share of the load on each spoke, in metres of spring
    this.normal = new Float64Array(NODES * 3); // of the ground under each spoke that carries load
    this.under = new Uint8Array(NODES); // which surface that is
    this.damp = new Float32Array(NODES); // and how wet, 0 to 1
    this.known = new Uint8Array(NODES);
    this.shift = [0, 0]; // how far the tread is dragged from under the hub, forward and to the left
    this.middle = 0; // angle of the middle of the footprint
    this.tick = 0;
    this.from = 0; // the spokes that may be pushed in
    this.to = SPOKES - 1;
  }

  reset() {
    this.ground.fill(0);
    this.depth.fill(0);
    this.push.fill(0);
    this.shift.fill(0);
  }

  /** Radius of a row's tread before anything pushes on it. */
  rowRadius(r) {
    return this.radius - CROWN[r];
  }

  /**
   * Find the ground from hub C, with `a` to the left along the axle and `down` and `ahead` in the wheel's
   * plane. Returns true if the tire touches anything.
   */
  feel(world, C, a, down, ahead) {
    const { ground, least } = this, tick = ++this.tick;
    let first = SPOKES, last = -1;
    for (let r = 0; r < COUNT; r++) {
      const R = this.rowRadius(r), x = C[0] + a[0] * ROWS[r], y = C[1] + a[1] * ROWS[r], z = C[2] + a[2] * ROWS[r];
      let before = 0; // the last spoke, as it was a step ago
      for (let i = 0; i < SPOKES; i++) {
        const n = r * SPOKES + i, was = ground[n];
        // Spokes clear of the ground take turns, except beside one that touches it.
        const idle = !was && !before && !(i < SPOKES - 1 && ground[n + 1]) && (i + r + tick) & 3;
        before = was;
        if (idle) continue;
        const dx = COS[i] * down[0] + SIN[i] * ahead[0], dy = COS[i] * down[1] + SIN[i] * ahead[1], dz = COS[i] * down[2] + SIN[i] * ahead[2];
        let t, over, out, under; // the ground is between t, above it, and out, below it
        if (was) {
          // Most often it has moved less than 4 mm since the last step.
          over = above(world, x, y, z, dx, dy, dz, (t = Math.max(least, R - was - 0.004)));
          under = above(world, x, y, z, dx, dy, dz, (out = Math.min(R, R - was + 0.004)));
        }
        if (!was || over < 0 || under >= 0) {
          under = above(world, x, y, z, dx, dy, dz, (out = R));
          if (under >= 0) {
            ground[n] = 0;
            continue;
          }
          t = R - was;
          do {
            t = Math.max(least, t - 0.02);
            over = above(world, x, y, z, dx, dy, dz, t);
            if (over < 0) [out, under] = [t, over];
          } while (over < 0 && t > least);
          const guess = over > 0 ? t + ((out - t) * over) / (over - under) : t, at = above(world, x, y, z, dx, dy, dz, guess);
          if (at < 0) [out, under] = [guess, at];
          else [t, over] = [guess, at];
        }
        if (over > 0 && over - under > 1e-9) t += ((out - t) * over) / (over - under);
        ground[n] = R - t;
        if (i < first) first = i;
        if (i > last) last = i;
      }
    }
    const { depth, push } = this, from = Math.max(0, first - REACH), to = Math.min(SPOKES - 1, last + REACH);
    for (let i = this.from; i <= this.to; i++) if (i < from || i > to) for (let n = i; n < NODES; n += SPOKES) depth[n] = push[n] = 0;
    this.from = from;
    this.to = to;
    return last >= 0;
  }

  /** Where to find which way the ground faces under a spoke. Looked up every fourth step, with what it is made of. */
  facing(world, n, x, z) {
    const { normal } = this, k = n * 3;
    if (!this.known[n] || !((n + this.tick) & 3)) {
      const g = world.normalAt(x, z);
      normal[k] = g[0];
      normal[k + 1] = g[1];
      normal[k + 2] = g[2];
      if (world.surfaceAt) this.under[n] = world.surfaceAt(x, z);
      if (world.wetAt) this.damp[n] = world.wetAt(x, z);
      this.known[n] = 1;
    }
    return k;
  }

  /**
   * Let the belt settle over the ground: it is never inside it, and where it hangs free it bends back out
   * to its round shape. A few sweeps are enough while driving, since it starts from the last shape.
   */
  settle(sweeps = 4) {
    const { ground, depth, push, known, from, to } = this;
    for (let k = 0; k < sweeps; k++) {
      for (let r = 0; r < COUNT; r++) {
        for (let j = from; j <= to; j++) {
          const i = k & 1 ? to + from - j : j, n = r * SPOKES + i;
          let pull = ALONG * ((i > 0 ? depth[n - 1] : 0) + (i < SPOKES - 1 ? depth[n + 1] : 0)), hold = 1 + 2 * ALONG;
          if (r > 0) {
            pull += ACROSS * depth[n - SPOKES];
            hold += ACROSS;
          }
          if (r < COUNT - 1) {
            pull += ACROSS * depth[n + SPOKES];
            hold += ACROSS;
          }
          const free = pull / hold;
          if (ground[n] > free) {
            depth[n] = ground[n];
            push[n] = hold * ground[n] - pull;
          } else {
            depth[n] = free;
            push[n] = known[n] = 0;
          }
        }
      }
    }
  }

  /** The shape `from` once the wheel has been raised this far off flat ground. */
  raise(from, height) {
    for (let n = 0; n < NODES; n++) this.depth[n] = Math.max(0, from.depth[n] - height * Math.max(0.2, COS[n % SPOKES]));
    this.middle = from.middle;
    const left = Math.max(0, 1 - height / 0.05);
    this.shift[0] = from.shift[0] * left;
    this.shift[1] = from.shift[1] * left;
  }
}
