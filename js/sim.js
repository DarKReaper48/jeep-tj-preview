// Solid-axle 4x4 dynamics.
//
// Ten degrees of freedom: the body moves freely (6) and each axle rises and rolls under it
// (2 x 2). The other four motions of an axle - fore-aft, sideways, yaw and pinion angle - are
// solved from the real link and track-bar positions, so roll steer, anti-squat and wheelbase
// change under flex all follow from the Fusion geometry.
//
// Model frame: metres, X rearward, Y up, Z to the driver's side (left). Forward is -X.

import { SURFACES, loaded } from './surfaces.js';
import { STANDARD, foam, shock, spring, tune } from './suspension.js';
import { ANGLE, COS, ROWS, SIN, SPOKES, Tire, inflate } from './tire.js';

const G = 9.81;
const RIM_GAP = 0.15; // the tire can be pushed in this far before it starts to pinch on the wheel, in metres

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const length = (a) => Math.hypot(a[0], a[1], a[2]);
const mul = (m, v) => [
  m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
  m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
  m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
];
/** Straight down and forward in the plane of a wheel whose hub points along `a`, a unit vector to the left. */
const inPlane = (a) => {
  const inv = 1 / Math.sqrt(Math.max(1e-6, 1 - a[1] * a[1]));
  const down = [a[1] * a[0] * inv, (a[1] * a[1] - 1) * inv, a[1] * a[2] * inv];
  return [down, cross(down, a)];
};
const mulT = (m, v) => [
  m[0] * v[0] + m[3] * v[1] + m[6] * v[2],
  m[1] * v[0] + m[4] * v[1] + m[7] * v[2],
  m[2] * v[0] + m[5] * v[1] + m[8] * v[2],
];

// Solve A x = b for several right-hand sides at once. A is symmetric positive definite, n x n.
function solveSPD(A, n, B, m) {
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    d = Math.sqrt(Math.max(d, 1e-12));
    A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = s / d;
    }
  }
  for (let c = 0; c < m; c++) {
    for (let i = 0; i < n; i++) {
      let s = B[i * m + c];
      for (let k = 0; k < i; k++) s -= A[i * n + k] * B[k * m + c];
      B[i * m + c] = s / A[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = B[i * m + c];
      for (let k = i + 1; k < n; k++) s -= A[k * n + i] * B[k * m + c];
      B[i * m + c] = s / A[i * n + i];
    }
  }
}

/** One solid axle hung on its links. Call solve(h, roll) to place it under the body. */
export class Axle {
  constructor(spec) {
    this.centre = spec.centre;
    this.links = spec.links.map((l) => ({ ...l, r0: sub(l.axle, spec.centre), len: length(sub(l.axle, l.frame)) }));
    this.shocks = spec.shocks.map((s) => ({ ...s, r0: sub(s.lower, spec.centre), len: length(sub(s.lower, s.upper)), compression: 0, load: 0 }));
    this.coils = spec.coils.map((s) => ({ ...s, r0: sub(s.lower, spec.centre), len: length(sub(s.lower, s.upper)), compression: 0 }));
    this.housing = (spec.housing || []).map((p) => sub(p, spec.centre));
    this.h = 0;
    this.roll = 0;
    this.vh = 0;
    this.vroll = 0;
    this.x = 0;
    this.z = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.R = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
    this.pos = [...spec.centre];
    // Motion of the axle per unit of rise and per unit of roll.
    this.dPh = [0, 1, 0];
    this.dRh = [0, 0, 0];
    this.dPr = [0, 0, 0];
    this.dRr = [1, 0, 0];
    this.solve(0, 0, 4);
  }

  _rotate() {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const cr = Math.cos(this.roll), sr = Math.sin(this.roll);
    const R = this.R;
    R[0] = cy * cp; R[1] = -cy * sp * cr + sy * sr; R[2] = cy * sp * sr + sy * cr;
    R[3] = sp; R[4] = cp * cr; R[5] = -cp * sr;
    R[6] = -sy * cp; R[7] = sy * sp * cr + cy * sr; R[8] = -sy * sp * sr + cy * cr;
    this.pos[0] = this.centre[0] + this.x;
    this.pos[1] = this.centre[1] + this.h;
    this.pos[2] = this.centre[2] + this.z;
  }

