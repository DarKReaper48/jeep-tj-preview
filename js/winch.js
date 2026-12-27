// The winch on the front bumper: a steel line to a tree or a big rock, a motor that slows down the harder it pulls, and
// a brake that holds when it stands still. route.js finds the way the line takes. Knows nothing about the picture; winchview.js draws it.

import { Route, dist, hull, section, total } from './route.js';

const G = 9.81;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** The Warn M8000 on the Jeep, from its data sheet: 12 volts, first layer of line on the drum. */
export const M8000 = {
  pull: 3630 * G, // N, 8,000 lb
  speeds: [[0, 9.2], [910, 4.33], [1810, 3.02], [2720, 2.22], [3630, 1.46]], // kg of pull, metres a minute
  layers: [1, 0.91, 0.834, 0.779], // what each further layer of line on the drum leaves of the pull
  drum: 0.032, width: 0.23, // m, its radius and its length
  line: 30, thick: 0.0079, weight: 0.26, // m, m and kg for each metre
};
export const FASTER = 6; // times the real speed, which is a long wait
export const BREAKS = 9800 * 0.4536 * G; // N, where a steel line of 5/16 inch snaps
export const SOLID = 0.13; // m. Thinner trees are only used when asked for, see pick()
const THINNEST = 0.05, HEAVY = 6000; // m, and kg for a rock
const STRETCH = 1.5e6, MOUNT = 4e5; // N for a stretch of 100%, and N/m for the strap, the drum and the bumper
const KEEP = 5; // turns of line that stay on the drum
const NEAR = 1, WIDE = 1.45, ROUND = 1.15; // metres, radians to either side of the nose, and how much longer than straight the line may run over the ground
const STRAP = 0.35, HIGH = 0.5; // m: how far the hook hangs off the anchor, and how high the strap goes round a tree
const CLEAR = 0.6; // m from the fairlead: closer than this it doesn't pull the Jeep to something the line bends round
const SLIP = 0.03; // m that the way may get longer from one look to the next
const LAY = 8; // the way the line takes is worked out at every eighth step

/** Metres of line in each layer on the drum. */
const LAYERS = M8000.layers.map((_, i) => (M8000.width / M8000.thick) * 2 * Math.PI * (M8000.drum + M8000.thick * (i + 0.5)));

/** Share of the full pull with this much line paid out: less with every layer that is still on the drum. */
export function layer(out) {
  let left = M8000.line - out, i = 0;
  while (i < LAYERS.length - 1 && left > LAYERS[i]) left -= LAYERS[i++];
  return M8000.layers[i];
}

/** How fast the line comes in, in m/s, at this pull in N. A tenth above its rating the motor stalls. */
export function lineSpeed(pull, out) {
  const share = layer(out), kg = Math.max(0, pull) / G / share, { speeds } = M8000;
  let v = 0;
  for (let i = 1; i < speeds.length; i++) {
    const [a, va] = speeds[i - 1], [b, vb] = speeds[i];
    if (kg <= b) {
      v = va + ((vb - va) * (kg - a)) / (b - a);
      break;
    }
    if (i === speeds.length - 1) v = vb * clamp(1 - (kg - b) / (0.1 * b), 0, 1);
  }
  return v / share / 60;
}

/** A tight strap bridges the hollows of a rock. From how far the rock reaches out all round to how far the strap does, in three times as many directions. */
const tight = (rock) => {
  const n = rock.length, step = (2 * Math.PI) / n;
  return Array.from({ length: 3 * n }, (_, k) => {
    const at = k / 3, low = Math.floor(at);
    let r = 0;
    for (let i = low - n / 2 + 1; i <= low; i++) {
      for (let j = low + 1; j < i + n / 2; j++) {
        r = Math.max(r, Math.sin((j - i) * step) / (Math.sin((j - at) * step) / rock[(i + n) % n] + Math.sin((at - i) * step) / rock[j % n]));
      }
    }
    return r;
  });
};

export class Winch {
  /** `fairlead` is where the line leaves the bumper, in the Jeep's own frame. `terrain` lists its big rocks as `solids`. */
  constructor(fairlead, terrain, woods) {
    Object.assign(this, { fairlead, terrain, woods });
    this.most = M8000.line - KEEP * 2 * Math.PI * (M8000.drum + M8000.thick / 2);
    this.onEnd = null; // (why, anchor): 'snap' or 'tree'
    this.unhook();
  }

