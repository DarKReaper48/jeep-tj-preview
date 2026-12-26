// The creek on the hilltop: where it runs, how high its water stands, and what it does to a Jeep that drives through.
// Melting snow feeds it. It crosses the second loop at a ford and leaves over the eastern rim.
//
// What it wets stays wet for a while: the tires until they have rolled dry, and the ground they drip on until the sun
// has dried it. Wet ground grips less, see `wet` in surfaces.js. All of this is made up but the forces.
import * as THREE from 'three';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** From the snow to beyond the rim. The ford is where it is wide. */
const COURSE = [[14.5, -47], [14.3, -41.5], [16.2, -36], [19.4, -30], [22.6, -25.4], [26.2, -22], [29.6, -18.6], [33.2, -16.2], [37.4, -15.3], [42.5, -16], [48, -15], [55, -13.4], [63, -14.2], [74, -13]];
/** Deep enough to drown the engine, clear of the trail. Its bed slopes down over `slope` metres from its edge. */
export const POOL = { x: 18.4, z: -31.6, half: 5.6, long: 3.6, deep: 1.32, slope: 5.2 };
export const FORD = { x: 33, z: -16.4, half: 2.9, long: 3.4, deep: 0.36, slope: 1.5 };
const STEP = 0.25; // metres between two points along it, and between two of the stored levels
const BANK = 2.9; // how wide the slope down to the water is
const FREE = 0.14; // the lowest bank stands this far above the water
const REACH = 1.6; // beyond the edge of the water its level is still known this far, to draw it up to the banks

const WATER = 1000, G = 9.81; // kg/m3, m/s2
/**
 * Drag of a tire standing in the water, as for any blunt thing. Model cars standing in a flood came to 1.0 to 1.8 (UNSW
 * Water Research Laboratory, report 2017/07). The rear tires run in the wake of the front ones: that share is a guess.
 */
const DRAG = 1.2, WAKE = 0.6;
const CURRENT = 0.25; // m/s over the ford, a guess
/** A tire is dry again after about three times this many metres. Nobody seems to have measured it, so it is a guess. */
const ROLL_DRY = 8;
const SUN_DRY = 150; // seconds until a wet track has gone, a guess
const CELL = 0.1; // of the map of wet ground, in metres

