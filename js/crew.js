// The film crew of the Cinematic view. It films whoever is driving and cuts by itself between cameras beside the trail,
// close-ups of a wheel and shots from the air.
//
// While one shot runs, the next one is scouted: spots are tried out along the way the Jeep is about to go, one a frame,
// so that a phone doesn't stutter. A spot is only used if the camera there stands clear of the ground, rocks and plants
// and has the Jeep in sight for as long as the shot lasts. A shot ends early when it goes wrong: the Jeep went another
// way, something came between them, or it is about to run the camera over.
//
// Metres and seconds. "Model" points are in the Jeep's own frame: the front axle is at x 0, it drives toward -X, and
// its left side is +Z.
import * as THREE from 'three';
import { noise2 } from './terrain.js';

const V = THREE.Vector3;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const ease = (dt, seconds) => 1 - Math.exp(-dt / seconds);
const UP = new V(0, 1, 0);

const MIDDLE = [1.3, 0.95, 0]; // the point most shots look at
const BOX = { min: new V(-0.8, 0.1, -1.05), max: new V(3.5, 2, 1.05) }; // the Jeep with its bumpers and spare tire
const SEEN = [[-0.6, 0.95, 0], [1.3, 1.85, 0], [1.3, 0.95, 0], [3.1, 1.1, 0], [0, 0.35, 0], [2.5, 0.35, 0]]; // what has to be in sight: grille, roof, middle, tail, axles
const SCOUT = 1.9; // how long before a cut the search for the next shot begins
const ENOUGH = 10; // good spots to choose from before the search stops
const STEPS = [0, 0.15, 0.3, 0.45, 0.6, 0.8, 1]; // moments of a shot that are tried out beforehand

/** The Jeep at some moment: where its parts are, which way it faces. Either the real one, or where it is expected to be. */
class Pose {
  constructor() {
    this.matrix = new THREE.Matrix4();
    this.middle = new V();
    this.forward = new V(-1, 0, 0); // level
    this.left = new V(0, 0, 1);
  }

  from(matrix) {
    this.matrix.copy(matrix);
    const e = matrix.elements, l = Math.hypot(e[0], e[2]);
    // Standing on its nose or tail it has no heading; keep the last one.
    if (l > 0.3) this.forward.set(-e[0] / l, 0, -e[2] / l);
    this.left.set(this.forward.z, 0, -this.forward.x);
    this.middle.set(...MIDDLE).applyMatrix4(matrix);
    return this;
  }

  point([x, y, z], out) {
    return out.set(x, y, z).applyMatrix4(this.matrix);
  }
}

/**
 * The kinds of shot. Each makes up one from what lies ahead, or returns null if there is no place for it.
 * `place` and `aim` give the camera and what it looks at, for a pose and a time since the start; `wide` and `tall` are
 * the metres that have to fit in the picture there, and `lens` the narrowest and widest angle for that.
 * `watch` is the point of the Jeep that has to stay in sight, where that isn't most of it.
 */