  /** Everything that may be within reach, best first: solid and more or less straight ahead. The line can't run back past the bumper. */
  anchors(sim) {
    const from = sim.toWorld(this.fairlead), nose = Math.atan2(-sim.R[6], -sim.R[0]), list = [];
    const add = (a) => {
      const dx = a.x - from[0], dz = a.z - from[2], away = Math.hypot(dx, dz) - a.r;
      let side = Math.abs(Math.atan2(dz, dx) - nose);
      side = Math.min(side, 2 * Math.PI - side);
      if (away > this.most || away < NEAR + STRAP + 0.6 || side > WIDE) return;
      list.push({ ...a, away, rank: 14 * side + 0.35 * Math.abs(away - 12) + (a.solid ? 0 : 100) });
    };
    for (const p of this.woods.within(from[0], from[2], this.most + 1)) {
      if (p.thick >= THINNEST && !p.motion?.broken) add({ kind: 'tree', plant: p, x: p.x, z: p.z, y: p.y + HIGH, r: p.thick / 2, solid: p.thick >= SOLID });
    }
    for (const b of this.terrain.solids?.(from[0], from[2], this.most + 3) ?? []) {
      if (!(b.mass >= HEAVY) || b.top - b.y < 0.5) continue;
      add({ kind: 'rock', rock: b, x: b.x, z: b.z, y: b.y + 0.4 * (b.top - b.y), r: b.wide / 2, solid: true });
    }
    return list.sort((a, b) => a.rank - b.rank);
  }

  /** The ones the line is long enough for, with the metres of line they take as `reach`. */
  points(sim) {
    const from = sim.toWorld(this.fairlead);
    return this.anchors(sim).filter((a) => (a.reach = this._reach(from, a)));
  }

  /** The one to hook to without being asked: solid, and with a clear line to it, or else one that only bends a little. */
  best(sim, list = this.anchors(sim)) {
    const from = sim.toWorld(this.fairlead);
    let bent = null;
    for (const a of list.filter((p) => p.solid).slice(0, 12)) {
      if (!this._reach(from, a, 1.05)) continue;
      if (!a.bent) return a;
      bent ??= a;
    }
    return bent;
  }

  /** The anchor that a line of sight comes closest to, thin trees too. `ray` has an `origin` and a `direction`. */
  pick(sim, { origin: o, direction: d }) {
    let best = null, least = 1;
    for (const a of this.points(sim)) {
      // A tree can be touched anywhere up its stem.
      const top = a.plant ? a.plant.y + a.plant.high * 0.8 : a.rock.top, low = a.plant ? a.plant.y : a.rock.y;
      const flat = Math.hypot(d.x, d.z) || 1e-6, along = ((a.x - o.x) * d.x + (a.z - o.z) * d.z) / flat ** 2;
      if (along <= 0) continue;
      const aside = Math.abs((a.x - o.x) * d.z - (a.z - o.z) * d.x) / flat, y = o.y + d.y * along, over = Math.max(0, low - 0.3 - y, y - top);
      const miss = Math.hypot(aside, over) / (a.r + 0.25 + 0.015 * along * flat);
      if (miss < least) [least, best] = [miss, a];
    }
    return best;
  }

  /** Metres of line to this anchor, or 0 if it is too far or there is too much in the way. Notes on it whether the line has to bend round something. */
  _reach(from, a, round = ROUND) {
    const to = [a.x, a.y, a.z], straight = dist(from, to), route = new Route(this.terrain, this.woods);
    if (straight - a.r - STRAP > this.most) return 0;
    route.lay(from, to, this._between(from, to), a, a.r + 0.3);
    a.bent = route.wraps.length > 0;
    const length = route.length - a.r - STRAP;
    return route.length < round * straight && length < this.most - 0.2 ? length : 0;
  }

  /** What stands anywhere near the line. */
  _between(from, to) {
    return new Route(this.terrain, this.woods).things((from[0] + to[0]) / 2, (from[2] + to[2]) / 2, Math.hypot(to[0] - from[0], to[2] - from[2]) / 2 + 2);
  }

  /** Throw a strap round the anchor, hook on and take up the slack. */
  hook(sim, anchor) {
    this.unhook();
    this.anchor = anchor;
    this.ring = anchor.rock ? this._ring(anchor) : null;
    this.route = new Route(this.terrain, this.woods);
    this.outline = this._outline(sim);
    // Which way it leaves the anchor depends on what it bends round, and the other way about.
    for (let i = 0; i < 3; i++) this._lay(sim.toWorld(this.fairlead), sim);
    this.out = Math.min(this.most, this.length + 0.12);
    return this;
  }

