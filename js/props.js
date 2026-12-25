// Loose things to knock about: steel drums and traffic cones. A small rigid-body solver with
// impulses; the Jeep pushes them, and feels a little of it back.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export const KINDS = {
  drum: { radius: 0.29, top: 0.29, height: 0.88, mass: 20, centre: 0.44 },
  cone: { radius: 0.2, top: 0.04, height: 0.72, mass: 4, centre: 0.2 },
};

class Prop {
  constructor(kind, x, y, z, turn) {
    const k = (this.k = KINDS[kind]);
    this.kind = kind;
    this.home = { p: [x, y + k.centre, z], q: [0, Math.sin(turn / 2), 0, Math.cos(turn / 2)] };
    const side = (k.mass * (3 * k.radius ** 2 + k.height ** 2)) / 12, spin = (k.mass * k.radius ** 2) / 2;
    this.inv = [1 / side, 1 / spin, 1 / side];
    this.reset();
  }

  reset() {
    this.p = [...this.home.p];
    this.q = [...this.home.q];
    this.v = [0, 0, 0];
    this.w = [0, 0, 0];
    this.asleep = true;
    this.still = 0;
    this.R = new Float64Array(9);
    this.rotate();
  }

  rotate() {
    const [x, y, z, w] = this.q, R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
  }

  get axis() {
    return [this.R[1], this.R[4], this.R[7]];
  }

  /** Farthest point of the prop in direction d (world). */
  support(d) {
    const a = this.axis, k = this.k;
    const along = dot(a, d);
    const flat = [d[0] - along * a[0], d[1] - along * a[1], d[2] - along * a[2]];
    const l = Math.hypot(...flat) || 1;
    const at = (end, r) => [0, 1, 2].map((i) => this.p[i] + a[i] * end + (flat[i] / l) * r);
    const top = at(k.height - k.centre, k.top), low = at(-k.centre, k.radius);
    return dot(top, d) > dot(low, d) ? top : low;
  }

  rimPoints() {
    const k = this.k, a = this.axis, out = [];
    // Two axes across the prop; when lying down, aim one straight down so it rolls smoothly.
    let u = Math.abs(a[1]) > 0.93 ? [this.R[0], this.R[3], this.R[6]] : [a[1] * a[0], a[1] * a[1] - 1, a[1] * a[2]];
    const l = Math.hypot(...u);
    u = u.map((c) => c / l);
    const v = cross(a, u);
    const n = Math.abs(a[1]) > 0.93 ? 8 : 10;
    for (const [end, r] of [[-k.centre, k.radius], [k.height - k.centre, k.top]]) {
      for (let i = 0; i < n; i++) {
        const c = Math.cos((i / n) * 6.2832) * r, s = Math.sin((i / n) * 6.2832) * r;
        out.push([0, 1, 2].map((j) => this.p[j] + a[j] * end + u[j] * c + v[j] * s));
      }
    }
    return out;
  }

  velocityAt(r) {
    const c = cross(this.w, r);
    return [this.v[0] + c[0], this.v[1] + c[1], this.v[2] + c[2]];
  }

  invInertia(t) {
    const R = this.R, I = this.inv;
    const l = [0, 1, 2].map((i) => (R[i] * t[0] + R[3 + i] * t[1] + R[6 + i] * t[2]) * I[i]);
    return [R[0] * l[0] + R[1] * l[1] + R[2] * l[2], R[3] * l[0] + R[4] * l[1] + R[5] * l[2], R[6] * l[0] + R[7] * l[1] + R[8] * l[2]];
  }

  push(r, J) {
    const dw = this.invInertia(cross(r, J));
    for (let i = 0; i < 3; i++) {
      this.v[i] += J[i] / this.k.mass;
      this.w[i] += dw[i];
    }
  }
}

export class Props {
  constructor(terrain) {
    this.terrain = terrain;
    this.list = [];
    // A pyramid of drums at the end of the yard, and a slalom of cones.
    const gx = -8.6, gz = -0.4;
    const add = (kind, x, z, lift = 0) => this.list.push(new Prop(kind, x, terrain.heightAt(x, z) + lift, z, x * 7 + z * 3));
    const base = Math.max(...[-0.61, 0, 0.61].map((dz) => terrain.heightAt(gx, gz + dz)));
    for (const [row, dz] of [[0, -0.61], [0, 0], [0, 0.61], [1, -0.305], [1, 0.305], [2, 0]]) {
      const p = new Prop('drum', gx, base + row * 0.88, gz + dz, dz * 5);
      p.row = row;
      this.list.push(p);
    }
    for (let i = 0; i < 6; i++) add('cone', 5.6 - i * 2.3, -7.2 + (i % 2 ? 0.7 : -0.7));
  }

  reset() {
    this.list.forEach((p) => p.reset());
  }

  get awake() {
    return this.list.some((p) => !p.asleep);
  }

