// The Forces view: arrows where the tires stand, the centre of gravity, and a card with the numbers.
import * as THREE from 'three';
import { balance, pull } from './balance.js';
import { SURFACES } from './surfaces.js';

const G = 9.81, DEG = 180 / Math.PI;
const SCALE = 1 / 8000; // metres of arrow for each newton: a corner of the parked Jeep gets about 0.6 m
const CLOSE = 12 / DEG; // from here on tipping over is worth a warning
const TONES = { good: 0x2fbf71, busy: 0xf2a71b, gone: 0xe5432d, line: 0xffffff, edge: 0x10181d };
const OVER = { nose: 'over the nose', tail: 'over the tail', left: 'to the left', right: 'to the right' };
const UP = new THREE.Vector3(0, 1, 0);

/** How hard a tire's grip is being used, from plenty left to sliding. */
const tone = (slip) => (slip > 0.97 ? 'gone' : slip > 0.7 ? 'busy' : 'good');

/** The surfaces that carry a fifth of a tire's load or more, the most loaded first. */
export function standsOn(wheel) {
  if (!wheel.load) return 'In the air';
  const names = SURFACES.map(({ name, wet }, i) => [name, wheel.on[i], wet < 1 && wheel.damp?.[i] > 0.4 * wheel.on[i]]).filter(([, load]) => load > 0.2 * wheel.load).sort((a, b) => b[1] - a[1]).map(([name, , wet]) => (wet ? `Wet ${name.toLowerCase()}` : name));
  return names.slice(0, 2).map((name, i) => (i ? name.toLowerCase() : name)).join(', ');
}