const KINDS = {
  /** On a tripod beside the trail, low, turning with the Jeep and zooming as it comes and goes. */
  trail(crew, r) {
    const { hand, reach, run } = crew;
    // Whoever is steering wants to see where they are going, so the camera stands beside the Jeep or behind it.
    const far = !hand && crew.search.mood < 0.32;
    const on = crew.ahead(hand ? -1 + 4 * r() : far ? 11 + 12 * r() : 2.5 + (0.25 + 0.6 * r()) * run);
    const side = r() < 0.5 ? -1 : 1, off = (far ? 2.2 + 4 * r() : 2.7 + 4.3 * r() ** 1.4) * reach;
    const x = on.x + on.left.x * side * off, z = on.z + on.left.z * side * off, ground = crew.top(x, z, 0.3), level = crew.rough(on.x, on.z);
    // Up on a wall or down a drop it isn't beside the trail any more.
    if (ground > level + 3.5 || ground < level - 2) return null;
    const high = 0.3 + 0.9 * r() ** 1.5, stand = new V(x, Math.max(ground + high, level - 0.3), z), margin = 1.3 + 0.75 * r();
    // Some of them creep along on a slider, or rise a little.
    const creep = crew.still || r() < 0.4 ? 0 : (r() - 0.5) * 0.5, rise = crew.still || r() < 0.6 ? 0 : 0.16 * r();
    return {
      seconds: far ? 5 + 2 * r() : 5.5 + 3 * r(), shake: 1, lens: [13, 78], margin, tripod: true,
      place: (pose, t, out) => out.copy(stand).addScaledVector(on.forward, creep * t).setY(stand.y + rise * t),
      aim: (pose, t, out) => out.copy(pose.middle).addScaledVector(pose.forward, 0.35),
    };
  },

  /** Clamped to the frame of the Jeep, close to one wheel. */
  wheel(crew, r) {
    const { hand, reach } = crew, side = r() < 0.5 ? -1 : 1, look = r(), wide = 0.4 * (reach - 1);
    // Beside the wheel looking ahead, beside it looking back, or low in front of the axle. Only the first when steering.
    const shots = [
      [[1.75, 0.8, 1.72 + wide], [-0.15, 0.5, 0.75]],
      [[4.1, 0.85, 1.75 + wide], [1.9, 0.5, 0.75]],
      [[-1.7, 0.62, 1.95 + wide], [0.15, 0.5, 0.7]],
      [[1.15, 0.5, 2 + wide], [2.5, 0.48, 0.8]],
      [[-1.95 - wide, 0.5, 0.75], [0.1, 0.52, 0.2]],
    ];
    const [mount, hub] = shots[Math.floor(look * (hand ? 2 : shots.length))].map(([x, y, z]) => [x, y, z * side]);
    return {
      seconds: 3.6 + 1.8 * r(), lens: [30, 80], margin: 1.55, wide: 1.2, tall: 1.05, watch: [hub], ride: true,
      place: (pose, t, out) => pose.point(mount, out), aim: (pose, t, out) => pose.point(hub, out),
    };
  },

  /** From the air: circling slowly, or passing over. */
  high(crew, r) {
    const { hand, reach, still } = crew, start = crew.ghosts[0], back = Math.atan2(-start.forward.z, -start.forward.x);
    const from = back + (hand ? (r() - 0.5) * 1.5 : (r() - 0.5) * 2 * Math.PI), turn = still ? 0 : (r() < 0.5 ? -1 : 1) * (0.05 + 0.09 * r());
    const up = 0.32 + 0.66 * r() ** 1.4, far = (8 + 7 * r()) * reach, closing = still ? 0 : (r() - 0.5) * 0.7, dip = still ? 0 : (r() - 0.5) * 0.05;
    return {
      seconds: 6 + 3 * r(), lens: [28, 66], margin: 2.1 + 1.5 * r(), glide: true,
      place: (pose, t, out) => {
        const a = from + turn * t, b = clamp(up + dip * t, 0.3, 1.3), d = far + closing * t;
        return out.set(Math.cos(a) * Math.cos(b), Math.sin(b), Math.sin(a) * Math.cos(b)).multiplyScalar(d).add(pose.middle);
      },
      aim: (pose, t, out) => out.copy(pose.middle).addScaledVector(pose.forward, hand ? 1.4 : 0.6),
    };
  },
};
/** How often each kind comes up. The longer it has been, the more likely it gets. */
const SHARE = { trail: 0.48, wheel: 0.27, high: 0.25 };

export class Crew {
  /**
   * `plants(x, z, reach)` lists the bushes and trees round a place, `grass(x, z, r)` is how high the grass at a spot reaches, `light` has the direction of the sun or moon and how dark it is,
   * and `route` is the driver, which knows the trail. `random` can be swapped for one that repeats, for tests.
   */
  constructor(terrain, { plants = () => [], grass = () => -Infinity, light = null, route = null, random = Math.random } = {}) {
    Object.assign(this, { terrain, plants, grass, light, route, random });
    this.pose = new Pose();
    this.steady = new Pose(); // the same without the bumps, for shots from the air
    this.ghosts = STEPS.map(() => new Pose());
    this.position = new V();
    this.target = new V();
    this.up = new V(0, 1, 0);
    this.fov = 42;
    this.still = false; // no moving cameras, for people who asked for less motion
    this.things = [];
    this.count = 0; // shots so far, and which one was the last of its kind
    this.filmed = {};
    this._a = new V();
    this._b = new V();
    this._c = new V();
    this._inverse = new THREE.Matrix4();
    this.restart();
  }