  /** boxes: [{c, half, R, v(point)}], wheels: [{c, axis, radius, width, v(point)}] in world space. */
  step(dt, jeep) {
    const terrain = this.terrain;
    for (const p of this.list) {
      const reach = p.k.height;
      const contacts = [];
      // The Jeep.
      if (Math.hypot(p.p[0] - jeep.centre[0], p.p[1] - jeep.centre[1], p.p[2] - jeep.centre[2]) < 3.6 + reach) {
        for (const b of jeep.boxes) {
          let depth = 1e9, n = null, at = null;
          for (let i = 0; i < 3 && depth > 0; i++) {
            const axis = [b.R[i], b.R[3 + i], b.R[6 + i]];
            for (const s of [-1, 1]) {
              const d = axis.map((c) => -c * s);
              const q = p.support(d);
              const gap = b.half[i] - s * dot([q[0] - b.c[0], q[1] - b.c[1], q[2] - b.c[2]], axis);
              if (gap < depth) [depth, n, at] = [gap, axis.map((c) => c * s), q];
            }
          }
          if (depth > 0) contacts.push({ at, n, depth, jeep: b, mu: 0.3 });
        }
        for (const w of jeep.wheels) {
          const d = [p.p[0] - w.c[0], p.p[1] - w.c[1], p.p[2] - w.c[2]];
          const side = dot(d, w.axis);
          const flat = d.map((c, i) => c - side * w.axis[i]);
          const l = Math.hypot(...flat);
          if (l < 1e-3 || l > w.radius + reach) continue;
          const n = flat.map((c) => c / l);
          const q = p.support(n.map((c) => -c));
          const depth = w.radius - ((q[0] - w.c[0]) * n[0] + (q[1] - w.c[1]) * n[1] + (q[2] - w.c[2]) * n[2]);
          const qs = p.support(w.axis.map((c) => -c * Math.sign(side)));
          const across = w.width / 2 - Math.sign(side) * ((qs[0] - w.c[0]) * w.axis[0] + (qs[1] - w.c[1]) * w.axis[1] + (qs[2] - w.c[2]) * w.axis[2]);
          if (depth <= 0 || across <= 0) continue;
          if (depth < across) contacts.push({ at: q, n, depth, jeep: w, mu: 0.6 });
          else contacts.push({ at: qs, n: w.axis.map((c) => c * Math.sign(side)), depth: across, jeep: w, mu: 0.4 });
        }
        if (contacts.length) p.asleep = false;
      }
      // Other props: rim points of this one inside that one.
      for (const o of this.list) {
        if (o === p || (p.asleep && o.asleep)) continue;
        const gap = Math.hypot(o.p[0] - p.p[0], o.p[1] - p.p[1], o.p[2] - p.p[2]);
        if (gap > (o.k.height + p.k.height) * 0.6 + 0.25) continue;
        const a = o.axis;
        for (const q of p.rimPoints()) {
          const d = [q[0] - o.p[0], q[1] - o.p[1], q[2] - o.p[2]];
          const h = dot(d, a) + o.k.centre;
          if (h < 0 || h > o.k.height) continue;
          const flat = d.map((c, i) => c - (h - o.k.centre) * a[i]);
          const r = Math.hypot(...flat);
          const R = o.k.radius + ((o.k.top - o.k.radius) * h) / o.k.height;
          if (r > R) continue;
          const caps = Math.min(h, o.k.height - h), wall = R - r;
          const n = caps < wall ? a.map((c) => (h < o.k.height / 2 ? -c : c)) : flat.map((c) => c / (r || 1));
          contacts.push({ at: q, n, depth: Math.min(caps, wall), other: o, mu: 0.4 });
        }
      }
      if (contacts.some((c) => c.other) && p.asleep) p.asleep = false;
      if (p.asleep) {
        p.contacts = null;
        continue;
      }
      for (const q of p.rimPoints()) {
        const depth = terrain.heightAt(q[0], q[2]) - q[1];
        if (depth > 0) contacts.push({ at: q, n: [...terrain.normalAt(q[0], q[2])], depth: Math.min(depth, 0.3), mu: 0.55 });
      }
      p.contacts = contacts;
      p.v[1] -= 9.81 * dt;
    }

    for (let it = 0; it < 6; it++) {
      for (const p of this.list) {
        if (p.asleep || !p.contacts) continue;
        for (const c of p.contacts) {
          const r = [c.at[0] - p.p[0], c.at[1] - p.p[1], c.at[2] - p.p[2]];
          const v = p.velocityAt(r);
          const o = c.other;
          let ro, mo = 0;
          if (o) {
            ro = [c.at[0] - o.p[0], c.at[1] - o.p[1], c.at[2] - o.p[2]];
            const vo = o.velocityAt(ro);
            for (let i = 0; i < 3; i++) v[i] -= vo[i];
          } else if (c.jeep) {
            const vj = c.vj || (c.vj = c.jeep.v(c.at));
            for (let i = 0; i < 3; i++) v[i] -= vj[i];
          }
          const mass = (n) => {
            let k = 1 / p.k.mass + dot(cross(p.invInertia(cross(r, n)), r), n);
            if (o) k += 1 / o.k.mass + dot(cross(o.invInertia(cross(ro, n)), ro), n);
            return k;
          };
          const vn = dot(v, c.n);
          // Pre-impulse approach speed, before the solver separates the pair.
          if (it === 0 && vn < -0.95) this.onImpact?.(p, c.at, -vn);
          const bias = Math.min(2.2, (0.16 / dt) * Math.max(0, c.depth - 0.006));
          const bounce = c.first === undefined ? (c.first = vn < -0.8 ? -0.28 * vn : 0) : c.first;
          const kn = mass(c.n);
          const was = c.jn || 0;
          c.jn = Math.max(0, Math.min(was + (bias + bounce - vn) / kn, c.jeep ? p.k.mass * 14 : 1e9));
          const jn = c.jn - was;
          const t = v.map((x, i) => x - vn * c.n[i]);
          const s = Math.hypot(...t);
          const J = c.n.map((x) => x * jn);
          if (s > 1e-4) {
            const dirT = t.map((x) => x / s);
            const room = c.mu * c.jn - (c.jt || 0);
            const jt = clamp(s / mass(dirT), 0, Math.max(0, room));
            c.jt = (c.jt || 0) + jt * 0.5;
            for (let i = 0; i < 3; i++) J[i] -= dirT[i] * jt;
          }
          p.push(r, J);
          mo = -1;
          if (o && !o.asleep) o.push(ro, J.map((x) => x * mo));
          if (c.jeep) c.total = c.total ? c.total.map((x, i) => x + J[i]) : J;
        }
      }
    }

    for (const p of this.list) {
      if (p.asleep) continue;
      for (const c of p.contacts || []) if (c.jeep && c.total) jeep.react(c.at, c.total.map((x) => -x / dt));
      const damp = Math.exp(-dt * 0.25), spin = Math.exp(-dt * 0.8);
      for (let i = 0; i < 3; i++) {
        p.v[i] *= damp;
        p.w[i] = clamp(p.w[i] * spin, -25, 25);
        p.p[i] += p.v[i] * dt;
      }
      const [x, y, z, w] = p.q, h = dt / 2, [a, b, c] = p.w;
      const q = [x + h * (w * a + b * z - c * y), y + h * (w * b + c * x - a * z), z + h * (w * c + a * y - b * x), w - h * (a * x + b * y + c * z)];
      const n = 1 / Math.hypot(...q);
      p.q = q.map((e) => e * n);
      p.rotate();
      const energy = Math.hypot(...p.v) + 0.3 * Math.hypot(...p.w);
      p.still = energy < 0.12 ? p.still + dt : 0;
      if (p.still > 0.6 || p.p[1] < -20) {
        p.asleep = true;
        p.v = [0, 0, 0];
        p.w = [0, 0, 0];
      }
    }
  }
}