export class ForcesView {
  /** `card` is the element that holds the numbers. */
  constructor(card) {
    this.card = card;
    this.el = Object.fromEntries([...card.querySelectorAll('[data-f]')].map((e) => [e.dataset.f, e]));
    this.corners = [...card.querySelectorAll('[data-wheel]')].map((e) => ({ kilos: e.querySelector('b'), bar: e.querySelector('i'), used: e.querySelector('span'), on: e.querySelector('small') }));
    this.tires = [...card.querySelectorAll('[data-tire]')];
    this.shown = new Map();
    this.on = false;
    this.object = new THREE.Group();
    this.object.visible = false;
    // Drawn over everything, each with a dark edge so it shows on yellow paint and pale sand alike.
    const plain = (color, more) => new THREE.MeshBasicMaterial({ color, depthTest: false, depthWrite: false, transparent: true, toneMapped: false, fog: false, ...more });
    const many = (geometry, material, count, order) => {
      const mesh = new THREE.InstancedMesh(geometry, material, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.renderOrder = order;
      this.object.add(mesh);
      return mesh;
    };
    const rod = new THREE.CylinderGeometry(1, 1, 1, 12).translate(0, 0.5, 0), tip = new THREE.ConeGeometry(1, 1, 16).translate(0, 0.5, 0);
    this.rods = [many(rod, plain(TONES.edge), 13, 900), many(rod, plain(0xffffff), 13, 901)];
    this.tips = [many(tip, plain(TONES.edge), 8, 900), many(tip, plain(0xffffff), 8, 901)];
    // The quartered ball that marks a centre of gravity on drawings.
    const c = Object.assign(document.createElement('canvas'), { width: 4, height: 2 }), g = c.getContext('2d');
    for (let i = 0; i < 8; i++) {
      g.fillStyle = (i + (i >> 2)) & 1 ? '#fff' : '#10181d';
      g.fillRect(i & 3, i >> 2, 1, 1);
    }
    const map = new THREE.CanvasTexture(c);
    map.magFilter = map.minFilter = THREE.NearestFilter;
    map.generateMipmaps = false;
    map.colorSpace = THREE.SRGBColorSpace;
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16), plain(0xffffff, { map }));
    this.rim = new THREE.Mesh(new THREE.SphereGeometry(0.1, 32, 16), plain(TONES.edge));
    this.spot = new THREE.Mesh(new THREE.SphereGeometry(0.055, 20, 10), plain(TONES.line));
    [this.rim, this.ball, this.spot].forEach((mesh, i) => {
      mesh.renderOrder = 902 + i;
      this.object.add(mesh);
    });
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._v = [0, 1, 2, 3].map(() => new THREE.Vector3());
    this._c = new THREE.Color();
  }

  toggle(on) {
    this.on = on;
    this.card.hidden = !on;
    this.fresh = true;
  }

  /** Lay a rod from `from` to `to`, `thick` metres across, with an arrow head as long as `head` at the end. */
  _line(n, from, to, thick, colour, tip = -1) {
    const [a, b, way, size] = this._v, { _m: m, _q: q } = this;
    a.fromArray(from);
    b.fromArray(to);
    const length = way.subVectors(b, a).length(), head = tip < 0 ? 0 : Math.min(length * 0.6, thick * 4.4), shown = length > 0.015;
    q.setFromUnitVectors(UP, shown ? way.divideScalar(length) : UP);
    this._c.set(colour);
    for (let k = 0; k < 2; k++) {
      const more = k ? 0 : 0.011;
      this.rods[k].setMatrixAt(n, shown ? m.compose(a, q, size.set(thick / 2 + more, length - head, thick / 2 + more)) : m.makeScale(0, 0, 0));
      if (k) this.rods[k].setColorAt(n, this._c);
    }
    if (tip < 0) return;
    b.addScaledVector(way, -head);
    for (let k = 0; k < 2; k++) {
      const wide = thick * 1.35 + (k ? 0 : 0.018), long = head + (k ? 0 : 0.03);
      if (!k) b.addScaledVector(way, -0.01);
      this.tips[k].setMatrixAt(tip, shown ? m.compose(b, q, size.set(wide, long, wide)) : m.makeScale(0, 0, 0));
      if (!k) b.addScaledVector(way, 0.01);
      else this.tips[k].setColorAt(tip, this._c);
    }
  }

  /** `sim` is the Jeep, or null when it is up on the stand. A `dt` of 0 means time stands still. */
  update(dt, sim) {
    this.object.visible = this.on && Boolean(sim);
    if (!this.object.visible) return;
    // The tires chatter over the ground hundreds of times a second. Show what they do over about a sixth of one.
    const now = { wheels: sim.wheels.map(({ load, slip, hold, grab }) => ({ load, slip, hold: [...hold], grab: [...grab] })), pull: pull(sim) };
    const s = (this.seen = this.fresh || !this.seen ? now : this.seen), share = this.fresh ? 1 : 1 - Math.exp(-dt / 0.16);
    const near = (list, goal) => goal.forEach((v, k) => (list[k] += (v - list[k]) * share));
    s.wheels.forEach((w, i) => {
      for (const k of ['load', 'slip']) w[k] += (now.wheels[i][k] - w[k]) * share;
      near(w.hold, now.wheels[i].hold);
      near(w.grab, now.wheels[i].grab);
    });
    near(s.pull, now.pull);
    const b = balance(sim, s.pull), end = (from, f) => from.map((v, k) => v + f[k] * SCALE);
    s.wheels.forEach((w, i) => {
      const colour = TONES[tone(w.slip)], foot = b.feet[i];
      this._line(i, foot, end(foot, w.hold), 0.05, colour, i);
      this._line(4 + i, foot, end(foot, w.grab), 0.05, colour, 4 + i);
    });
    // The four edges it could tip over, the nearest one coloured when it is close.
    [['nose', 0, 1], ['right', 1, 3], ['tail', 3, 2], ['left', 2, 0]].forEach(([name, from, to], i) => this._line(8 + i, b.feet[from], b.feet[to], 0.014, name === b.over && b.left < CLOSE ? TONES.gone : TONES.line));
    this._line(12, b.cog, b.spot ?? b.cog, 0.014, TONES.line);
    this.ball.position.fromArray(b.cog);
    this.ball.rotation.y = Math.atan2(-sim.R[6], sim.R[0]);
    this.rim.position.fromArray(b.cog);
    this.spot.visible = Boolean(b.spot);
    if (b.spot) this.spot.position.fromArray(b.spot);
    for (const mesh of [...this.rods, ...this.tips]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    this.clock = (this.clock ?? 1) + dt;
    if (this.clock < 0.12 && !this.fresh) return;
    this.clock = 0;
    this.fresh = false;
    this._numbers(sim, s, b);
  }

  _numbers(sim, { wheels }, b) {
    const put = (el, key, value) => {
      const id = `${el.dataset.f ?? ''}${key}`, old = this.shown.get(el) ?? this.shown.set(el, {}).get(el);
      if (old[id] === value) return;
      old[id] = value;
      if (key === 'text') el.textContent = value;
      else if (key === 'tone') el.dataset.tone = value;
      else el.style.setProperty(key, value);
    };
    const total = wheels.reduce((sum, w) => sum + w.load, 0);
    wheels.forEach((w, i) => {
      const c = this.corners[i], kilos = Math.round(w.load / G / 5) * 5, used = kilos ? Math.min(100, Math.round(w.slip * 100)) : 0, how = kilos ? tone(w.slip) : 'none';
      put(c.kilos, 'text', String(kilos));
      put(c.bar, '--used', `${used}%`);
      put(c.bar, 'tone', how);
      put(c.used, 'text', how === 'gone' ? 'Sliding' : `${used}% of grip`);
      put(c.on, 'text', kilos ? standsOn(sim.wheels[i]) : 'In the air');
      put(this.tires[i], 'tone', how);
    });
    const [v, u] = (b.at ?? [0, 0]).map((k) => Math.max(-1.25, Math.min(1.25, k)));
    put(this.el.dot, 'transform', `translate(${(-u * 27).toFixed(1)}px, ${(-v * 40).toFixed(1)}px)`);
    const degrees = Math.max(0, Math.round(b.left * DEG));
    put(this.el.tip, 'text', `${degrees}°`);
    put(this.el.tip, 'tone', b.left < CLOSE ? 'gone' : 'none');
    put(this.el.over, 'text', `from tipping ${OVER[b.over]}`);
    if (total) put(this.el.front, 'text', `${Math.round((100 * (wheels[0].load + wheels[1].load)) / total)}%`);
  }
}
