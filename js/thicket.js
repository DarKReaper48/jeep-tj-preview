// Plants that can be hit. Trunks and saplings are rods that lean at the root, all with the same rules: how thick one is
// decides whether it whips back, breaks and falls, or stops the Jeep. Brush only drags along the Jeep and lies down
// under it. Knows nothing about the picture; whoever draws the plants reads `moved` and how each of them leans.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export const TRUNK = 'trunk', SAPLING = 'sapling', BRUSH = 'brush';
const THIN = 0.09; // metres. Up to here a steady push fells it by every formula found, and it counts as a sapling
const SNAPS = 0.05; // thinner ones snap off above the ground, thicker ones tear out of it
const PITCH = 0.16, REACH = 3.4; // how finely, and up to where along a stem, it can be touched, in metres
const CELL = 4, SLOW = 8; // brush, and the search for what is close, run at every eighth step
const GIVE = 4e5, SOFT = 9e3; // how the bark and the Jeep's metal give way: N/m and N s/m
const JEEP = 1 / 900; // about what the Jeep weighs where it is hit, in 1/kg
const MOST = 120000; // N, in case something ends up deep inside a trunk
const LEAVES = 450, TWIGS = 170; // N of drag for each square metre of brush, and of a tree's lower boughs

/**
 * The hardest push a stem of this thickness stands at this height, in N. From tests with trees of 2.5 to 12.7 cm for
 * the US Army (Mason, Gates and Moore 2012, the numbers its mobility model uses).
 */
export function strength(thick, height) {
  return (10.86 - 0.0534 * clamp(height * 100, 20, 100)) * (thick * 100) ** 3;
}
/** How far it leans before it gives way, in radians. A twig folds flat, a trunk hardly bends. */
export const limit = (thick) => 0.24 + 0.022 / thick;
/** Marks a plant by its height and its thickness, both in metres. */
export const mark = (high, thick) => (!thick ? BRUSH : thick <= THIN ? SAPLING : TRUNK);

/**
 * The line of a leaning stem: `lean` radians, reached over `bow` metres above a straight `stub`. Sets `out` to how far
 * across and how high the point `s` metres along it is, and how fast both change with the lean. The shader in
 * lean.js draws the same line.
 */
export function curve(s, lean, stub, bow, out) {
  s -= stub;
  if (s <= 0) {
    out[0] = out[2] = out[3] = 0;
    out[1] = s + stub;
    return out;
  }
  const k = Math.min(1, s / bow), rest = Math.max(0, s - bow);
  if (lean < 1e-3) {
    out[2] = (bow * k * k) / 2 + rest;
    out[0] = out[2] * lean;
    out[1] = stub + s;
    out[3] = 0;
    return out;
  }
  const a = k * lean, sa = Math.sin(a), ca = Math.cos(a), st = Math.sin(lean), ct = Math.cos(lean);
  out[0] = (bow * (1 - ca)) / lean + rest * st;
  out[1] = stub + (bow * sa) / lean + rest * ct;
  out[2] = bow * ((k * sa) / lean - (1 - ca) / lean ** 2) + rest * ct;
  out[3] = bow * ((k * ca) / lean - sa / lean ** 2) - rest * st;
  return out;
}

/** What a plant is doing. Only made for those the Jeep has come close to. */
class Motion {
  constructor(p) {
    this.lean = [0, 0]; // radians toward +X and toward +Z
    this.rate = [0, 0];
    this.set = [0, 0]; // how much of the lean has stayed
    this.flat = 0; // brush: 1 is pressed to the ground
    this.sink = 0;
    this.crushed = 0; // by a tire
    this.goal = null;
    this.broken = this.down = false;
    this.stub = 0;
    // Thin ones bend over their lower part. Thick ones turn in the ground, with their roots.
    this.bow = Math.min(clamp(0.25 * p.high, 0.35, 0.7), p.thick ? 0.25 + 0.02 / p.thick : 1);
    this.still = 0;
    if (!p.thick) return;
    const { thick, high } = p, c = curve(0.65, 0, 0, this.bow, []);
    this.at = 0.65; // where along the stem it is being pushed
    this.mass = 300 * thick * thick * high; // green wood, tapering to the top, and the boughs
    this.limit = limit(thick);
    this.stiff = (strength(thick, 0.65) * c[2] * 3) / this.limit;
    // Thin ones sway about as fast as real ones: with their thickness, and slower with the square of their height
    // (Moore and Maguire 2004). Of a thick one only the foot takes part in a blow.
    const sway = 6.283 * (0.095 + (343 * thick) / high ** 2);
    this.heavy = Math.max(Math.min(this.stiff / sway ** 2, 1.5 * this.mass * c[2] ** 2), this.stiff / 14400);
    this.damp = 2 * 0.13 * Math.sqrt(this.stiff / this.heavy);
  }