  solve(h, roll, iterations = 1) {
    this.h = h;
    this.roll = roll;
    const A = this._A || (this._A = new Float64Array(16));
    const B = this._B || (this._B = new Float64Array(12));
    this._rotate();
    for (let it = 0; it <= iterations; it++) {
      A.fill(0);
      B.fill(0);
      const rollAxis = [this.R[0], this.R[3], this.R[6]];
      const pitchAxis = [Math.sin(this.yaw), 0, Math.cos(this.yaw)];
      for (const l of this.links) {
        const r = mul(this.R, l.r0);
        const d = [this.pos[0] + r[0] - l.frame[0], this.pos[1] + r[1] - l.frame[1], this.pos[2] + r[2] - l.frame[2]];
        const len = length(d);
        const e = scale(d, 1 / len);
        const re = cross(r, e); // e . (axis x r) = axis . (r x e)
        const J = [e[0], e[2], re[1], dot(pitchAxis, re)];
        const res = [l.len - len, -e[1], -dot(rollAxis, re)];
        for (let i = 0; i < 4; i++) {
          for (let j = 0; j < 4; j++) A[i * 4 + j] += J[i] * J[j];
          for (let c = 0; c < 3; c++) B[i * 3 + c] += J[i] * res[c];
        }
      }
      for (let i = 0; i < 4; i++) A[i * 5] += 1e-9;
      solveSPD(A, 4, B, 3);
      if (it < iterations) {
        this.x += B[0];
        this.z += B[3];
        this.yaw += B[6];
        this.pitch += B[9];
        this._rotate();
      } else {
        this.dPh[0] = B[1]; this.dPh[1] = 1; this.dPh[2] = B[4];
        this.dPr[0] = B[2]; this.dPr[1] = 0; this.dPr[2] = B[5];
        for (let k = 0; k < 3; k++) {
          const yawAxis = k === 1 ? 1 : 0;
          this.dRh[k] = yawAxis * B[7] + pitchAxis[k] * B[10];
          this.dRr[k] = rollAxis[k] + yawAxis * B[8] + pitchAxis[k] * B[11];
        }
      }
    }
  }

  /** Where a point fixed to the axle (given at design height) is now, in the body frame. */
  point(r0) {
    return add(this.pos, mul(this.R, r0));
  }

  /** How far links are from their true length, in metres. */
  linkError() {
    let worst = 0;
    for (const l of this.links) worst = Math.max(worst, Math.abs(length(sub(this.point(l.r0), l.frame)) - l.len));
    return worst;
  }

  /** Shock compression at a given pose, positive when compressed. */
  shockCompression(s) {
    return s.len - length(sub(this.point(s.r0), s.upper));
  }

  /** Largest roll each way at height h before a shock tops or bottoms out. */
  rollLimit(h, sign) {
    const keep = [this.h, this.roll, this.x, this.z, this.yaw, this.pitch];
    let lo = 0, hi = 0.45;
    const ok = (r) => {
      this.solve(h, sign * r, 6);
      return this.shocks.every((s) => {
        const c = this.shockCompression(s);
        return c <= s.travel[1] && c >= s.travel[0];
      });
    };
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (ok(mid)) lo = mid;
      else hi = mid;
    }
    [this.h, this.roll, this.x, this.z, this.yaw, this.pitch] = keep;
    this.solve(keep[0], keep[1], 2);
    return lo;
  }
}

class Wheel {
  constructor(spec, axle, front) {
    this.r0 = sub(spec.centre, axle.centre);
    this.kingpin = spec.kingpin ? sub(spec.kingpin, axle.centre) : null;
    this.radius = spec.radius;
    this.width = spec.width; // what the drums and cones feel
    this.tire = new Tire(spec.radius);
    this.left = spec.centre[2] > 0;
    this.axle = axle;
    this.front = front;
    this.steer = 0;
    this.spin = 0; // rad/s, positive rolling forward
    this.angle = 0;
    this.bx = 0; // tread shear state, long and lateral, -1..1
    this.by = 0;
    this.load = 0;
    this.on = new Float64Array(SURFACES.length); // how much of the load is on each surface
    this.wet = 0; // how wet the tread is, 0 to 1, and how deep it stands in water, in metres. See creek.js
    this.deep = 0;
    this.damp = new Float64Array(SURFACES.length); // how much of the load on each surface is on wet tread or wet ground
    this.water = [0, 0, 0]; // the water pushing on the wheel, world. Cleared every step
    this.hold = [0, 0, 0]; // the ground pushing the tire up, world
    this.grab = [0, 0, 0]; // and along: the friction, without the drag of soft ground
    this.slip = 0; // share of the grip in use
    this.slipSpeed = 0;
    this.squash = 0;
    this.contact = [0, 0, 0];
    this.centre = [0, 0, 0]; // world
    this.F = [0, 0, 0];
    this.M = [0, 0, 0];
  }
}