  /** Begin again with a new shot, on the next frame. */
  restart() {
    this.shot = this.next = null;
  }

  /** Where the next shot begins, once that is known, so the ground there can be got ready. */
  get upcoming() {
    return this.next?.begins ?? null;
  }

  // ---------------------------------------------------------------- the way ahead

  /** Quick height of the ground, for looking along many lines. */
  rough(x, z) {
    return this.terrain.rough(x, z);
  }

  /** The highest ground within `r` of a spot, as drawn. */
  top(x, z, r) {
    const T = this.terrain, at = (a, b) => (T.steep ? T.shape(a, b) : T.top(a, b)), s = r * 0.7;
    return Math.max(at(x, z), at(x + r, z), at(x - r, z), at(x, z + r), at(x, z - r), at(x + s, z + s), at(x - s, z + s), at(x + s, z - s), at(x - s, z - s));
  }

  /** Work out where the Jeep is likely to go: along the trail if it is on it, otherwise the way it is steering. */
  _lookAhead(ride) {
    const { route } = this, { middle, forward } = this.pose, back = ride.speed < -0.25;
    this.way = null;
    if (route && !back) {
      const i = (route.index = route.nearest(middle.x, middle.z)), here = route.spot(i);
      const off = Math.hypot(here.x - middle.x, here.z - middle.z), along = -Math.cos(here.heading) * forward.x + Math.sin(here.heading) * forward.z;
      if (off < (ride.auto ? 6 : 3.5) && along > 0.6) this.way = { i, x: middle.x - here.x, z: middle.z - here.z };
    }
    this.bend = back ? 0 : Math.tan(ride.steer ?? 0) / 2.5;
    this.sense = back ? -1 : 1;
  }

  /** The spot this many metres ahead of where the next shot begins, and which way the Jeep faces there. */
  ahead(metres) {
    return this._along(this.lead + metres);
  }

  _along(metres) {
    const { way, route } = this, { middle, forward } = this.pose;
    let x, z, f;
    if (way) {
      const { x: px, z: pz, heading } = route.spot(way.i + Math.round(metres / route.step)), k = Math.max(0, 1 - Math.abs(metres) / 8);
      // It is not exactly on the line now, and drifts back to it.
      x = px + way.x * k;
      z = pz + way.z * k;
      f = new V(-Math.cos(heading), 0, Math.sin(heading));
    } else {
      // A steady turn to the left (+) or right.
      const s = metres * this.sense, turn = clamp(this.bend * s, -2, 2), a = turn / 2, c = Math.cos(a), n = Math.sin(a), chord = Math.abs(a) < 1e-3 ? s : (s * Math.sin(a)) / a;
      x = middle.x + (forward.x * c + forward.z * n) * chord;
      z = middle.z + (forward.z * c - forward.x * n) * chord;
      const c2 = Math.cos(turn), n2 = Math.sin(turn);
      f = new V(forward.x * c2 + forward.z * n2, 0, forward.z * c2 - forward.x * n2);
    }
    return { x, z, forward: f, left: new V(f.z, 0, -f.x) };
  }