  /** How far it leans, in radians. */
  get angle() {
    return Math.hypot(this.lean[0], this.lean[1]);
  }
}

export class Thicket {
  /** `plants` as for add(). */
  constructor(terrain, plants = []) {
    this.terrain = terrain;
    this.list = [];
    this.cells = new Map();
    this.awake = new Set(); // plants that move, or that the Jeep is close to
    this.moved = new Set(); // plants that lean differently than when this was last cleared
    this.rustle = 0; // how loudly leaves and twigs drag along the Jeep, 0 to about 1
    this.held = [];
    this.tick = 0;
    this.points = new Float64Array(3 * Math.ceil(REACH / PITCH + 2));
    this.tmp = [0, 0, 0, 0];
    this.onHit = this.onBreak = this.onFall = null; // (plant, point, speed) each
    for (const p of plants) this.add(p);
  }

  /**
   * `high` and `wide` are its height and the half width of its crown, `thick` the diameter of the stem at the foot,
   * or 0 for brush, all in metres. Whatever else is in there is left alone.
   */
  add(plant) {
    const p = Object.assign(plant, { kind: mark(plant.high, plant.thick), motion: null });
    p.y ??= this.terrain.ground(p.x, p.z);
    this.list.push(p);
    const key = this._key(p.x, p.z);
    if (!this.cells.has(key)) this.cells.set(key, []);
    this.cells.get(key).push(p);
    return p;
  }

  _key(x, z) {
    return (Math.floor(x / CELL) + 2048) * 4096 + Math.floor(z / CELL) + 2048;
  }