  unhook() {
    if (this.anchor?.plant?.motion) this.anchor.plant.motion.line = null;
    for (const w of this.route?.wraps ?? []) this._ease(w);
    this.anchor = this.ring = this.route = null;
    this.out = this.length = this.pull = this.smooth = this.speed = 0; // metres of line, metres of way, N, N and m/s
    this.run = 0; // 1 pulls in, -1 lets out
    this.path = []; // where the line goes: the fairlead, bends round and over things, the hook
    this.taut = this.limit = 0;
    this.why = ''; // it has stopped by itself: 'close', 'round', 'side' or 'end'
    this.tick = 0;
  }

  start(run) {
    this.run = run;
    this.hung = run < 0 && this.smooth > 300; // the Jeep hangs on the line, and is let down with it
    this.why = '';
    this.limit = 0;
  }

  /** Pulling, or letting the Jeep down: its brakes should not hold it now. */
  get working() {
    return this.run < 0 ? this.hung : this.run > 0 && this.taut > 0;
  }

  /** The motor can do no more. */
  get stalled() {
    return this.limit > 1.2;
  }

  /** How far out the strap round a rock lies, every 5 degrees. */
  _ring(a) {
    return tight(section(this.terrain, a.rock, a.y));
  }

  /** How far the anchor reaches out in this direction. */
  edge(x, z) {
    if (!this.ring) return this.anchor.r;
    const n = this.ring.length, i = ((Math.atan2(z, x) / (2 * Math.PI) + 1) % 1) * n, k = Math.floor(i);
    return this.ring[k % n] + (this.ring[(k + 1) % n] - this.ring[k % n]) * (i - k);
  }

  /** The middle of the anchor at the height of the strap. A tree leans. */
  middle() {
    const { x, y, z, plant } = this.anchor, at = plant?.motion && this.woods.along(plant, HIGH);
    return at || [x, y, z];
  }

  /** What the line lies against on its way: trees and rocks. */
  get bends() {
    return (this.route?.wraps ?? []).filter((w) => !w.jeep);
  }

  /** Corners of the Jeep at the height of the fairlead, in its own frame: bumper, fenders, tires, tub and spare. The line leaves in front of them. */
  _outline(sim) {
    const [front, high] = this.fairlead, o = sim.origin(), out = [];
    const add = (x0, x1, z) => out.push([Math.max(x0, front + 0.02), high, z], [x1, high, z]);
    for (const { min, max } of sim.spec.shell) if (min[1] < high && max[1] > high) for (const z of [min[2], max[2]]) add(min[0], max[0], z);
    for (const w of sim.wheels) {
      const [x, y, z] = into(sim.R, w.centre.map((v, k) => v - o[k])), half = Math.sqrt(Math.max(0, w.radius ** 2 - (high - y) ** 2));
      add(x - half, x + half, z + (Math.sign(z) * w.width) / 2);
    }
    return out;
  }

  /** A tree is let go of. */
  _ease({ plant }) {
    if (plant?.motion) plant.motion.line = null;
  }

  /** Lay the line afresh: which way it leaves the anchor, and what it touches in between. */
  _lay(from, sim) {
    const m = this.middle(), { route } = this, next = route.path.length > 2 ? route.path.at(-2) : from, dx = next[0] - m[0], dz = next[2] - m[2], l = Math.hypot(dx, dz) || 1;
    const r = (this.edge(dx, dz) + STRAP) / l;
    this.arm = [dx * r, clamp((next[1] - m[1]) * r, -0.12, 0.12), dz * r];
    const to = this.arm.map((v, k) => m[k] + v), was = route.wraps;
    if (this.tick % (LAY * 15) < LAY) this.near = this._between(from, to);
    route.lay(from, to, this.near, this.anchor, 0.1, hull(this.outline.map((p) => sim.toWorld(p)).map(([x, , z]) => [x, z])));
    const o = sim.origin();
    this.fixed = route.path.map((p, i) => (route.on[i]?.jeep ? into(sim.R, p.map((v, k) => v - o[k])) : null));
    // Where it slips from one side of a rock to another the way can get longer at once. It takes the line it needs, or it would snap.
    if (this.length) this.out = Math.min(this.most, this.out + Math.max(0, route.length - this.length - SLIP));
    for (const w of was) if (!route.wraps.some((o) => o.plant === w.plant)) this._ease(w);
    this.path = route.path;
    this.length = route.length;
  }

  /** Between two looks at the whole way, the line only follows its ends and the trees it bends round. */
  _follow(from, sim) {
    const { path, route } = this, m = this.middle();
    path[0] = from;
    path[path.length - 1] = this.arm.map((v, k) => m[k] + v);
    this.fixed.forEach((p, i) => p && (path[i] = sim.toWorld(p)));
    for (const w of route.wraps) {
      if (!w.plant?.motion) continue;
      const [x, , z] = this.woods.along(w.plant, w.up), dx = x - w.at[0], dz = z - w.at[1];
      w.at = [x, z];
      route.on.forEach((o, i) => {
        if (o !== w) return;
        path[i][0] += dx;
        path[i][2] += dz;
      });
    }
    this.length = total(path);
  }