  /** The Jeep as it should be this many metres on, standing on the ground there. */
  _expect(ghost, metres) {
    const { x, z, forward: f, left: l } = this._along(metres), h = (s) => this.rough(x + f.x * s, z + f.z * s), front = h(1.25), rear = h(-1.25);
    const slope = (front - rear) / 2.5, k = 1 / Math.hypot(1, slope);
    // Columns: tail, up, left. The middle of the wheelbase stands on the spot.
    const tail = this._a.set(-f.x * k, -slope * k, -f.z * k), up = this._b.crossVectors(l, tail).normalize();
    ghost.matrix.makeBasis(tail, up, l).setPosition(x - tail.x * 1.25, (front + rear) / 2 - tail.y * 1.25, z - tail.z * 1.25);
    ghost.forward.copy(f);
    ghost.left.copy(l);
    ghost.middle.set(...MIDDLE).applyMatrix4(ghost.matrix);
  }

  // ---------------------------------------------------------------- scouting

  /** Start looking for a shot that begins `lead` metres from here. */
  _scout(ride, seconds) {
    this._lookAhead(ride);
    const pace = Math.abs(ride.speed), goes = ride.auto ? Math.max(pace, 1.3) : pace;
    this.hand = !ride.auto;
    this.lead = pace * seconds;
    this.run = Math.max(3, goes * 6.5);
    STEPS.forEach((s, i) => this._expect(this.ghosts[i], this.lead + goes * 6.5 * s));
    const { middle } = this.ghosts[3];
    this.things = [...this.plants(middle.x, middle.z, 24 + this.run / 2), ...(this.terrain.boulders?.(middle.x, middle.z, 24 + this.run / 2) ?? [])];
    // `mood` settles which variety of that kind it will be.
    this.search = { kind: this._kind(), mood: this.random(), tries: 0, good: 0, best: null, score: -1e9 };
  }

  /** What to film next: never the same kind twice, and a wheel sooner where there is something for it to climb. */
  _kind(not = null) {
    const last = this.shot?.kind;
    let sum = 0;
    const list = Object.keys(KINDS).filter((k) => k !== not).map((k) => {
      let w = k === last ? 0 : SHARE[k] * (this.count - (this.filmed[k] ?? this.count - 2)) ** 1.5;
      if (k === 'wheel') w *= clamp(0.4 + this._broken() * 7, 0.4, 2.4);
      if (!last && k === 'trail') w *= 6; // open with the Jeep in its place
      return [k, (sum += w)];
    });
    const at = this.random() * sum;
    return list.find(([, w]) => at < w)?.[0] ?? 'high';
  }

  /** How rough the ground is under the wheels in the next few metres. */
  _broken() {
    let worst = 0;
    for (let s = -1; s < 6; s += 0.5) {
      const p = this._along(this.lead + s);
      for (const side of [-0.87, 0.87]) {
        const h = (k) => this.terrain.heightAt(p.x + p.left.x * side + p.forward.x * k, p.z + p.left.z * side + p.forward.z * k);
        worst = Math.max(worst, Math.abs(h(0) - (h(-0.5) + h(0.5)) / 2));
      }
    }
    return worst;
  }

  /** Try out one more spot. */
  _try() {
    const { search } = this;
    // Nowhere to put this kind: ask for another. From the air there is always something.
    if (!search.good && search.tries % 7 === 6) search.mood = this.random();
    if (!search.good && ++search.tries > 26) Object.assign(search, { kind: search.kind === 'high' ? 'trail' : 'high', mood: 1, tries: 0 });
    const shot = KINDS[search.kind](this, this.random);
    if (!shot) return;
    shot.kind = search.kind;
    const score = this._judge(shot);
    if (score === null) return;
    search.good++;
    if (score > search.score) Object.assign(search, { best: shot, score });
  }

