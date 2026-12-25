import { AMC, unit, vary } from './audio/tuning.js';

// Runs even with Web Audio unavailable. The tach needle, torque gate and audio
// use the same crank, including a failed start if the key is released early.
export class Ignition {
  on = false;
  age = 0;
  rpm = 0;
  load = 0;
  crank = 0;
  fire = 0;

  /** `cranking` is how long a recorded start takes, if there is one. */
  turn(on, cranking = 0) {
    this.on = on;
    this.age = 0;
    this.from = this.rpm;
    this.catchAt = on ? cranking || AMC.crankSeconds * vary(0.1) : 0;
    this.stopTime = AMC.coastSeconds * (0.65 + 0.35 * this.rpm / AMC.idleRpm) ** 0.5;
  }

  get running() {
    return this.on && this.age >= this.catchAt;
  }

  update(dt, sim, freeRev = false) {
    this.age += dt;
    this.crank = 0;
    if (!this.on) {
      const rest = this.from ? unit(1 - this.age / this.stopTime) : 0;
      this.rpm = (this.from || 0) * rest ** 1.6;
      this.fire = 0;
      this.load = 0;
    } else if (!this.running) {
      this.crank = unit((this.age - 0.04) / 0.095);
      this.rpm = this.crank * AMC.starterRpm;
      this.fire = 0;
      this.load = 0;
    } else {
      const since = this.age - this.catchAt;
      const flare = Math.exp(-since / 0.32);
      const pedal = sim ? sim.controls.throttle : Number(freeRev);
      const torque = sim ? Math.max(0, (sim.engine || 0) * (sim.controls.reverse ? -1 : 1)) : 0;
      const effort = sim ? unit(torque / sim.stallTorque) : 0;
      this.load = unit(0.06 + 0.32 * flare + (sim ? 0.44 : 0.66) * pedal + 0.5 * effort);
      const target = sim ? sim.drivenRpm : AMC.idleRpm + pedal * (AMC.redlineRpm - AMC.idleRpm - 170);
      const goal = Math.min(AMC.redlineRpm, target + AMC.flare * flare);
      this.rpm += (goal - this.rpm) * (1 - Math.exp(-dt / (since < 0.2 ? 0.065 : sim ? 0.09 : 0.27)));
      this.fire = unit(since / 0.04);
    }
  }
}