export class VehicleSim {
  /**
   * @param spec geometry read from the model: {front, rear, hull}
   * @param params VEHICLE from config.js
   * @param world anything with heightAt(x, z), normalAt(x, z) and perhaps surfaceAt(x, z) and wetAt(x, z)
   */
  constructor(spec, params, world) {
    this.p = params;
    this.world = world;
    this.front = new Axle(spec.front);
    this.rear = new Axle(spec.rear);
    this.axles = [this.front, this.rear];
    for (const axle of this.axles) for (const c of axle.coils) c.foam = { ...params.foam, ...c.foam };
    this.front.mass = params.frontAxleMass;
    this.rear.mass = params.rearAxleMass;
    this.wheelbase = spec.rear.centre[0] - spec.front.centre[0];
    this.wheels = [
      new Wheel(spec.front.wheels.L, this.front, true),
      new Wheel(spec.front.wheels.R, this.front, true),
      new Wheel(spec.rear.wheels.L, this.rear, false),
      new Wheel(spec.rear.wheels.R, this.rear, false),
    ];
    this.spec = spec;
    this.whole = [spec.front.centre[0] + this.wheelbase * (1 - params.frontWeight), params.massHeight, 0]; // its centre of mass with the hardtop on
    this._weigh(true);

    // Load each coil so the body sits at the ride height it has in Fusion.
    const load = [params.frontWeight, 1 - params.frontWeight];
    this.axles.forEach((axle, i) => {
      const lift = axle.coils.reduce((sum, c) => {
        const e = scale(sub(axle.point(c.r0), c.upper), 1 / c.len);
        return sum - e[1];
      }, 0);
      axle.parked = (params.bodyMass * G * load[i]) / lift;
    });
    this.setSuspension(STANDARD);

    this.pos = [0, 0, 0]; // centre of mass, world
    this.q = [0, 0, 0, 1];
    this.v = [0, 0, 0];
    this.w = [0, 0, 0]; // body frame
    this.R = new Float64Array(9);
    this.controls = { steer: 0, throttle: 0, brake: 0, reverse: false, hold: true };
    this.powered = true;
    this.tach = 0;
    this.lowRange = true;
    this.lockers = false;
    this.steer = 0;
    this.held = null; // how the front wheels were before `turnWheels`
    this.external = []; // {point, force} in world space, from props, cleared every step
    this.impact = 0;
    this.time = 0;
    this._M = new Float64Array(100);
    this._Q = new Float64Array(10);
    this.setPressure(params.tire.pressure);
    this._updateRotation();
  }

  /** Air all four tires up or down, in psi. */
  setPressure(psi) {
    if (this.air?.psi === psi) return;
    this.air = inflate(psi, this.p.tire, this.wheels[0].radius);
  }

  /** Ride height, spring rate and shock setting, see suspension.js. What is left out stays as it is. */
  setSuspension(setup) {
    this.setup = tune({ ...this.setup, ...setup }, this.p);
    this.axles.forEach((axle, i) => (axle.coil = { parked: axle.parked, soft: this.setup.soft[i], firm: this.setup.firm[i] }));
  }

  /** The body's weight, where it acts and how hard it is to turn, with the hardtop on or off. */
  _weigh(topped) {
    const { p, spec, whole } = this, off = topped || !spec.top ? 0 : p.hardtop;
    this.topped = topped;
    this.bodyMass = p.bodyMass - off;
    this.com = whole.map((v, k) => (off ? (p.bodyMass * v - off * spec.top[k]) / this.bodyMass : v));
    // Taking a weight away at an arm from the middle takes this much from each axis.
    const arm = off ? sub(spec.top, whole) : [0, 0, 0], less = (off * p.bodyMass) / this.bodyMass;
    this.bodyInertia = p.bodyInertia.map((I, k) => I - less * (dot(arm, arm) - arm[k] ** 2));
    this.hull = spec.hull.map((h) => sub(h, this.com));
  }

  /** Put the hardtop on or take it off. The Jeep stays where it is, and then settles on its springs. */
  setTop(on) {
    if (on === this.topped) return;
    const was = this.com;
    this._weigh(on);
    const arm = mul(this.R, sub(this.com, was));
    this.v = add(this.v, cross(mul(this.R, this.w), arm));
    this.pos = add(this.pos, arm);
  }

  _updateRotation() {
    const [x, y, z, w] = this.q;
    const R = this.R;
    R[0] = 1 - 2 * (y * y + z * z); R[1] = 2 * (x * y - z * w); R[2] = 2 * (x * z + y * w);
    R[3] = 2 * (x * y + z * w); R[4] = 1 - 2 * (x * x + z * z); R[5] = 2 * (y * z - x * w);
    R[6] = 2 * (x * z - y * w); R[7] = 2 * (y * z + x * w); R[8] = 1 - 2 * (x * x + y * y);
  }

  /** Model-frame point to world. */
  toWorld(p) {
    return add(this.pos, mul(this.R, sub(p, this.com)));
  }

  /** World position of the model origin (on the ground under the front axle). */
  origin() {
    return this.toWorld([0, 0, 0]);
  }

  /** Set the Jeep down at x, z facing `heading` (radians; 0 faces -X), `drop` metres up. */
  place(x, z, heading = 0, drop = 0.02) {
    this.letGo();
    const c = Math.cos(heading), s = Math.sin(heading);
    // Fit a plane through the ground under the four wheels.
    const under = this.wheels.map((w) => {
      const m = sub(add(w.axle.centre, w.r0), [this.com[0], 0, 0]);
      const wx = x + c * m[0] + s * m[2], wz = z - s * m[0] + c * m[2];
      return { m, y: this.world.heightAt(wx, wz) };
    });
    const mean = under.reduce((a, u) => a + u.y, 0) / 4;
    let sxx = 0, sxy = 0, szz = 0, szy = 0;
    const mx = under.reduce((a, u) => a + u.m[0], 0) / 4;
    for (const u of under) {
      sxx += (u.m[0] - mx) ** 2;
      sxy += (u.m[0] - mx) * (u.y - mean);
      szz += u.m[2] ** 2;
      szy += u.m[2] * (u.y - mean);
    }
    const pitch = Math.atan(sxy / sxx); // about Z
    const roll = -Math.atan(szy / szz); // about X
    const qy = [0, Math.sin(heading / 2), 0, Math.cos(heading / 2)];
    const qz = [0, 0, Math.sin(pitch / 2), Math.cos(pitch / 2)];
    const qx = [Math.sin(roll / 2), 0, 0, Math.cos(roll / 2)];
    this.q = qmul(qmul(qy, qz), qx);
    this._updateRotation();
    // Lift until no wheel is below the ground.
    const up = mul(this.R, [0, this.com[1], 0]);
    this.pos = [x + up[0], mean + up[1], z + up[2]];
    let need = 0;
    for (const w of this.wheels) {
      const C = this.toWorld(add(w.axle.centre, w.r0));
      need = Math.max(need, this.world.heightAt(C[0], C[2]) + w.radius * 0.94 - C[1]);
    }
    this.pos[1] += need + drop;
    this.stop();
  }