  /** How good a shot would be, or null if it doesn't work. */
  _judge(shot) {
    const { ghosts, _a: eye, _b: aim } = this, watch = shot.watch ?? SEEN;
    let seen = 0, way = 0;
    for (let i = 0; i < STEPS.length; i++) {
      const pose = ghosts[i], t = STEPS[i] * shot.seconds;
      shot.place(pose, t, eye);
      shot.aim(pose, t, aim);
      // Room for the camera itself.
      const room = eye.y - this.top(eye.x, eye.z, shot.glide ? 1 : 0.25);
      if (room < (shot.glide ? 1.5 : shot.ride ? -0.15 : 0.18) || this._inside(eye, shot.glide ? 0.8 : 0.35)) return null;
      if (shot.tripod && (this._gap(pose, eye) < 0.9 || (i === 0 && this.grass(eye.x, eye.z, 0.5) > eye.y - 0.12))) return null;
      const share = this._sees(eye, pose, watch);
      if (i === 0 && share < 0.7) return null;
      if (i < STEPS.length - 2 && share < 0.5) return null;
      seen += share / STEPS.length;
      const dx = aim.x - eye.x, dz = aim.z - eye.z;
      way += (dx * pose.forward.x + dz * pose.forward.z) / Math.hypot(dx, dz, 1e-6) / STEPS.length;
      if (i === 0) {
        if (this.hand && way * STEPS.length < -0.2) return null;
        shot.begins = eye.clone();
        shot.points = Math.atan2(dz, dx);
        shot.side = Math.sign((eye.x - pose.middle.x) * pose.left.x + (eye.z - pose.middle.z) * pose.left.z);
        shot.off = eye.distanceTo(pose.middle);
      }
    }
    if (seen < 0.75) return null;
    shot.way = way;
    let score = 1.5 * seen + 0.35 * this.random();
    if (this.hand) score += 0.5 * way;
    // Rather the sunny side of the Jeep. By moonlight the other one is black, so that is only for when nothing else works.
    if (this.light) {
      const { direction: d, dark } = this.light, { middle } = ghosts[2], dx = shot.begins.x - middle.x, dz = shot.begins.z - middle.z;
      const lit = (dx * d.x + dz * d.z) / Math.max(0.01, Math.hypot(d.x, d.z) * Math.hypot(dx, dz));
      if (dark > 0.5 && lit < 0.1 && this.search.tries < 20) return null;
      score += ((shot.watch ? 0.5 : 0.3) + 0.8 * dark) * lit;
    }
    const { shot: now } = this;
    if (now) {
      // A cut to nearly the same picture looks like a mistake, and one across the trail turns the Jeep round.
      const turned = Math.abs(wrap(shot.points - this.points)), nearer = Math.abs(Math.log(shot.off / this.off));
      if (turned < 0.55 && nearer < 0.5) score -= 1;
      if (shot.side === now.side) score += 0.15;
    }
    return score;
  }

  /** Whether a spot is within `room` of a plant or a loose rock. */
  _inside(p, room) {
    return this.things.some((o) => Math.abs(p.y - o.y) < o.h + room && Math.hypot(p.x - o.x, p.z - o.z) < o.r + room);
  }

  /** The share of these points of the Jeep that can be seen from here. */
  _sees(eye, pose, points) {
    let n = 0;
    for (const p of points) if (this._clear(eye, pose.point(p, this._c))) n++;
    return n / points.length;
  }

  /** Nothing between two points, up to a wheel's width short of the second. */
  _clear(a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z, d = Math.hypot(dx, dy, dz), end = 1 - 0.9 / Math.max(d, 1), n = Math.ceil((d * end) / 0.45);
    for (let i = 1; i <= n; i++) {
      const k = (end * i) / n;
      if (this.rough(a.x + dx * k, a.z + dz * k) > a.y + dy * k - 0.04) return false;
    }
    for (const o of this.things) {
      // Closest point of the line to the middle of the thing, with its height scaled to its width.
      const s = o.r / o.h, ox = o.x - a.x, oy = (o.y - a.y) * s, oz = o.z - a.z, ey = dy * s;
      const k = clamp((ox * dx + oy * ey + oz * dz) / (dx * dx + ey * ey + dz * dz), 0, end);
      if ((ox - dx * k) ** 2 + (oy - ey * k) ** 2 + (oz - dz * k) ** 2 < (o.r * 0.8) ** 2) return false;
    }
    return true;
  }

