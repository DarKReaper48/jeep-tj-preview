// Drives the trail on its own, a loop or a road with two ends: aims at a point ahead and slows down
// for rough ground.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class TrailDriver {
  constructor(terrain) {
    this.terrain = terrain;
    this.points = terrain.loop.points;
    this.step = terrain.loop.step;
    this.closed = terrain.loop.closed ?? true;
    this.rough = [];
    this.pace = [];
    this.index = 0;
    this.stuck = 0;
    this.backing = 0;
    this.tries = 0; // how often it has backed off at the same spot
    this.spotOf = 0;
  }

  /** A trail point by number: round and round on a loop, stopping at the ends of a road. */
  _wrap(i) {
    const n = this.points.length;
    return this.closed ? ((i % n) + n) % n : Math.min(n - 1, Math.max(0, i));
  }

  /** How broken the ground is under the wheel tracks here, from the heights themselves. */
  _roughAt(i) {
    if (this.rough[i] !== undefined) return this.rough[i];
    const { terrain, points: P } = this, p = P[i], q = P[this._wrap(i + 2)], o = P[this._wrap(i - 2)];
    const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz);
    let worst = 0;
    for (const side of [-1, 1]) {
      for (const inset of [0.72, 0.87, 1.02]) {
        const at = (k) => terrain.heightAt(p[0] + (dx / l) * k - (dz / l) * side * inset, p[1] + (dz / l) * k + (dx / l) * side * inset);
        worst = Math.max(worst, Math.abs(at(0) - (at(-0.5) + at(0.5)) / 2));
      }
    }
    return (this.rough[i] = worst);
  }

  /** The speed to do here. Slow before an obstacle, and until the rear axle is over it. */
  speedAt(i) {
    i = this._wrap(i);
    if (this.pace[i] === undefined) {
      let r = 0;
      for (let k = -Math.round(3.4 / this.step), last = Math.round(2.6 / this.step); k <= last; k++) r = Math.max(r, this._roughAt(this._wrap(i + k)));
      this.pace[i] = clamp(3.4 - r * 22, 0.95, 3.4);
    }
    return this.pace[i];
  }

  /** Index of the closest trail point. Where two stretches run side by side, or one over the other, stays with the one it is on. */
  nearest(x, z) {
    const P = this.points, find = (from, to) => {
      let best = 1e9, at = from;
      for (let i = from; i < to; i++) {
        const p = P[this._wrap(i)], d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
        if (d < best) [best, at] = [d, i];
      }
      return [best, at];
    };
    const [d, i] = this.closed ? find(this.index - 25, this.index + 26) : find(Math.max(0, this.index - 25), Math.min(P.length, this.index + 26));
    if (d < 16) return this._wrap(i);
    return find(0, P.length)[1];
  }

  /** Where a trail point is, and which way the trail runs there. */
  spot(i) {
    const a = this.points[this._wrap(i)], b = this.points[this._wrap(i + 3)];
    return { x: a[0], z: a[1], heading: Math.atan2(b[1] - a[1], a[0] - b[0]) };
  }

  /** At the far end of a road. */
  get finished() {
    return !this.closed && this.index > this.points.length - 12;
  }

  /** Fill in sim.controls for this moment. */
  drive(sim, dt) {
    const P = this.points;
    const rear = sim.toWorld([sim.rear.centre[0], 0, 0]);
    this.index = this.nearest(rear[0], rear[2]);
    const v = sim.speed;
    const reach = 3.6 + 0.5 * Math.max(0, v);
    const aim = P[this._wrap(this.index + Math.round(reach / this.step))];
    const f = [-sim.R[0], -sim.R[6]], left = [sim.R[2], sim.R[8]];
    const dx = aim[0] - rear[0], dz = aim[1] - rear[2];
    const ahead = dx * f[0] + dz * f[1], side = dx * left[0] + dz * left[1];
    // Facing the wrong way: turn hard toward the trail until it is ahead again.
    const lost = ahead < 0.4 * Math.hypot(ahead, side);
    const angle = lost ? Math.sign(side || 1) * 0.6 : Math.atan2(2 * sim.wheelbase * side, ahead * ahead + side * side);
    const c = sim.controls;
    if (this.tries && Math.abs(this.index - this.spotOf) * this.step > 9) this.tries = 0;
    // Where there was not enough grip to crawl up, each new run is a little faster.
    const target = lost ? 1.6 : (1 + 0.3 * Math.min(3, this.tries)) * this.speedAt(this.index + Math.round((0.6 * Math.max(0, v)) / this.step));
    sim.lowRange = target < 2.6 || v < 2.4;
    if (this.backing > 0) {
      // Back off a little and take another run at it.
      this.backing -= dt;
      Object.assign(c, { reverse: true, throttle: v > -1 ? 0.5 : 0, brake: 0, hold: false, steer: clamp(-angle / sim.p.maxSteer, -1, 1) * 0.4 });
      return;
    }
    const error = target - v;
    this.push = clamp((this.push ?? 0) + error * dt * 0.5, 0, 0.75);
    c.steer = clamp(angle / sim.p.maxSteer, -1, 1);
    c.reverse = false;
    c.hold = false;
    c.throttle = clamp(0.05 + error * 0.35 + this.push, 0, 1);
    c.brake = clamp(-error * 0.35 - 0.12, 0, 0.7);
    this.stuck = v < 0.12 ? this.stuck + dt : 0;
    if (this.stuck > 3) {
      this.stuck = 0;
      this.push = 0;
      this.backing = 1.6 + 0.4 * Math.min(3, this.tries);
      this.tries++;
      this.spotOf = this.index;
    }
  }
}