  stop() {
    this.v = [0, 0, 0];
    this.w = [0, 0, 0];
    this.steer = 0;
    for (const a of this.axles) {
      a.vh = a.vroll = 0;
      a.solve(-this.setup.lift, 0, 4);
    }
    for (const w of this.wheels) {
      w.spin = 0;
      w.bx = w.by = 0;
      w.wet = w.deep = 0;
      w.water.fill(0);
      w.tire.reset();
    }
  }

  /** Forward speed in m/s. */
  get speed() {
    return -mulT(this.R, this.v)[0];
  }

  /** Nose-up pitch and driver-side-down roll, radians. */
  get attitude() {
    const f = [-this.R[0], -this.R[3], -this.R[6]];
    const left = [this.R[2], this.R[5], this.R[8]];
    return { pitch: Math.asin(clamp(f[1], -1, 1)), roll: Math.atan2(-left[1], this.R[4]) };
  }

  /** Torque at the wheels with the converter stalled, Nm. */
  get stallTorque() {
    return this.lowRange ? 10500 : 5400;
  }

  /** RPM target from wheel speed, transfer case and throttle. */
  get drivenRpm() {
    const share = Math.abs(this._meanSpin()) / this._topSpin();
    return 700 + 3400 * Math.min(1.1, share) + 250 * this.controls.throttle;
  }

  get speedo() {
    return Math.abs(this._meanSpin()) * this.wheels[0].radius * 2.237;
  }

  _meanSpin() {
    return (this.wheels[0].spin + this.wheels[1].spin + this.wheels[2].spin + this.wheels[3].spin) / 4;
  }

  /** Wheel speed at the top of the gear, rad/s. */
  _topSpin() {
    return (this.lowRange ? 4.6 : 15.5) / this.wheels[0].radius;
  }

  get upright() {
    return this.R[4];
  }

  _steerGeometry(dt) {
    const speed = Math.abs(this.speed);
    const limit = this.p.maxSteer * (speed < 3 ? 1 : Math.max(0.22, 3 / speed));
    const target = this.controls.steer * limit;
    const rate = (Math.abs(target) < Math.abs(this.steer) ? 2.6 : 1.5) * dt;
    this.steer += clamp(target - this.steer, -rate, rate);
    this.aimWheels();
  }

  /** Ackermann: both front wheels aim at the same turn centre. */
  aimWheels() {
    const t = Math.tan(this.steer);
    for (const w of this.wheels) {
      if (!w.front) continue;
      const lateral = w.kingpin ? w.kingpin[2] : w.r0[2];
      w.steer = Math.atan2(this.wheelbase * t, this.wheelbase - lateral * t);
    }
  }

  /**
   * Turn the front wheels where they stand, with time stopped. Their tires settle on the ground they turn onto.
   * Everything else stays as it is, and `letGo` puts the wheels and tires back exactly as they were.
   */
  turnWheels(steer) {
    if (Math.abs(steer - this.steer) < 1e-6) return;
    const front = this.wheels.filter((w) => w.front);
    this.held ??= { steer: this.steer, wheels: front.map((w) => [w, w.tire, [...w.centre]]) };
    this.steer = steer;
    this.aimWheels();
    for (const w of front) {
      const { centre, axis } = this.wheelPose(w), C = this.toWorld(centre), a = mul(this.R, axis), tire = new Tire(w.radius);
      const [down, ahead] = inPlane(a);
      let touching;
      for (let k = 0; k < 6; k++) touching = tire.feel(this.world, C, a, down, ahead); // spokes take turns to look
      if (touching) tire.settle(60);
      w.tire = tire;
      w.centre = C;
    }
  }

  letGo() {
    if (!this.held) return;
    this.steer = this.held.steer;
    for (const [w, tire, centre] of this.held.wheels) Object.assign(w, { tire, centre });
    this.held = null;
    this.aimWheels();
  }