  /** Metres between a point and the outside of the Jeep. */
  _gap(pose, p) {
    const q = this._c.copy(p).applyMatrix4(this._inverse.copy(pose.matrix).invert());
    return Math.hypot(Math.max(BOX.min.x - q.x, 0, q.x - BOX.max.x), Math.max(BOX.min.y - q.y, 0, q.y - BOX.max.y), Math.max(BOX.min.z - q.z, 0, q.z - BOX.max.z));
  }

  /** Whatever happens, there is a view: from above, as steeply as it takes to see the Jeep. */
  _spare() {
    const start = this.ghosts[0];
    let shot;
    for (let up = 0.5; up < 1.5; up += 0.12) {
      shot = {
        kind: 'high', seconds: 4, lens: [24, 62], margin: 2.2, glide: true, side: 0, way: 1,
        place: (pose, t, out) => out.copy(pose.forward).multiplyScalar(-Math.cos(up) * 9).setY(Math.sin(up) * 9).add(pose.middle),
        aim: (pose, t, out) => out.copy(pose.middle),
      };
      shot.begins = shot.place(start, 0, new V());
      if (shot.begins.y > this.top(shot.begins.x, shot.begins.z, 1) + 1 && this._sees(shot.begins, start, SEEN) > 0.9) break;
    }
    return shot;
  }

  // ---------------------------------------------------------------- filming

  /** Find something to film right now. */
  _now(ride) {
    this._scout(ride, 0);
    for (let i = 0; i < 90 && this.search.good < 4; i++) this._try();
    return this.search.best ?? this._spare();
  }

  _cut(shot, ride) {
    this.shot = shot;
    this.next = this.search = null;
    this.time = this.aired = this.blind = this.lift = 0;
    this.fresh = true;
    this.filmed[shot.kind] = this.count++;
    this.hidden = 0;
    this.steady.from(this.pose.matrix);
    this.steady.middle.copy(this.pose.middle);
    shot.byHand = !ride.auto;
  }

  /**
   * One frame. `ride` says how the Jeep is driven: its speed, steering angle and whether that is auto drive. `frame` is the
   * picture: its width, height and how much of that height the controls leave free. Fills in position, target, up and fov, and
   * returns true if this is a cut.
   */
  film(dt, jeep, ride, frame) {
    const { pose, steady } = this;
    pose.from(jeep);
    this.reach = clamp(1 + (1.25 - frame.width / frame.height) * 0.5, 1, 1.5); // tall screens need more distance
    const moved = this.shot && this.last.distanceTo(pose.middle) > 4;
    (this.last ??= new V()).copy(pose.middle);
    if (moved) this.shot = null; // put down somewhere else
    if (!this.shot) this._cut(this._now(ride), ride);
    else if (dt > 0) this._direct(dt, ride);
    const { shot } = this, cut = this.fresh;
    this.fresh = false;
    if (!cut) this.time += dt;
    // Shots from the air ride out the bumps and take turns slowly.
    const f = steady.forward.lerp(pose.forward, ease(dt, 1.4)).setY(0).normalize();
    steady.left.set(f.z, 0, -f.x);
    steady.middle.x += (pose.middle.x - steady.middle.x) * ease(dt, 0.25);
    steady.middle.z += (pose.middle.z - steady.middle.z) * ease(dt, 0.25);
    steady.middle.y += (pose.middle.y - steady.middle.y) * ease(dt, 0.6);
    steady.matrix.copy(pose.matrix);
    this._hold(dt, shot, shot.glide ? steady : pose, cut, frame);
    return cut;
  }

