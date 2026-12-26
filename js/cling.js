// The mud and the snow that stay on the Jeep: how much there is on the tires and on the body, from 0 to 1.
// It builds up while the wheels turn in it and falls off again on the way, from the tires first. Water washes it off.
import { MUD, PACKED, SNOW } from './surfaces.js';

export class Cling {
  constructor() {
    this.clean();
  }

  clean() {
    this.tires = { mud: 0, snow: 0 };
    this.body = { mud: 0, snow: 0 };
    this.wet = { tires: 0, body: 0 };
  }

  /** Which part of the Jeep's weight is on mud and on snow. Packed snow hardly sticks. */
  _under(sim) {
    let mud = 0, snow = 0, load = 0;
    for (const w of sim.wheels) {
      load += w.load;
      mud += w.on[MUD];
      snow += w.on[SNOW] + 0.07 * w.on[PACKED];
    }
    return load ? [mud / load, snow / load] : [0, 0];
  }

  update(sim, dt) {
    const [mud, snow] = this._under(sim), { tires, body } = this;
    const slip = sim.wheels.reduce((s, w) => s + w.slipSpeed, 0) / 4, rolled = (Math.abs(sim.speed) + slip) * dt, fast = Math.min(3, Math.abs(sim.speed) / 2 + slip);
    // By the metre: about 2 m of mud cover a tire. The body takes 20 m of it, less if the wheels throw it about.
    const add = (what, kind, rate) => (what[kind] += (1 - what[kind]) * (1 - Math.exp(-rolled * rate)));
    const lose = (what, kind, metres) => (what[kind] *= Math.exp(-rolled / metres));
    add(tires, 'mud', 0.7 * mud);
    add(body, 'mud', 0.035 * mud * (0.6 + fast));
    add(tires, 'snow', 0.8 * snow);
    add(body, 'snow', 0.03 * snow * (0.6 + fast));
    lose(tires, 'mud', 45 - 25 * snow);
    lose(body, 'mud', 400);
    lose(tires, 'snow', snow > 0.1 ? 60 : 9);
    lose(body, 'snow', 90);
    body.snow *= Math.exp(-dt / 90); // it melts
    // Standing in water rinses the tires in a turn or so. The spray only reaches the lower part of the body.
    const deep = sim.wheels.reduce((s, w) => s + Math.min(1, w.deep / 0.2), 0) / 4;
    for (const kind of ['mud', 'snow']) {
      tires[kind] *= Math.exp(-deep * (rolled / 1.2 + dt / 6));
      if (body[kind] > 0.3) body[kind] = 0.3 + (body[kind] - 0.3) * Math.exp((-deep * rolled) / 3);
    }
    const wet = sim.wheels.reduce((s, w) => s + w.wet, 0) / 4;
    this.wet.tires = wet;
    this.wet.body += deep * (1 - this.wet.body) * (1 - Math.exp(-rolled / 2));
    this.wet.body *= Math.exp(-dt / 60);
  }
}
