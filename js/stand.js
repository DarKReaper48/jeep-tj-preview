// Holds the Jeep up level for a look underneath, and flexes the axles by hand within the
// travel of the shocks.
import * as THREE from 'three';
import { VehicleSim } from './sim.js';

const lerp = (a, b, k) => a + (b - a) * k;
const HEIGHT = 1.15;

export class Stand {
  constructor(spec, params, terrain) {
    this.terrain = terrain;
    this.jeep = new VehicleSim(spec, params, terrain); // only its shape is used, never stepped
    this.flex = 0; // -1..1
    this.turn = 0;
    this.now = { flex: 0, turn: 0 };
    this.t = 1;
    this.limits = this.jeep.axles.map((axle) => {
      // The ride height with the most roll left in the shocks, both ways.
      let best = { h: 0, roll: 0 };
      for (let h = -0.14; h <= 0.05; h += 0.02) {
        const roll = Math.min(axle.rollLimit(h, 1), axle.rollLimit(h, -1));
        if (roll > best.roll) best = { h, roll };
      }
      return best;
    });
  }

  _read(sim) {
    return { q: new THREE.Quaternion(...sim.q), at: new THREE.Vector3(...sim.origin()), axles: sim.axles.map((a) => [a.h, a.roll]), steer: sim.steer };
  }

  _start(from, to) {
    this.from = from;
    this.to = to;
    this.t = 0;
  }

  raise(sim) {
    const heading = Math.atan2(-sim.R[6], sim.R[0]);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    const middle = new THREE.Vector3(...sim.toWorld([1.25, 0.6, 0]));
    const at = middle.clone().sub(new THREE.Vector3(1.25, 0, 0).applyQuaternion(q));
    let ground = -Infinity;
    for (const w of sim.wheels) ground = Math.max(ground, this.terrain.heightAt(w.centre[0], w.centre[2]));
    at.y = (ground > -20 ? ground : middle.y) + HEIGHT;
    this.jeep.wheels.forEach((w, i) => (w.angle = sim.wheels[i].angle));
    // The tires round out again as their weight comes off.
    this.squashed = sim.wheels.map(({ tire, centre }) => ({ depth: tire.depth.slice(), shift: [...tire.shift], middle: tire.middle, y: centre[1] }));
    this.now = { flex: 0, turn: this.turn };
    this.held = true;
    this._start(this._read(sim), { q, at, axles: null, steer: null });
  }

  /** Come down onto wherever `sim` has been placed. */
  lower(sim) {
    this.held = false;
    this._start(this._read(this.jeep), this._read(sim));
  }

  /** Returns true once the move is finished. */
  update(dt, instant = false) {
    this.t = instant ? 1 : Math.min(1, this.t + dt / 0.9);
    const k = this.t * this.t * (3 - 2 * this.t), g = 1 - Math.exp(-dt * 10);
    this.now.flex = instant ? this.flex : lerp(this.now.flex, this.flex, g);
    this.now.turn = instant ? this.turn : lerp(this.now.turn, this.turn, g);
    const J = this.jeep, { from, to } = this;
    J.axles.forEach((axle, i) => {
      const f = this.now.flex * (i ? -1 : 1), best = this.limits[i];
      const [h, roll] = to.axles ? to.axles[i] : [Math.abs(f) * best.h, f * best.roll * 0.98];
      axle.solve(lerp(from.axles[i][0], h, k), lerp(from.axles[i][1], roll, k), 4);
    });
    J.steer = lerp(from.steer, to.steer ?? this.now.turn * J.p.maxSteer, k);
    J.aimWheels();
    const q = from.q.clone().slerp(to.q, k), at = from.at.clone().lerp(to.at, k);
    J.q = q.toArray();
    J._updateRotation();
    // Put the model origin at `at`.
    const o = J.origin();
    J.pos = J.pos.map((p, i) => p + at.getComponent(i) - o[i]);
    if (this.squashed) {
      J.wheels.forEach((w, i) => w.tire.raise(this.squashed[i], Math.max(0, J.toWorld(J.wheelPose(w).centre)[1] - this.squashed[i].y)));
      if (this.t === 1) this.squashed = null;
    }
    return this.t === 1;
  }
}