  /** Decide whether this shot goes on, and look for the next one in good time. */
  _direct(dt, ride) {
    const { shot, pose } = this, pace = Math.abs(ride.speed);
    if (shot.kind === 'yours') {
      // Someone is holding the camera. The crew has it back a moment after they let go.
      this.quiet += dt;
      if (this.quiet > 4.5) this._cut(this._now(ride), ride);
      return;
    }
    // Shots of a Jeep that stands still last longer.
    this.parked = pace < 0.15 ? (this.parked ?? 0) + dt : 0;
    this.aired += dt * (this.parked > 2 ? 0.4 : 1);
    let left = shot.seconds - this.aired;
    const off = this.position.distanceTo(pose.middle), old = this.time > 1.2;
    // Five times a second: is it still in sight?
    this.hidden += dt;
    if (this.hidden > 0.2) {
      this.blind = this._sees(this.position, pose, shot.watch ?? SEEN) < 0.4 ? this.blind + this.hidden : 0;
      this.hidden = 0;
    }
    if (shot.tripod && old && off > (ride.auto ? 13 : 9) * this.reach && this._leaving(ride)) left = Math.min(left, 0.6);
    if (this.blind > 0.35 || this.lift > 0.5) left = 0;
    // Somebody took the wheel, and the camera looks them in the face.
    if (!ride.auto && !shot.byHand && shot.way < -0.2 && old) left = Math.min(left, 0.3);
    this.off = off;
    this.points = Math.atan2(this.target.z - this.position.z, this.target.x - this.position.x);
    if (shot.tripod && this._gap(pose, this.position) < 0.55) return this._cut(this._now(ride), ride);
    if (left > SCOUT) return;
    if (this.search && this.hand !== !ride.auto) this.search = this.next = null; // they changed over
    if (!this.search && !this.next) this._scout(ride, Math.max(0, left));
    if (this.search && !this.next) {
      this._try();
      if (this.search.good >= ENOUGH || (left <= 0 && this.search.good)) this.next = this.search.best;
    }
    if (left > 0) return;
    // Wait a moment for the ground there to be drawn finely, unless this shot is already lost.
    if (this.next && (this.ready !== false || left < -0.8 || this.blind > 0.35)) this._cut(this._holds(this.next, ride) ? this.next : this._now(ride), ride);
    else if (left < -1.2 || this.blind > 0.6) this._cut(this._now(ride), ride);
  }

  /** Whether the Jeep is on its way out of the picture. */
  _leaving(ride) {
    const { pose, position } = this;
    return ((position.x - pose.middle.x) * pose.forward.x + (position.z - pose.middle.z) * pose.forward.z) * (ride.speed < 0 ? -1 : 1) < 0;
  }

  /** Whether a shot found a moment ago still works now that it is time for it. */
  _holds(shot, ride) {
    const { pose, _a: eye, _b: aim } = this;
    shot.place(pose, 0, eye);
    shot.aim(pose, 0, aim);
    const way = ((aim.x - eye.x) * pose.forward.x + (aim.z - eye.z) * pose.forward.z) / Math.hypot(aim.x - eye.x, aim.z - eye.z, 1e-6);
    return this._sees(eye, pose, shot.watch ?? SEEN) >= 0.5 && this._gap(pose, eye) > 0.4 && (ride.auto || way > -0.35);
  }