/** The Jeep's collision shapes this instant, in world space. */
export function jeepShapes(sim, boxes) {
  const R = sim.R;
  const at = (p) => sim.toWorld(p);
  const w = [
    R[0] * sim.w[0] + R[1] * sim.w[1] + R[2] * sim.w[2],
    R[3] * sim.w[0] + R[4] * sim.w[1] + R[5] * sim.w[2],
    R[6] * sim.w[0] + R[7] * sim.w[1] + R[8] * sim.w[2],
  ];
  const v = (p) => {
    const c = cross(w, [p[0] - sim.pos[0], p[1] - sim.pos[1], p[2] - sim.pos[2]]);
    return [sim.v[0] + c[0], sim.v[1] + c[1], sim.v[2] + c[2]];
  };
  return {
    centre: at([1.25, 0.9, 0]),
    boxes: boxes.map((b) => ({ c: at(b.centre), half: b.half, R, v })),
    wheels: sim.wheels.map((wh) => {
      const a = sim.wheelPose(wh).axis;
      const axis = [R[0] * a[0] + R[1] * a[1] + R[2] * a[2], R[3] * a[0] + R[4] * a[1] + R[5] * a[2], R[6] * a[0] + R[7] * a[1] + R[8] * a[2]];
      return {
        c: wh.centre, axis, radius: wh.radius, width: wh.width,
        v: (p) => {
          const base = v(p);
          const c = cross(axis, [p[0] - wh.centre[0], p[1] - wh.centre[1], p[2] - wh.centre[2]]);
          return [base[0] + wh.spin * c[0], base[1] + wh.spin * c[1], base[2] + wh.spin * c[2]];
        },
      };
    }),
    react: (point, force) => {
      const f = Math.hypot(...force), most = 9000;
      sim.external.push({ point, force: f > most ? force.map((c) => (c * most) / f) : force });
    },
  };
}