export class Creek {
  /** `natural(x, z)` is the ground before the creek has cut into it. `land` is the box wet ground is kept for. */
  constructor(natural, land) {
    const curve = new THREE.CatmullRomCurve3(COURSE.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
    const n = Math.round(curve.getLength() / STEP), points = curve.getSpacedPoints(n).map((p) => ({ x: p.x, z: p.z }));
    const at = (spot) => points.reduce((best, p, i) => (Math.hypot(p.x - spot.x, p.z - spot.z) < Math.hypot(points[best].x - spot.x, points[best].z - spot.z) ? i : best), 0);
    const spots = [POOL, FORD].map((spot) => ({ ...spot, i: at(spot) }));
    // Water only runs downhill: it stands below the lower bank here and everywhere before.
    let level = Infinity;
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(n, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z), young = smooth(0, 16, i * STEP);
      p.tx = (b.x - a.x) / l;
      p.tz = (b.z - a.z) / l;
      p.half = 0.45 + 0.5 * young + 0.14 * Math.sin(i * STEP * 0.9);
      p.deep = 0.1 + 0.12 * young;
      p.slope = Math.min(1.5, 0.8 * p.half);
      for (const spot of spots) {
        const wide = Math.exp(-((((i - spot.i) * STEP) / spot.long) ** 4));
        for (const k of ['half', 'deep', 'slope']) p[k] += (spot[k] - p[k]) * wide;
      }
      const out = p.half + 0.8;
      for (const k of [-out, 0, out]) level = Math.min(level, natural(p.x - p.tz * k, p.z + p.tx * k) - FREE);
      p.level = level;
    });
    // No steps in it, and level where it is wide.
    const round = Math.round(4 / STEP), raw = points.map((p) => p.level);
    points.forEach((p, i) => {
      let sum = 0;
      for (let k = -round; k <= round; k++) sum += raw[clamp(i + k, 0, n)];
      p.level = Math.min(raw[i], sum / (2 * round + 1));
      for (const spot of spots) p.level += (raw[spot.i] - p.level) * smooth(spot.half + 6, spot.half + 2, Math.abs(i - spot.i) * STEP);
    });
    const room = FORD.half * FORD.deep;
    for (const p of points) p.speed = Math.min(1.1, (CURRENT * room) / (p.half * p.deep));
    this.points = points;
    this.box = { x0: Math.min(...points.map((p) => p.x)) - 9, x1: Math.max(...points.map((p) => p.x)), z0: Math.min(...points.map((p) => p.z)) - 3, z1: Math.max(...points.map((p) => p.z)) + 7 };
    this.land = land;
    this.w = Math.round((land.x1 - land.x0) / CELL);
    this.h = Math.round((land.z1 - land.z0) / CELL);
    this.wet = new Uint8Array(this.w * this.h);
    this.last = [];
    this.reset();
  }

  /** The closest point of its middle and how far that is, or null where the creek is nowhere near. */
  near(x, z) {
    const { box, points } = this;
    if (x < box.x0 || x > box.x1 || z < box.z0 || z > box.z1) return null;
    let best = 90, at = null;
    for (const p of points) {
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) [best, at] = [d, p];
    }
    if (!at) return null;
    const along = clamp((x - at.x) * at.tx + (z - at.z) * at.tz, -STEP, STEP);
    return { at, off: Math.hypot(x - at.x - at.tx * along, z - at.z - at.tz * along) };
  }

  /** The point of its middle nearest to a spot, however far. */
  nearest({ x, z }) {
    const p = this.points.reduce((a, b) => ((a.x - x) ** 2 + (a.z - z) ** 2 < (b.x - x) ** 2 + (b.z - z) ** 2 ? a : b));
    return { x: p.x, y: p.level, z: p.z };
  }

  /** The ground with the bed and the banks cut into it. */
  carve(x, z, h) {
    const found = this.near(x, z);
    if (!found) return h;
    const { at: { half, deep, slope, level }, off } = found, out = off - half;
    if (out >= BANK) return h;
    if (out <= 0) return level - deep * smooth(0, slope, -out) * (1 + 0.12 * Math.sin(x * 2.3 + z) * Math.sin(z * 1.9 - x * 0.7));
    const high = Math.max(h, level + FREE * smooth(BANK, 1, out)); // no way out for the water
    return level + (high - level) * smooth(-0.35, BANK, out);
  }

  /** With the ground finished: keep the level and the current of the water round every point. */
  fill(ground) {
    const { box } = this, nx = (this.nx = Math.ceil((box.x1 - box.x0) / STEP) + 1), nz = (this.nz = Math.ceil((box.z1 - box.z0) / STEP) + 1);
    this.level = new Float32Array(nx * nz).fill(-Infinity);
    this.flow = new Float32Array(nx * nz * 2);
    const deep = (this.depth = new Float32Array(nx * nz).fill(-1)); // below zero is how far a bank stands above the water
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const x = box.x0 + i * STEP, z = box.z0 + j * STEP, found = this.near(x, z);
      if (!found || found.off > found.at.half + REACH) continue;
      const { at, off } = found, fast = at.speed * smooth(at.half + 0.2, at.half * 0.4, off);
      this.level[k] = at.level;
      deep[k] = at.level - ground(x, z);
      this.flow.set([at.tx * fast, at.tz * fast], k * 2);
    }
    this.ground = ground;
    // The banks are always damp.
    this.damp = new Uint8Array(this.w * this.h);
    const { land, w } = this;
    for (let j = Math.max(0, Math.floor((box.z0 - land.z0) / CELL)); j < Math.min(this.h, (box.z1 - land.z0) / CELL); j++) {
      for (let i = Math.max(0, Math.floor((box.x0 - land.x0) / CELL)); i < w; i++) {
        const x = land.x0 + (i + 0.5) * CELL, z = land.z0 + (j + 0.5) * CELL, k = this._at(x, z);
        if (k < 0 || this.level[k] === -Infinity) continue;
        this.damp[j * w + i] = 255 * smooth(0.13, 0.03, ground(x, z) - this.level[k]);
      }
    }
    this.reset();
  }

  _at(x, z) {
    const i = Math.round((x - this.box.x0) / STEP), j = Math.round((z - this.box.z0) / STEP);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  /** Height of the water here, or -Infinity where there is none. */
  levelAt(x, z) {
    const k = this._at(x, z);
    return k < 0 || this.level[k] === -Infinity || this.level[k] <= this.ground(x, z) ? -Infinity : this.level[k];
  }

  /** How wet the ground is, 0 to 1. */
  wetAt(x, z) {
    const { land } = this, i = Math.floor((x - land.x0) / CELL), j = Math.floor((z - land.z0) / CELL);
    return i < 0 || j < 0 || i >= this.w || j >= this.h ? 0 : this.wet[j * this.w + i] / 255;
  }

  /** Everything dries at once. */
  reset() {
    if (this.damp) this.wet.set(this.damp);
    this.fresh = [[0, 0, this.w, this.h]]; // the parts that changed since they were last drawn
    this.active = null; // the box round everything still drying
    this.owed = 0;
    this.last = [];
  }

  /**
   * One step of physics: the water lifts and holds back whatever stands in it, and wets the tires. Call it before
   * `sim.step`. A tire full of air pushes its whole volume of water aside, and is lifted by the weight of that.
   */
  step(dt, sim) {
    this.wading = 0; // how deep the deepest wheel stands
    this.room = Infinity; // how far the engine's air intake is above the water, in metres
    if (sim.spec.intake) {
      const [x, y, z] = sim.toWorld(sim.spec.intake);
      this.room = y - this.levelAt(x, z);
    }
    sim.wheels.forEach((w) => {
      const [x, y, z] = w.centre, { radius: R, width } = w, level = this.levelAt(x, z), deep = level - (y - R);
      const rolled = Math.abs(w.spin) * R * dt;
      if (!(deep > 0)) {
        w.deep = 0;
        // Over wet ground a tire doesn't dry.
        const [cx, , cz] = w.contact;
        w.wet = Math.max(w.wet * Math.exp(-rolled / ROLL_DRY - dt / SUN_DRY), w.load ? 0.7 * this.wetAt(cx, cz) : 0);
        return;
      }
      w.deep = Math.min(deep, 2 * R);
      w.wet = Math.min(1, w.wet + rolled / 0.8 + dt * 1.5);
      this.wading = Math.max(this.wading, w.deep);
      const d = w.deep, side = R * R * Math.acos(clamp(1 - d / R, -1, 1)) - (R - d) * Math.sqrt(Math.max(0, 2 * R * d - d * d));
      const k = this._at(x, z), { R: B } = sim, c = Math.cos(w.steer), s = Math.sin(w.steer);
      let ax = B[2] * c + B[0] * s, az = B[8] * c + B[6] * s; // along the hub
      const l = Math.hypot(ax, az) || 1;
      ax /= l;
      az /= l;
      const u = w.velocity ?? sim.v, ux = u[0] - this.flow[k * 2], uz = u[2] - this.flow[k * 2 + 1], fast = Math.hypot(ux, uz);
      const across = fast ? Math.abs(ux * ax + uz * az) / fast : 0, front = d * width * Math.sqrt(1 - Math.min(1, across * across)) * (w.front === sim.speed >= 0 ? 1 : WAKE);
      const push = 0.5 * WATER * DRAG * (front + side * across) * fast;
      w.water[0] = -push * ux;
      w.water[1] = WATER * G * side * width - 0.5 * WATER * width * R * Math.abs(u[1]) * u[1];
      w.water[2] = -push * uz;
    });
    // The belly, the bumpers and the grille, should it reach them. The few dozen points of the hull share about 1 m2
    // between them in water up to the hood. The cab fills up as it goes in, so the body doesn't float: a guess.
    for (const h of sim.hull) {
      const p = [0, 1, 2].map((k) => sim.pos[k] + sim.R[k * 3] * h[0] + sim.R[k * 3 + 1] * h[1] + sim.R[k * 3 + 2] * h[2]), under = this.levelAt(p[0], p[2]) - p[1];
      if (!(under > 0)) continue;
      const push = -0.5 * WATER * 0.055 * Math.min(under, 0.4) * Math.hypot(...sim.v);
      sim.external.push({ point: p, force: sim.v.map((v) => v * push) });
    }
  }

  /** Once a frame: the tires leave wet tracks, and older ones dry. */
  print(sim, dt) {
    sim.wheels.forEach((w, i) => {
      const [x, , z] = w.contact, was = this.last[i];
      if (!w.load || w.wet < 0.06) return (this.last[i] = null);
      const moved = was ? Math.hypot(x - was[0], z - was[1]) : 9;
      if (moved < 0.03) return;
      const steps = moved > 1.5 ? 1 : Math.ceil(moved / 0.09);
      for (let k = 1; k <= steps; k++) {
        const t = steps > 1 ? k / steps : 1;
        this.splash(was && steps > 1 ? was[0] + (x - was[0]) * t : x, was && steps > 1 ? was[1] + (z - was[1]) * t : z, 0.17, 0.95 * w.wet);
      }
      this.last[i] = [x, z];
    });
    this.owed += (dt * 255) / SUN_DRY;
    if (this.owed < 4 || !this.active) return;
    const less = Math.floor(this.owed), { w, wet, damp } = this, [i0, j0, i1, j1] = this.active;
    this.owed -= less;
    const left = [1e9, 1e9, 0, 0];
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      const k = j * w + i;
      if (wet[k] <= damp[k]) continue;
      wet[k] = Math.max(damp[k], wet[k] - less);
      if (wet[k] === damp[k]) continue;
      left[0] = Math.min(left[0], i);
      left[1] = Math.min(left[1], j);
      left[2] = Math.max(left[2], i + 1);
      left[3] = Math.max(left[3], j + 1);
    }
    this.fresh.push([i0, j0, i1 - i0, j1 - j0]);
    this.active = left[2] ? left : null;
  }

  /** Wet the ground round a spot, `much` from 0 to 1. */
  splash(x, z, r, much) {
    const { land, w, h, wet } = this, cx = (x - land.x0) / CELL, cz = (z - land.z0) / CELL, R = r / CELL;
    const i0 = Math.max(0, Math.floor(cx - R)), i1 = Math.min(w, Math.ceil(cx + R)), j0 = Math.max(0, Math.floor(cz - R)), j1 = Math.min(h, Math.ceil(cz + R));
    if (i1 <= i0 || j1 <= j0) return;
    let any = false;
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
      const to = 255 * much * smooth(R + 0.4, R - 0.5, Math.hypot(i + 0.5 - cx, j + 0.5 - cz)), k = j * w + i;
      if (to <= wet[k]) continue;
      wet[k] = to;
      any = true;
    }
    if (!any) return;
    this.fresh.push([i0, j0, i1 - i0, j1 - j0]);
    const a = this.active;
    this.active = a ? [Math.min(a[0], i0), Math.min(a[1], j0), Math.max(a[2], i1), Math.max(a[3], j1)] : [i0, j0, i1, j1];
  }
}
export { CELL, STEP };