  /** Point the camera. */
  _hold(dt, shot, pose, cut, { width, height, free }) {
    const { position, target } = this, goal = this._a, aim = this._b, t = this.time;
    if (shot.kind === 'yours') this._yours(dt, shot, pose, goal, aim);
    else {
      shot.place(pose, t, goal);
      shot.aim(pose, t, aim);
    }
    // Up over whatever is under the camera, and gently down again.
    const need = shot.glide ? this.top(goal.x, goal.z, 0.8) + 0.8 - goal.y : (shot.ride ? this.terrain.top?.(goal.x, goal.z) ?? this.terrain.heightAt(goal.x, goal.z) : this.top(goal.x, goal.z, 0.15)) + 0.2 - goal.y;
    const lift = Math.max(0, need);
    this.lift = cut || lift > this.lift + 0.25 ? lift : this.lift + (lift - this.lift) * ease(dt, lift > this.lift ? 0.08 : 0.5);
    goal.y += Math.max(this.lift, need > 0 ? need - 0.1 : 0);
    position.copy(goal);
    // The operator follows a little late, but knows how fast it is going.
    if (cut) {
      target.copy(aim);
      (this.was ??= new V()).copy(aim);
    } else if (dt > 0) {
      const lag = shot.tripod ? 0.16 : shot.glide ? 0.12 : 0.05, speed = this._c.copy(aim).sub(this.was).divideScalar(dt);
      this.was.copy(aim);
      if (speed.length() > 12) speed.setScalar(0);
      (this.flow ??= new V()).lerp(speed, ease(dt, 0.2));
      target.lerp(aim.addScaledVector(this.flow, lag * 0.9), ease(dt, lag));
    }
    if (cut) (this.flow ??= new V()).setScalar(0);
    // Zoom so that the Jeep fills about the same share of the picture from any distance.
    const dx = target.x - position.x, dz = target.z - position.z, d = Math.max(0.5, position.distanceTo(target)), flat = Math.hypot(dx, dz) || 1;
    const along = Math.abs(dx * pose.forward.x + dz * pose.forward.z) / flat, wide = shot.wide ?? 4.3 * Math.sqrt(1 - Math.min(1, along) ** 2) + 2 * along, tall = shot.tall ?? 2;
    const need_ = shot.margin * Math.max((tall * height) / free, (wide * height) / width);
    const fov = shot.fov ?? clamp((Math.atan(need_ / 2 / d) * 360) / Math.PI, ...shot.lens);
    this.fov = cut ? fov : this.fov + (fov - this.fov) * ease(dt, 0.45);
    // A hand on the tripod, a drone in the wind.
    const sway = this.still || !shot.shake ? 0 : shot.shake * 0.0055 * d * Math.min(1, this.fov / 40);
    this.look = (this.look ??= new V()).copy(target);
    if (sway) this.look.add(aim.set(noise2(t * 0.7, this.count) * sway, noise2(t * 0.8 + 40, this.count) * sway * 0.7, noise2(t * 0.6 + 80, this.count) * sway));
    // Clamped to the body, the camera leans along with it, though not all the way.
    if (shot.ride) this.up.setFromMatrixColumn(pose.matrix, 1).lerp(UP, 0.55).normalize();
    else this.up.copy(UP);
  }

  // ---------------------------------------------------------------- someone else holds the camera

  /** Hand the camera over as it stands, to look around whatever is being filmed. */
  take() {
    this.quiet = 0;
    if (!this.shot || this.shot.kind === 'yours') return;
    const { position, target, pose } = this, local = target.clone().applyMatrix4(this._inverse.copy(pose.matrix).invert());
    local.clamp(BOX.min, BOX.max);
    const from = position.clone().sub(target), d = Math.max(0.8, from.length());
    this.shot = {
      kind: 'yours', way: 0, side: 0, seconds: 1e9, local, fov: this.fov, free: 1,
      yaw: Math.atan2(from.z, from.x), pitch: Math.asin(clamp(from.y / d, -1, 1)), far: d,
    };
    this.next = this.search = null;
  }

  turn(yaw, pitch) {
    this.take();
    const { shot } = this;
    if (!shot) return;
    shot.yaw += yaw;
    shot.pitch = clamp(shot.pitch + pitch, -0.4, 1.5);
  }

  zoom(factor) {
    this.take();
    if (this.shot) this.shot.far = clamp(this.shot.far * factor, 1.2, 32);
  }

  _yours(dt, shot, pose, goal, aim) {
    pose.point(shot.local.toArray(), aim);
    const c = Math.cos(shot.pitch), dir = this._c.set(Math.cos(shot.yaw) * c, Math.sin(shot.pitch), Math.sin(shot.yaw) * c);
    // Come closer when a wall is in the way.
    let free = 1;
    if (this.terrain.steep) {
      for (let k = 4; k <= 14; k++) {
        const s = (shot.far * k) / 14;
        if (this.rough(aim.x + dir.x * s, aim.z + dir.z * s) < aim.y + dir.y * s + 0.5 * (k / 14)) continue;
        free = Math.max(0.25, (k - 1) / 14);
        break;
      }
    }
    shot.free = free < shot.free ? free : shot.free + (free - shot.free) * ease(dt, 0.8);
    goal.copy(aim).addScaledVector(dir, shot.far * shot.free);
  }
}