  /** Wheel centre and hub axis in the body frame, with the steering applied. */
  wheelPose(w) {
    let r = w.r0;
    let axis = [0, 0, 1];
    if (w.steer) {
      const c = Math.cos(w.steer), s = Math.sin(w.steer);
      const k = w.kingpin || w.r0;
      const d = sub(w.r0, k);
      r = [k[0] + c * d[0] + s * d[2], w.r0[1], k[2] - s * d[0] + c * d[2]];
      axis = [s, 0, c];
    }
    return { centre: w.axle.point(r), axis: mul(w.axle.R, axis) };
  }

  _tire(w, C, a, V, W, dt) {
    // C centre, a hub axis (to the left), V centre velocity, W axle angular velocity: all world.
    const { world, air } = this, { tire, F, M, on, damp, hold, grab } = w;
    for (const v of [F, M, hold, grab]) v[0] = v[1] = v[2] = 0;
    w.load = 0;
    on.fill(0);
    damp.fill(0);
    const [d0, e0] = inPlane(a);
    const touching = tire.feel(world, C, a, d0, e0);
    if (touching) tire.settle();
    const hits = this._hits || (this._hits = []);
    let count = 0, total = 0;
    let slipLong = 0, slipLat = 0, squash = 0, middle = 0, limit = 0;
    for (let n = 0; touching && n < tire.push.length; n++) {
      if (!tire.push[n]) continue;
      const i = n % SPOKES, row = (n / SPOKES) | 0, defl = tire.depth[n], t = tire.rowRadius(row) - defl;
      const dx = COS[i] * d0[0] + SIN[i] * e0[0], dy = COS[i] * d0[1] + SIN[i] * e0[1], dz = COS[i] * d0[2] + SIN[i] * e0[2];
      const rx = a[0] * ROWS[row] + t * dx, ry = a[1] * ROWS[row] + t * dy, rz = a[2] * ROWS[row] + t * dz;
      const g = tire.facing(world, n, C[0] + rx, C[2] + rz), nx = tire.normal[g], ny = tire.normal[g + 1], nz = tire.normal[g + 2];
      const facing = -(nx * dx + ny * dy + nz * dz);
      if (facing <= 0.02) continue;
      // Velocity of the carcass here, without spin.
      const ux = V[0] + W[1] * rz - W[2] * ry;
      const uy = V[1] + W[2] * rx - W[0] * rz;
      const uz = V[2] + W[0] * ry - W[1] * rx;
      const closing = -(ux * nx + uy * ny + uz * nz);
      let load = air.spring * (tire.push[n] + 0.008 * closing * Math.min(1, defl / 0.01)) * facing;
      // The sidewall folds flat against the rim.
      const pinch = defl - RIM_GAP;
      if (pinch > 0) load += (120000 * pinch * (1 + pinch * 40) + 1500 * Math.max(0, closing)) * facing;
      if (load <= 0) continue;
      // Tread directions at this spot: along the ground, and across it.
      let lx = ny * a[2] - nz * a[1], ly = nz * a[0] - nx * a[2], lz = nx * a[1] - ny * a[0];
      const ln = 1 / Math.max(1e-6, Math.hypot(lx, ly, lz));
      lx *= -ln; ly *= -ln; lz *= -ln; // forward
      const sx = ny * lz - nz * ly, sy = nz * lx - nx * lz, sz = nx * ly - ny * lx; // to the left
      const h = hits[count] || (hits[count] = new Float64Array(14));
      count++;
      h[0] = rx; h[1] = ry; h[2] = rz;
      h[3] = load;
      h[4] = nx; h[5] = ny; h[6] = nz;
      h[7] = lx; h[8] = ly; h[9] = lz;
      h[10] = sx; h[11] = sy; h[12] = sz;
      h[13] = tire.under[n];
      on[tire.under[n]] += load;
      damp[tire.under[n]] += load * Math.max(w.wet, tire.damp[n]);
      total += load;
      middle += load * ANGLE[i];
      // Tread speed over the ground: the spin carries the contact point backwards.
      const tx = w.spin * (a[1] * rz - a[2] * ry), ty = w.spin * (a[2] * rx - a[0] * rz), tz = w.spin * (a[0] * ry - a[1] * rx);
      slipLong += load * ((ux + tx) * lx + (uy + ty) * ly + (uz + tz) * lz);
      slipLat += load * (ux * sx + uy * sy + uz * sz);
      squash = Math.max(squash, defl);
    }
    w.squash = squash;
    if (!count) {
      w.bx *= 0.9;
      w.by *= 0.9;
      tire.shift[0] *= 0.9;
      tire.shift[1] *= 0.9;
      w.slip = w.slipSpeed = 0;
      return;
    }
    // What each surface holds and how much it drags, for a tire that carries this much.
    const grips = this._grips || (this._grips = new Float64Array(SURFACES.length)), sinks = this._sinks || (this._sinks = new Float64Array(SURFACES.length));
    for (let k = 0; k < SURFACES.length; k++) {
      if (!on[k]) continue;
      const { grip, sink } = air.on[k], [hold_, drag] = loaded(air.on[k], total);
      grips[k] = grip * hold_;
      if (damp[k]) grips[k] *= 1 - ((1 - SURFACES[k].wet) * damp[k]) / on[k];
      sinks[k] = sink * drag;
      limit += grips[k] * on[k];
    }
    slipLong /= total;
    slipLat /= total;
    const slide = Math.hypot(slipLong, slipLat);
    const along = V[0] * e0[0] + V[1] * e0[1] + V[2] * e0[2], rolling = Math.abs(along);
    // Tread blocks shear like springs, then let go at the friction limit.
    const long = 0.014 * air.give, lat = 0.02 * air.give;
    const decay = Math.hypot(slipLong / long, slipLat / lat) + rolling / 0.17; // so a steady slide uses all the grip, whichever way it goes
    w.bx = (w.bx - (dt * slipLong) / long) / (1 + dt * decay);
    w.by = (w.by - (dt * slipLat) / lat) / (1 + dt * decay);
    tire.shift[0] = clamp(w.bx, -1, 1) * long;
    tire.shift[1] = clamp(w.by, -1, 1) * lat;
    tire.middle = middle / total;
    let fx = limit * w.bx - 3600 * slipLong * Math.min(1, total / 4000);
    let fy = limit * w.by - 3600 * slipLat * Math.min(1, total / 4000);
    const f = Math.hypot(fx, fy);
    if (f > limit) {
      fx *= limit / f;
      fy *= limit / f;
    }
    // Each patch of tread takes its share of the friction, by what it stands on.
    fx /= limit;
    fy /= limit;
    // Soft ground piles up ahead of the tire and pushes back on the hub. It takes no grip.
    const plough = clamp(along / 0.3, -1, 1);
    let px = 0, py = 0, pz = 0;
    for (let i = 0; i < count; i++) {
      const h = hits[i], N = h[3], mu = grips[h[13]], back = sinks[h[13]] * plough;
      const gx = N * (h[4] + mu * (fx * h[7] + fy * h[10]));
      const gy = N * (h[5] + mu * (fx * h[8] + fy * h[11]));
      const gz = N * (h[6] + mu * (fx * h[9] + fy * h[12]));
      F[0] += gx - N * back * h[7]; F[1] += gy - N * back * h[8]; F[2] += gz - N * back * h[9];
      hold[0] += N * h[4]; hold[1] += N * h[5]; hold[2] += N * h[6];
      grab[0] += gx; grab[1] += gy; grab[2] += gz;
      M[0] += h[1] * gz - h[2] * gy;
      M[1] += h[2] * gx - h[0] * gz;
      M[2] += h[0] * gy - h[1] * gx;
      px += N * h[0]; py += N * h[1]; pz += N * h[2];
    }
    for (let k = 0; k < 3; k++) grab[k] -= hold[k];
    w.load = total;
    w.slip = f >= limit ? 1 : f / limit;
    w.slipSpeed = slide;
    w.contact[0] = C[0] + px / total;
    w.contact[1] = C[1] + py / total;
    w.contact[2] = C[2] + pz / total;
  }