  /**
   * Where the line pulls on the Jeep, and which way: at the fairlead, or at the last corner of the body it lies against.
   * What it does in between cancels out.
   */
  _pulls() {
    const { path, fixed } = this, on = (i) => i === 0 || Boolean(fixed[i]), out = [];
    for (let i = 0; i < path.length; i++) {
      if (!on(i)) continue;
      for (const j of [i - 1, i + 1]) if (path[j] && !on(j)) out.push({ point: path[i], way: unit(path[i], path[j]), to: j });
    }
    return out;
  }

  /** The line presses sideways on every tree it bends round. */
  _press(pull) {
    const { path, route } = this;
    for (const w of route.wraps) {
      if (!w.plant) continue;
      const i = route.on.indexOf(w), j = route.on.lastIndexOf(w), a = unit(path[i], path[i - 1]), b = unit(path[j], path[j + 1]);
      this.woods.haul(w.plant, w.up, [a[0] + b[0], 0, a[2] + b[2]], pull);
    }
  }

  /** Call before each step of the Jeep, after the trees. */
  step(dt, sim) {
    const { anchor } = this;
    if (!anchor) return;
    if (anchor.plant?.motion?.broken) return this._end('tree');
    const from = sim.toWorld(this.fairlead);
    this._follow(from, sim);
    if (this.tick++ % LAY === 0) this._lay(from, sim);
    const pulls = this._pulls(), { point, way, to } = pulls[0], near = dist(from, this.path.at(-1));

    // The motor.
    const share = layer(this.out);
    this.speed = 0;
    if (this.run > 0) {
      const ahead = -(sim.R[0] * way[0] + sim.R[3] * way[1] + sim.R[6] * way[2]);
      if (near < NEAR) this._stop('close');
      else if (this.route.on[to] && dist(point, this.path[to]) < CLEAR) this._stop('round');
      else if (ahead < -0.17) this._stop('side');
      else this.speed = FASTER * lineSpeed(this.smooth, this.out);
    } else if (this.run < 0) {
      if (this.out >= this.most) this._stop('end');
      else this.speed = -FASTER * lineSpeed(this.hung ? 0.25 * M8000.pull : 0, this.out);
    }
    this.out = clamp(this.out - this.speed * dt, 0.2, this.most);
    this.limit = this.run > 0 && this.smooth > 0.98 * share * M8000.pull ? this.limit + dt : Math.max(0, this.limit - dt);

    // The line: a stiff spring that can only pull.
    const stretch = this.length - this.out, k = 1 / (this.out / STRETCH + 1 / MOUNT);
    let pull = 0;
    if (stretch > 0) {
      const { R, w, v, pos } = sim, t = [0, 3, 6].map((i) => R[i] * w[0] + R[i + 1] * w[1] + R[i + 2] * w[2]);
      let away = 0;
      for (const { point: p, way: u } of pulls) {
        const x = p[0] - pos[0], y = p[1] - pos[1], z = p[2] - pos[2];
        away -= (v[0] + t[1] * z - t[2] * y) * u[0] + (v[1] + t[2] * x - t[0] * z) * u[1] + (v[2] + t[0] * y - t[1] * x) * u[2];
      }
      pull = Math.max(0, k * stretch + 0.16 * Math.sqrt(k * 1000) * (away + this.speed));
    }
    this.pull = pull;
    this.smooth += (pull - this.smooth) * (1 - Math.exp(-dt / 0.12));
    this.taut = this.smooth > 300 ? 0.3 : Math.max(0, this.taut - dt);
    if (pull > BREAKS) return this._end('snap');
    if (pull) for (const p of pulls) sim.external.push({ point: p.point, force: p.way.map((c) => c * pull) });
    if (anchor.plant) this.woods.haul(anchor.plant, HIGH, unit(this.path.at(-1), this.path.at(-2)), pull);
    this._press(pull);
  }

  _stop(why) {
    this.run = 0;
    this.why = why;
  }

  _end(why) {
    const { anchor } = this;
    this.unhook();
    this.onEnd?.(why, anchor);
  }
}

const unit = (a, b) => {
  const l = dist(a, b) || 1;
  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l, (b[2] - a[2]) / l];
};
/** A direction in the world, seen from the Jeep. */
const into = (R, v) => [0, 1, 2].map((i) => R[i] * v[0] + R[i + 3] * v[1] + R[i + 6] * v[2]);