  /** The plants whose foot is within `reach` of a spot, near enough. */
  within(x, z, reach) {
    const out = [], n = Math.ceil(reach / CELL), i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL);
    for (let j = j0 - n; j <= j0 + n; j++) for (let i = i0 - n; i <= i0 + n; i++) out.push(...(this.cells.get((i + 2048) * 4096 + j + 2048) ?? []));
    return out;
  }

  /** Where the middle of a stem is now, `s` metres up. */
  along(p, s) {
    const m = p.motion, angle = m?.angle ?? 0, [x, y] = angle ? curve(s, angle, m.stub, m.bow, []) : [0, s];
    return [p.x + (angle && (m.lean[0] / angle) * x), p.y + y, p.z + (angle && (m.lean[1] / angle) * x)];
  }

  /** A line round a stem, `s` metres up, pulls with this force in N until it is told otherwise. */
  haul(p, s, way, force) {
    p.motion ??= new Motion(p);
    p.motion.still = 0;
    this.awake.add(p);
    p.motion.line = { s, x: way[0] * force, z: way[2] * force };
  }

  /** Stand everything up again. */
  reset() {
    for (const p of this.list) {
      if (!p.motion) continue;
      p.motion = null;
      this.moved.add(p);
    }
    this.awake.clear();
    this.held.length = 0;
    this.rustle = 0;
  }

  /** Call before each step of the Jeep: what the plants do in `dt` seconds, and what that does to the Jeep. */
  step(dt, sim) {
    if (!this.list.length) return;
    const slow = this.tick++ % SLOW === 0;
    if (slow) this._search(sim);
    if (!this.awake.size) return;
    const jeep = this._jeep(sim);
    if (slow) this._brush(dt * SLOW, sim, jeep);
    for (const p of this.awake) if (p.thick && !p.motion.down) this._stem(p, dt, sim, jeep);
    for (const f of this.held) sim.external.push(f);
  }

  /** Which plants are close enough to matter. */
  _search(sim) {
    const m = sim.toWorld([1.25, 0.8, 0]), i0 = Math.floor(m[0] / CELL), j0 = Math.floor(m[2] / CELL);
    for (const p of this.awake) {
      p.near = false;
      if (p.motion.still > 0.8) this.awake.delete(p);
    }
    for (let j = j0 - 1; j <= j0 + 1; j++) {
      for (let i = i0 - 1; i <= i0 + 1; i++) {
        for (const p of this.cells.get((i + 2048) * 4096 + j + 2048) ?? []) {
          if (Math.hypot(p.x - m[0], p.z - m[2]) > 2.9 + Math.min(1.2, p.wide) || Math.abs(p.y - m[1]) > 4) continue;
          p.motion ??= new Motion(p);
          p.near = true;
          p.motion.still = 0;
          this.awake.add(p);
        }
      }
    }
  }

  /** Where the Jeep is this instant, in numbers that are quick to use. */
  _jeep(sim) {
    const { R, w } = sim, turn = [0, 3, 6].map((i) => R[i] * w[0] + R[i + 1] * w[1] + R[i + 2] * w[2]);
    const o = sim.origin(), into = (v) => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];
    const axles = sim.axles.map(({ pos: [x, y, z] }) => ({ name: 'axle', min: [x - 0.09, y - 0.09, z - 0.7], max: [x + 0.09, y + 0.06, z + 0.7] }));
    return {
      R, o, turn, into, boxes: [...sim.spec.shell, ...axles],
      wheels: sim.wheels.map((wh) => {
        const { axis } = sim.wheelPose(wh);
        return { c: into([wh.centre[0] - o[0], wh.centre[1] - o[1], wh.centre[2] - o[2]]), axis, world: wh.centre, radius: wh.radius, half: wh.width / 2, spin: wh.spin };
      }),
    };
  }

  /** How fast the Jeep moves at a point in the world. */
  _speed(sim, jeep, p) {
    const x = p[0] - sim.pos[0], y = p[1] - sim.pos[1], z = p[2] - sim.pos[2], t = jeep.turn;
    return [sim.v[0] + t[1] * z - t[2] * y, sim.v[1] + t[2] * x - t[0] * z, sim.v[2] + t[0] * y - t[1] * x];
  }

  // ---------------------------------------------------------------- trunks and saplings

  _stem(p, dt, sim, jeep) {
    const s = p.motion, { lean, rate } = s, angle = s.angle;
    const ux = angle > 1e-5 ? lean[0] / angle : 1, uz = angle > 1e-5 ? lean[1] / angle : 0;
    const touches = p.near ? this._touches(p, s, ux, uz, angle, sim, jeep) : [];
    const { tmp } = this;

    // Its own strength, and its weight once it leans.
    curve(s.at, angle, s.stub, s.bow, tmp);
    const lever = Math.max(0.05, tmp[2]);
    curve(0.35 * p.high, angle, s.stub, s.bow, tmp);
    const pull = (-tmp[3] * s.mass * 9.81) / s.heavy;
    rate[0] += ux * pull * dt;
    rate[1] += uz * pull * dt;
    let hold = 0;
    if (!s.broken) {
      const ex = lean[0] - s.set[0], ez = lean[1] - s.set[1], e = Math.hypot(ex, ez);
      if (e > 1e-6) {
        const back = (strength(p.thick, tmp[1] && s.up || 0.65) * lever * (1 - Math.exp((-3 * e) / s.limit))) / (e * s.heavy);
        rate[0] -= ex * back * dt;
        rate[1] -= ez * back * dt;
      }
      const damp = Math.exp(-s.damp * dt);
      rate[0] *= damp;
      rate[1] *= damp;
    } else {
      hold = s.tear * (0.12 + 0.88 * Math.exp(-Math.max(0, angle - s.tore) / 0.15));
      const damp = Math.exp(-0.5 * dt);
      rate[0] *= damp;
      rate[1] *= damp;
    }

    // Being pushed. Each touch has its direction, and how much that point moves with the lean.
    let force = 0;
    for (let turn = 0; turn < 3 && touches.length; turn++) {
      for (const c of touches) {
        const j2 = (c.jx * c.jx + c.jz * c.jz) / s.heavy + JEEP, soft = 1 / (dt * (SOFT + dt * GIVE));
        const away = c.jx * rate[0] + c.jz * rate[1] - c.vn, was = c.push;
        c.push = clamp(was - (away - Math.min(c.depth, 0.12) * dt * GIVE * soft + soft * was) / (j2 + soft), 0, c.most * dt);
        const d = (c.push - was) / s.heavy;
        rate[0] += c.jx * d;
        rate[1] += c.jz * d;
      }
    }
    for (const c of touches) {
      if (!c.push) continue;
      if (!s.hit && -c.vn < -0.5) this.onHit?.(p, c.at, c.vn);
      s.hit = 0.4;
      // Rubbing: the point of the stem against the Jeep going past.
      const [vx, vy, vz] = c.v, rx = -vx + c.vn * c.n[0], ry = -vy + c.vn * c.n[1], rz = -vz + c.vn * c.n[2], slide = Math.hypot(rx, ry, rz), rub = (-c.mu * c.push) / (slide + 0.15);
      const k = Math.min(1, (0.3 * s.heavy) / (Math.abs(rub) * (0.01 + c.grip) + 1e-9));
      rate[0] += ((c.gx[0] * rx + c.gx[1] * ry + c.gx[2] * rz) * rub * k) / s.heavy;
      rate[1] += ((c.gz[0] * rx + c.gz[1] * ry + c.gz[2] * rz) * rub * k) / s.heavy;
      const f = -c.push / dt, g = -rub / dt;
      sim.external.push({ point: c.at, force: [f * c.n[0] + g * rx, f * c.n[1] + g * ry, f * c.n[2] + g * rz] });
      if (c.push / dt > force) [force, s.next, s.up] = [c.push / dt, c.s, c.high];
    }
    const { line } = s;
    if (line && !s.broken) {
      curve(line.s, angle, s.stub, s.bow, tmp);
      const along = (line.x * ux + line.z * uz) * tmp[2], across = (line.z * ux - line.x * uz) * (angle > 1e-3 ? tmp[0] / angle : tmp[2]);
      rate[0] += ((along * ux - across * uz) / s.heavy) * dt;
      rate[1] += ((along * uz + across * ux) / s.heavy) * dt;
      if (!force) [force, s.next, s.up] = [Math.hypot(line.x, line.z), line.s, line.s];
    }
    if (force) s.at += (s.next - s.at) * 0.1;
    s.force = force;
    s.hit = Math.max(0, (s.hit ?? 0) - dt);

    if (hold) {
      const v = Math.hypot(rate[0], rate[1]), k = v > 1e-9 ? Math.max(0, 1 - (hold * dt) / (s.heavy * v)) : 0;
      rate[0] *= k;
      rate[1] *= k;
      s.stub += (s.stubTo - s.stub) * dt * 25;
      s.bow += (0.12 - s.bow) * dt * 14;
    }
    lean[0] += rate[0] * dt;
    lean[1] += rate[1] * dt;
    const now = s.angle, most = s.broken ? s.lie : 1.5;
    if (now > most) {
      for (const k of [0, 1]) lean[k] *= most / now;
      if (s.broken) return this._land(p, s);
      const out = (rate[0] * lean[0] + rate[1] * lean[1]) / most;
      if (out > 0) for (const k of [0, 1]) rate[k] -= (out * lean[k]) / most;
    }
    if (!s.broken) {
      const e = Math.hypot(lean[0] - s.set[0], lean[1] - s.set[1]);
      if (e > s.limit) this._break(p, s);
      else if (e > 0.55 * s.limit) {
        // Bent this far, part of it stays.
        const more = (0.35 * (e - 0.55 * s.limit) - Math.hypot(...s.set)) / e;
        if (more > 0) for (const k of [0, 1]) s.set[k] += (lean[k] - s.set[k]) * more;
      }
    }
    const calm = Math.hypot(rate[0], rate[1]) < 0.01 && (touches.length || s.broken || Math.hypot(lean[0] - s.set[0], lean[1] - s.set[1]) < 0.004);
    s.still = calm && !touches.length && !line ? s.still + dt : 0;
    if (!calm) this.moved.add(p);
  }

  /** Where the Jeep touches this stem: the deepest spot for each of its boxes and tires. */
  _touches(p, s, ux, uz, angle, sim, jeep) {
    const { points: P, tmp } = this, { R, o } = jeep, top = Math.min(p.high * 0.9, REACH), n = Math.max(2, Math.ceil(top / PITCH)), out = [];
    // The stem in the Jeep's own frame, where the boxes stand straight.
    let near = false;
    for (let i = 0; i <= n; i++) {
      curve((top * i) / n, angle, s.stub, s.bow, tmp);
      const x = p.x + ux * tmp[0] - o[0], y = p.y + tmp[1] - o[1], z = p.z + uz * tmp[0] - o[2];
      P[i * 3] = R[0] * x + R[3] * y + R[6] * z;
      P[i * 3 + 1] = R[1] * x + R[4] * y + R[7] * z;
      P[i * 3 + 2] = R[2] * x + R[5] * y + R[8] * z;
      near ||= P[i * 3] > -1.4 && P[i * 3] < 4 && Math.abs(P[i * 3 + 2]) < 1.4;
    }
    if (!near) return out;
    const thin = (arc) => (p.thick / 2) * (1 - (0.85 * arc) / p.high);
    const add = (best, mu, wheel) => {
      if (!best) return;
      const { t, face, depth } = best, arc = t * (top / n), i = Math.min(n - 1, t | 0), f = t - i, q = [0, 1, 2].map((k) => P[i * 3 + k] + (P[i * 3 + 3 + k] - P[i * 3 + k]) * f);
      const turn = (v) => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
      const nw = turn(face), at = turn(q).map((v, k) => v + o[k]);
      const v = this._speed(sim, jeep, at);
      if (wheel) {
        const a = turn(wheel.axis), dx = at[0] - wheel.world[0], dy = at[1] - wheel.world[1], dz = at[2] - wheel.world[2];
        v[0] += wheel.spin * (a[1] * dz - a[2] * dy);
        v[1] += wheel.spin * (a[2] * dx - a[0] * dz);
        v[2] += wheel.spin * (a[0] * dy - a[1] * dx);
      }
      curve(arc, angle, s.stub, s.bow, tmp);
      // How the point moves with the lean toward +X and toward +Z.
      const side = angle > 1e-3 ? tmp[0] / angle : tmp[2], X = tmp[2], Y = tmp[3];
      const gx = [ux * ux * X + uz * uz * side, ux * Y, ux * uz * (X - side)], gz = [ux * uz * (X - side), uz * Y, uz * uz * X + ux * ux * side];
      const jx = nw[0] * gx[0] + nw[1] * gx[1] + nw[2] * gx[2], jz = nw[0] * gz[0] + nw[1] * gz[1] + nw[2] * gz[2];
      if (jx * jx + jz * jz < 1e-4) return;
      out.push({
        s: arc, high: tmp[1], at, n: nw, v, vn: v[0] * nw[0] + v[1] * nw[1] + v[2] * nw[2], depth, gx, gz, jx, jz, mu, push: 0,
        grip: gx[0] ** 2 + gx[1] ** 2 + gx[2] ** 2 + gz[0] ** 2 + gz[1] ** 2 + gz[2] ** 2,
        most: Math.min(MOST, 1.3 * strength(p.thick, tmp[1]) + 60),
      });
    };
    /** Which way out, square to the stem, is the shortest? `ways` are [distance, direction] pairs. */
    const shortest = (i, ways) => {
      const tx = P[i * 3 + 3] - P[i * 3], ty = P[i * 3 + 4] - P[i * 3 + 1], tz = P[i * 3 + 5] - P[i * 3 + 2], l = 1 / Math.hypot(tx, ty, tz);
      let depth = 1e9, face = null;
      for (const [d, x, y, z] of ways) {
        const k = (x * tx + y * ty + z * tz) * l * l, a = x - k * tx, b = y - k * ty, c = z - k * tz, m = Math.hypot(a, b, c);
        if (m < 0.25 || d / m >= depth) continue;
        depth = d / m;
        face = [a / m, b / m, c / m];
      }
      return { depth, face };
    };
    for (const { name, min, max } of jeep.boxes) {
      if (name === 'top' && !sim.topped) continue;
      let best = null;
      for (let i = 0; i < n; i++) {
        const r = thin(((i + 0.5) * top) / n);
        let t0 = 0, t1 = 1;
        for (let k = 0; k < 3 && t0 < t1; k++) {
          const a = P[i * 3 + k], d = P[i * 3 + 3 + k] - a, lo = min[k] - r - a, hi = max[k] + r - a;
          if (Math.abs(d) < 1e-9) {
            if (lo > 0 || hi < 0) t1 = -1;
          } else {
            t0 = Math.max(t0, Math.min(lo / d, hi / d));
            t1 = Math.min(t1, Math.max(lo / d, hi / d));
          }
        }
        if (t0 >= t1) continue;
        const f = (t0 + t1) / 2, x = P[i * 3] + (P[i * 3 + 3] - P[i * 3]) * f, y = P[i * 3 + 1] + (P[i * 3 + 4] - P[i * 3 + 1]) * f, z = P[i * 3 + 2] + (P[i * 3 + 5] - P[i * 3 + 2]) * f;
        const way = shortest(i, [[x - min[0] + r, -1, 0, 0], [max[0] + r - x, 1, 0, 0], [z - min[2] + r, 0, 0, -1], [max[2] + r - z, 0, 0, 1], [y - min[1] + r, 0, -1, 0], [max[1] + r - y, 0, 1, 0]]);
        if (way.face && (!best || way.depth > best.depth)) best = { ...way, t: i + f };
      }
      add(best, 0.3);
    }
    for (const w of jeep.wheels) {
      let best = null;
      for (let i = 0; i < n; i++) {
        for (const f of [0, 0.5]) {
          const x = P[i * 3] + (P[i * 3 + 3] - P[i * 3]) * f - w.c[0], y = P[i * 3 + 1] + (P[i * 3 + 4] - P[i * 3 + 1]) * f - w.c[1], z = P[i * 3 + 2] + (P[i * 3 + 5] - P[i * 3 + 2]) * f - w.c[2];
          const a = w.axis, side = x * a[0] + y * a[1] + z * a[2], rx = x - side * a[0], ry = y - side * a[1], rz = z - side * a[2], l = Math.hypot(rx, ry, rz) || 1e-6, r = thin(((i + f) * top) / n);
          const in_ = w.radius + r - l, across = w.half + r - Math.abs(side);
          if (in_ <= 0 || across <= 0) continue;
          const g = Math.sign(side) || 1, way = shortest(i, [[in_, rx / l, ry / l, rz / l], [across, a[0] * g, a[1] * g, a[2] * g]]);
          if (way.face && (!best || way.depth > best.depth)) best = { ...way, t: i + f };
        }
      }
      add(best, 0.5, w);
    }
    return out;
  }

  /** It gives way: from now on it only falls. */
  _break(p, s) {
    const angle = s.angle || 1e-6, ux = s.lean[0] / angle, uz = s.lean[1] / angle, c = curve(s.at, angle, s.stub, s.bow, []);
    s.broken = true;
    s.tore = angle;
    s.tear = strength(p.thick, s.up ?? 0.65) * Math.max(0.05, c[2]);
    s.stubTo = p.thick < SNAPS ? 0.1 + 0.16 * Math.abs(Math.sin(p.x * 91 + p.z * 37)) : 0;
    s.heavy = Math.max(0.2 * s.mass * p.high ** 2, s.heavy);
    // Lying down: the boughs keep it off the ground.
    s.lie = 1.95;
    for (let a = 1; a < 1.95; a += 0.04) {
      const low = [0.3, 0.6, 0.95].some((k) => {
        const [x, y] = curve(k * p.high, a, s.stubTo, 0.12, []);
        return p.y + y < this.terrain.ground(p.x + ux * x, p.z + uz * x) + 0.05 + 0.3 * p.wide * (1 - k);
      });
      if (!low) continue;
      s.lie = Math.max(a, Math.min(angle + 0.02, 1.95));
      break;
    }
    const foot = curve(Math.min(s.at, 0.5), angle, 0, s.bow, []);
    this.onBreak?.(p, [p.x + ux * foot[0], p.y + foot[1], p.z + uz * foot[0]], s.force ?? 0);
  }

  _land(p, s) {
    s.down = true;
    s.still = 9;
    s.force = 0;
    const speed = Math.hypot(...s.rate) * p.high * 0.6;
    s.rate = [0, 0];
    s.bow = 0.12;
    s.stub = s.stubTo;
    this.moved.add(p);
    const [x, y] = curve(0.6 * p.high, s.angle, s.stub, s.bow, []), a = s.angle;
    this.onFall?.(p, [p.x + (s.lean[0] / a) * x, p.y + y, p.z + (s.lean[1] / a) * x], speed);
  }

  // ---------------------------------------------------------------- brush, and the boughs of trees

  _brush(dt, sim, jeep) {
    const { R, o, into } = jeep, v = into(sim.v), fast = Math.hypot(v[0], v[2]);
    this.held.length = 0;
    let noise = 0;
    for (const p of this.awake) {
      const s = p.motion;
      if (s.down) continue;
      const [x, y, z] = into([p.x - o[0], p.y - o[1], p.z - o[2]]), r = p.wide, side = Math.abs(z);
      // How deep it reaches into the space the Jeep takes up, sideways and lengthways.
      const deep = p.near ? Math.min(2 * r, r + 0.92 - side) : 0, long = Math.min(x + r + 0.6, 3.15 + r - x), tall = Math.min(p.high, 1.7) - Math.max(0, 0.35 - y);
      const touch = deep > 0 && long > 0 && tall > 0 && !(p.thick && s.broken);
      if (touch) {
        const drag = (p.thick ? TWIGS : LEAVES) * Math.min(deep, 1.84) * tall * Math.min(1, long / (r + 0.1)) * Math.tanh(fast / 0.3);
        if (drag > 1) {
          const at = [clamp(x, -0.6, 3), clamp(y + 0.6 * tall, 0.4, 1.4), clamp(z, -0.9, 0.9)], k = -drag / Math.max(fast, 1e-6), f = [v[0] * k, 0, v[2] * k];
          this.held.push({
            point: [0, 3, 6].map((i, n) => o[n] + R[i] * at[0] + R[i + 1] * at[1] + R[i + 2] * at[2]),
            force: [0, 3, 6].map((i) => R[i] * f[0] + R[i + 1] * f[1] + R[i + 2] * f[2]),
          });
          noise += drag * fast;
        }
      }
      if (p.thick) continue;
      let gx = 0, gz = 0, flat = 0.3 * s.crushed;
      if (touch) {
        // Under the Jeep it lies down the way the Jeep goes; beside it, it leans out and is dragged along a little.
        const go = Math.tanh(fast / 0.5) / Math.max(fast, 1e-6), under = clamp((0.95 - side) / 0.35, 0, 1);
        const out = (1 - under) * Math.asin(clamp((0.8 * deep) / p.high, 0, 0.85)) * Math.sign(z || 1);
        const bx = v[0] * go * (0.28 + 0.5 * under), bz = out + v[2] * go * 0.28;
        gx = R[0] * bx + R[2] * bz;
        gz = R[6] * bx + R[8] * bz;
        flat = Math.max(flat, under * clamp(long / 0.5, 0, 1));
        for (const w of jeep.wheels) if (Math.abs(x - w.c[0]) < 0.4 && Math.abs(side - Math.abs(w.c[2])) < 0.2 + 0.4 * r) s.crushed = 1;
      }
      const w = touch ? 20 : 6.6 + 1.6 / p.high, z2 = 2 * (touch ? 0.9 : 0.4) * w, w2 = touch ? 20 : 5, zf = 2 * (touch ? 1 : 0.7) * w2;
      // Two halves of a step each, as this one is long.
      for (let half = 0; half < 2; half++) {
        const h = dt / 2;
        s.rate[0] += (w * w * (gx - s.lean[0]) - z2 * s.rate[0]) * h;
        s.rate[1] += (w * w * (gz - s.lean[1]) - z2 * s.rate[1]) * h;
        s.sink += (w2 * w2 * (flat - s.flat) - zf * s.sink) * h;
        s.lean[0] += s.rate[0] * h;
        s.lean[1] += s.rate[1] * h;
        s.flat += s.sink * h;
      }
      const calm = Math.hypot(s.lean[0] - gx, s.lean[1] - gz) < 0.004 && Math.hypot(...s.rate) < 0.02 && Math.abs(s.flat - flat) < 0.004;
      s.still = calm && !touch ? s.still + dt : 0;
      if (!calm) this.moved.add(p);
    }
    // About one square metre of brush at walking pace is as loud as it gets.
    const loud = Math.min(1, noise / 900);
    this.rustle += (loud - this.rustle) * (1 - Math.exp(-dt * (loud > this.rustle ? 18 : 7)));
  }
}