  /** Turn engine, brakes and differentials into new wheel speeds. Returns torque on each hub. */
  _driveline(ground, dt) {
    const c = this.controls, p = this.p;
    const I = p.wheelInertia;
    const mean = this._meanSpin();
    const top = this._topSpin();
    const stall = this.stallTorque;
    const dir = c.reverse ? -1 : 1;
    const turning = mean * dir;
    let torque = 0;
    if (c.throttle > 0.01) {
      const ceiling = c.reverse ? top * 0.45 : top;
      torque = dir * c.throttle * Math.min(stall, 88000 / Math.max(1, Math.abs(mean)));
      torque *= clamp((ceiling - turning) / (ceiling * 0.18), -0.4, 1);
    } else {
      torque = -clamp(mean / 1.2, -1, 1) * (this.lowRange ? 1500 : 420); // engine braking
    }
    if (!this.powered) torque = 0;
    this.engine = torque;
    const before = this.wheels.map((w) => w.spin);
    const next = this.wheels.map((w, i) => {
      const drag = this.air.drag * w.load * w.radius * clamp(w.spin / 0.4, -1, 1);
      return w.spin + ((ground[i] + torque / 4 - drag) / I) * dt;
    });
    // Brakes can only slow a wheel, never turn it.
    const pedal = Math.max(c.brake, c.hold ? 0.65 : 0);
    const brake = (i) => {
      const most = ((pedal * (i < 2 ? 3300 : 2500)) / I) * dt;
      next[i] -= clamp(next[i], -most, most);
    };
    // Transfer case ties front to rear; lockers tie left to right.
    const couple = () => {
      const f = (next[0] + next[1]) / 2, r = (next[2] + next[3]) / 2;
      const d = (f - r) / 2;
      next[0] -= d; next[1] -= d; next[2] += d; next[3] += d;
      if (this.lockers) {
        next[0] = next[1] = (next[0] + next[1]) / 2;
        next[2] = next[3] = (next[2] + next[3]) / 2;
      }
    };
    couple();
    if (pedal > 0) for (let i = 0; i < 4; i++) brake(i);
    this.wheels.forEach((w, i) => {
      w.spin = next[i];
      w.hub = (I * (next[i] - before[i])) / dt - ground[i];
      w.angle += w.spin * dt;
    });
  }

