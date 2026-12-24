// Drives the Jeep around the loop on its own: aims at a point ahead on the trail and slows
// down for rough ground.

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export class TrailDriver {
  constructor(terrain) {
    const P = (this.points = terrain.loop.points);
    this.step = terrain.loop.step;
    const n = P.length;
    // How broken the ground is under each wheel track, from the heights themselves.
    const rough = P.map((p, i) => {
      const q = P[(i + 2) % n], o = P[(i + n - 2) % n];
      const dx = q[0] - o[0], dz = q[1] - o[1], l = Math.hypot(dx, dz);
      let worst = 0;
      for (const side of [-1, 1]) {
        for (const inset of [0.72, 0.87, 1.02]) {
          const at = (k) => terrain.heightAt(p[0] + (dx / l) * k - (dz / l) * side * inset, p[1] + (dz / l) * k + (dx / l) * side * inset);
          worst = Math.max(worst, Math.abs(at(0) - (at(-0.5) + at(0.5)) / 2));
        }
      }
      return worst;
    });
    // Look far enough ahead to be slow before the obstacle and until the rear axle is over it.
    const before = Math.round(2.6 / this.step), after = Math.round(3.4 / this.step);
    this.speed = P.map((_, i) => {
      let r = 0;
      for (let k = -after; k <= before; k++) r = Math.max(r, rough[(i + k + n) % n]);
      return clamp(3.4 - r * 22, 0.95, 3.4);
    });
    this.index = 0;
    this.stuck = 0;
    this.backing = 0;
  }

  /** Index of the closest trail point. */
  nearest(x, z) {
    let best = 1e9, at = 0;
    this.points.forEach((p, i) => {
      const d = (p[0] - x) ** 2 + (p[1] - z) ** 2;
      if (d < best) [best, at] = [d, i];
    });
    return at;
  }

  /** Fill in sim.controls for this moment. */
  drive(sim, dt) {
    const P = this.points, n = P.length;
    const rear = sim.toWorld([sim.rear.centre[0], 0, 0]);
    this.index = this.nearest(rear[0], rear[2]);
    const v = sim.speed;
    const reach = 3.6 + 0.5 * Math.max(0, v);
    const aim = P[(this.index + Math.round(reach / this.step)) % n];
    const f = [-sim.R[0], -sim.R[6]], left = [sim.R[2], sim.R[8]];
    const dx = aim[0] - rear[0], dz = aim[1] - rear[2];
    const ahead = dx * f[0] + dz * f[1], side = dx * left[0] + dz * left[1];
    // Facing the wrong way: turn hard toward the trail until it is ahead again.
    const lost = ahead < 0.4 * Math.hypot(ahead, side);
    const angle = lost ? Math.sign(side || 1) * 0.6 : Math.atan2(2 * sim.wheelbase * side, ahead * ahead + side * side);
    const c = sim.controls;
    const target = lost ? 1.6 : this.speed[(this.index + Math.round((0.6 * Math.max(0, v)) / this.step)) % n];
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
      this.backing = 1.6;
    }
  }
}