  step(dt) {
    const p = this.p;
    const M = this._M, Q = this._Q;
    const R = this.R;
    M.fill(0);
    Q.fill(0);
    this._steerGeometry(dt);
    const vb = mulT(R, this.v);
    const w = this.w;
    const g = mulT(R, [0, -G, 0]);

    // Body.
    M[0] = M[11] = M[22] = this.bodyMass;
    for (let i = 0; i < 3; i++) {
      M[(3 + i) * 11] = this.bodyInertia[i];
      Q[i] += this.bodyMass * g[i];
    }
    const Iw = this.bodyInertia.map((I, k) => I * w[k]);
    const gyro = cross(w, Iw);
    for (let i = 0; i < 3; i++) Q[3 + i] -= gyro[i];

    const force = (point, F, moment, axle, ai, about) => {
      // Generalised force of a body-frame force and moment. With an axle, `about` is its lever.
      Q[0] += F[0]; Q[1] += F[1]; Q[2] += F[2];
      const t = cross(point, F);
      Q[3] += t[0] + moment[0]; Q[4] += t[1] + moment[1]; Q[5] += t[2] + moment[2];
      if (axle) {
        const m = add(cross(about, F), moment);
        Q[6 + ai * 2] += dot(F, axle.dPh) + dot(m, axle.dRh);
        Q[7 + ai * 2] += dot(F, axle.dPr) + dot(m, axle.dRr);
      }
    };

    // Axles: inertia, weight, springs and shocks.
    this.axles.forEach((axle, ai) => {
      const m = axle.mass, I = p.axleInertia;
      const r = sub(axle.pos, this.com);
      const ih = 6 + ai * 2, ir = ih + 1;
      const r2 = dot(r, r);
      for (let i = 0; i < 3; i++) {
        M[i * 11] += m;
        M[(3 + i) * 11] += m * r2 + I[i];
        for (let j = 0; j < 3; j++) M[(3 + i) * 10 + 3 + j] -= m * r[i] * r[j];
      }
      // -m [r]x block: velocity of the axle is v + w x r.
      M[4] += m * r[2]; M[5] -= m * r[1]; M[13] -= m * r[2]; M[15] += m * r[0]; M[23] += m * r[1]; M[24] -= m * r[0];
      const cols = [[ih, axle.dPh, axle.dRh], [ir, axle.dPr, axle.dRr]];
      for (const [c, dP, dR] of cols) {
        const rp = cross(r, dP);
        for (let i = 0; i < 3; i++) {
          M[i * 10 + c] += m * dP[i];
          M[(3 + i) * 10 + c] += m * rp[i] + I[i] * dR[i];
        }
      }
      const pair = (a, b) => m * dot(a[1], b[1]) + I[0] * a[2][0] * b[2][0] + I[1] * a[2][1] * b[2][1] + I[2] * a[2][2] * b[2][2];
      M[ih * 11] += pair(cols[0], cols[0]);
      M[ir * 11] += pair(cols[1], cols[1]);
      M[ih * 10 + ir] += pair(cols[0], cols[1]);

      const rel = add(scale(axle.dPh, axle.vh), scale(axle.dPr, axle.vroll));
      const bias = add(cross(w, cross(w, r)), scale(cross(w, rel), 2));
      force(r, scale(sub(g, bias), m), [0, 0, 0], axle, ai, [0, 0, 0]);

      const push = (r0, upper, f) => {
        // f pushes the axle end away from the frame end.
        const lever = mul(axle.R, r0);
        const d = sub(add(axle.pos, lever), upper);
        const e = scale(d, 1 / length(d));
        const m1 = cross(lever, e);
        Q[ih] += f * (dot(e, axle.dPh) + dot(m1, axle.dRh));
        Q[ir] += f * (dot(e, axle.dPr) + dot(m1, axle.dRr));
      };
      const speedOf = (r0, upper) => {
        const lever = mul(axle.R, r0);
        const d = sub(add(axle.pos, lever), upper);
        const len = length(d);
        const e = scale(d, 1 / len);
        const m1 = cross(lever, e);
        const rate = (dot(e, axle.dPh) + dot(m1, axle.dRh)) * axle.vh + (dot(e, axle.dPr) + dot(m1, axle.dRr)) * axle.vroll;
        return [len, -rate];
      };
      for (const c of axle.coils) {
        const [len, rate] = speedOf(c.r0, c.upper);
        c.compression = c.len - len;
        const stop = c.foam;
        c.squeeze = Math.max(0, c.compression - stop.gap);
        push(c.r0, c.upper, spring(c.compression + this.setup.lift, axle.coil, p.coil) + foam(c.squeeze, rate, stop));
      }
      for (const s of axle.shocks) {
        const [len, rate] = speedOf(s.r0, s.upper);
        s.compression = s.len - len;
        let f = shock(rate, this.setup.shocks);
        const over = s.compression - (s.travel[1] - 0.004);
        const under = s.travel[0] + 0.008 - s.compression;
        if (over > 0) f += p.bumpRate * over * (1 + over * 30) + 6000 * Math.max(0, rate);
        if (under > 0) f -= p.bumpRate * under * (1 + under * 30) + 6000 * Math.max(0, -rate);
        s.load = f;
        push(s.r0, s.upper, f);
      }
    });

    // Tires.
    const ground = this._ground || (this._ground = [0, 0, 0, 0]);
    const poses = this._poses || (this._poses = []);
    this.wheels.forEach((wheel, i) => {
      const axle = wheel.axle;
      const pose = this.wheelPose(wheel);
      const lever = sub(pose.centre, axle.pos);
      const r = sub(pose.centre, this.com);
      const spinRate = add(w, add(scale(axle.dRh, axle.vh), scale(axle.dRr, axle.vroll)));
      const vel = add(add(vb, cross(w, r)), add(
        scale(add(axle.dPh, cross(axle.dRh, lever)), axle.vh),
        scale(add(axle.dPr, cross(axle.dRr, lever)), axle.vroll)));
      const C = add(this.pos, mul(R, r));
      wheel.centre = C;
      wheel.velocity = mul(R, vel);
      const a = mul(R, pose.axis);
      this._tire(wheel, C, a, wheel.velocity, mul(R, spinRate), dt);
      ground[i] = dot(wheel.M, a);
      poses[i] = { lever, r, axis: pose.axis };
    });
    this._driveline(ground, dt);
    this.wheels.forEach((wheel, i) => {
      const { lever, r, axis } = poses[i];
      const F = mulT(R, wheel.F);
      const m = mulT(R, wheel.M);
      // The hub bearing passes everything but spin; the brakes and diff hand back `hub`.
      const spin = dot(m, axis) + wheel.hub;
      force(r, F, sub(m, scale(axis, spin)), wheel.axle, wheel.front ? 0 : 1, lever);
      if (wheel.water[1]) force(r, mulT(R, wheel.water), [0, 0, 0], wheel.axle, wheel.front ? 0 : 1, lever);
      wheel.water.fill(0);
    });

    // Belly, bumpers and roof touching the ground.
    this.impact *= 0.985;
    const scrape = (point, vel, apply, k) => {
      const P = add(this.pos, mul(R, point));
      const depth = this.world.heightAt(P[0], P[2]) - P[1];
      if (depth <= 0) return;
      const n = this.world.normalAt(P[0], P[2]);
      const vw = mul(R, vel);
      const vn = dot(vw, n);
      const N = Math.max(0, k * Math.min(depth, 0.25) * n[1] - k * 0.03 * vn);
      const vt = sub(vw, scale(n, vn));
      const s = length(vt);
      const F = add(scale(n, N), scale(vt, (-0.45 * N) / (s + 0.08)));
      this.impact = Math.max(this.impact, N);
      apply(mulT(R, F));
    };
    for (const h of this.hull) scrape(h, add(vb, cross(w, h)), (F) => force(h, F, [0, 0, 0]), 110000);
    this.axles.forEach((axle, ai) => {
      for (const r0 of axle.housing) {
        const lever = mul(axle.R, r0);
        const r = sub(add(axle.pos, lever), this.com);
        const vel = add(add(vb, cross(w, r)), add(
          scale(add(axle.dPh, cross(axle.dRh, lever)), axle.vh),
          scale(add(axle.dPr, cross(axle.dRr, lever)), axle.vroll)));
        scrape(r, vel, (F) => force(r, F, [0, 0, 0], axle, ai, lever), 160000);
      }
    });

    // Things that bump into the Jeep, and a little drag.
    for (const { point, force: F } of this.external) force(mulT(R, sub(point, this.pos)), mulT(R, F), [0, 0, 0]);
    this.external.length = 0;
    const drag = 1.1 * length(vb);
    for (let i = 0; i < 3; i++) Q[i] -= drag * vb[i];

    for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) M[j * 10 + i] = M[i * 10 + j];
    solveSPD(M, 10, Q, 1);

    // Integrate.
    const acc = mul(R, [Q[0], Q[1], Q[2]]);
    for (let i = 0; i < 3; i++) {
      this.v[i] += acc[i] * dt;
      this.w[i] += Q[3 + i] * dt;
      this.pos[i] += this.v[i] * dt;
    }
    this.acceleration = [Q[0], Q[1], Q[2]];
    this.axles.forEach((axle, ai) => {
      axle.vh += Q[6 + ai * 2] * dt;
      axle.vroll += Q[7 + ai * 2] * dt;
      axle.solve(axle.h + axle.vh * dt, axle.roll + axle.vroll * dt);
    });
    const [x, y, z, s] = this.q;
    const [wx, wy, wz] = this.w;
    const h = dt / 2;
    const q = [
      x + h * (s * wx + y * wz - z * wy),
      y + h * (s * wy + z * wx - x * wz),
      z + h * (s * wz + x * wy - y * wx),
      s - h * (x * wx + y * wy + z * wz),
    ];
    const n = 1 / Math.hypot(...q);
    this.q = q.map((c) => c * n);
    this._updateRotation();
    this.time += dt;
  }
}

function qmul(a, b) {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}
