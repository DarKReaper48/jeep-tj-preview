// The hilltop: a loop of obstacles around a gravel yard, on 72 x 50 m of fairly level ground that rolls
// off into the valley on every side. Heights come from a smooth ground grid plus any number of solid
// objects "stamped" on top, so the tires feel exactly the shapes that are drawn.
import * as THREE from 'three';

export const HALF_X = 36;
export const HALF_Z = 25;
const CORNER = 6;
const GRID = 0.4;

/** Grid lines: evenly spaced over the trail, then wider and wider down the hillside. */
function lines(half) {
  const n = Math.round((2 * half) / GRID), out = Array.from({ length: n + 1 }, (_, i) => i * GRID - half);
  let step = GRID;
  for (let i = 0; i < SLOPE; i++) {
    step *= 1.16;
    out.push(out.at(-1) + step);
    out.unshift(out[0] - step);
  }
  return Float64Array.from(out);
}
const SLOPE = 25;
export const XS = lines(HALF_X), ZS = lines(HALF_Z);
const NX = XS.length, NZ = ZS.length;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hash = (x, y, z = 0) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647 ^ 0x5bd1e995);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
};
const fade = (t) => t * t * (3 - 2 * t);
const mix = (a, b, t) => a + (b - a) * t;
export function noise2(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const u = fade(x - xi), v = fade(y - yi);
  return mix(mix(hash(xi, yi), hash(xi + 1, yi), u), mix(hash(xi, yi + 1), hash(xi + 1, yi + 1), u), v) * 2 - 1;
}
export function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const layer = (k) => mix(
    mix(hash(xi, yi, k), hash(xi + 1, yi, k), u),
    mix(hash(xi, yi + 1, k), hash(xi + 1, yi + 1, k), u), v);
  return mix(layer(zi), layer(zi + 1), w) * 2 - 1;
}
const smooth = (a, b, x) => fade(Math.min(1, Math.max(0, (x - a) / (b - a))));

/** Signed distance to the rounded edge of the level ground, negative inside. */
export function edgeDistance(x, z) {
  const qx = Math.abs(x) - (HALF_X - CORNER), qz = Math.abs(z) - (HALF_Z - CORNER);
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0) - CORNER;
}

// The loop, driven in this order (the south straight runs toward -X).
const LOOP = [
  [23, 15.5], [12, 16], [0, 15.6], [-12, 16], [-23, 14.5], [-29.5, 8], [-30, 0], [-28, -9], [-20, -15.6],
  [-9, -16.3], [2, -16.3], [11, -15.4], [18.5, -12.4], [24, -8.5], [28.6, -1], [29.2, 8],
];

/** The Jeep starts with its driver-side front wheel up on a boulder. */
export const START = { x: -4.1, z: 15.62, heading: 0 };
/** Where the loop's set pieces are, for the "go to" menu. */
export const PLACES = {
  rocks: { x: 15.4, z: 15.9, heading: 0 },
  logs: { x: -30, z: 6.2, heading: -Math.PI / 2 },
  humps: { x: -12.8, z: -16.1, heading: Math.PI },
  hill: { x: 9.2, z: -15.7, heading: Math.PI - 0.22 },
  ramp: { x: 10.2, z: 2.05, heading: 0 },
  yard: { x: 1, z: -4.5, heading: 0.25 },
};
const RAMP = { x: 6.6, z: 1.15, length: 4.6, width: 0.95, angle: 20 * Math.PI / 180 };
const HILL = { x: 21.8, z: -11.4, height: 2.9, flat: 2.4, reach: 12 };

function baseHeight(x, z) {
  const yard = 1 - smooth(5, 12, Math.hypot((x - 1) * 0.72, z - 0.5));
  let h = 0.16 * (Math.sin(x * 0.21 + 1.3) * Math.cos(z * 0.19) + 0.7 * Math.sin(x * 0.13 - z * 0.26)) * (1 - yard);
  h += 0.022 * noise2(x * 0.9, z * 0.9) * (1 - 0.6 * yard);
  // Hill.
  const r = Math.hypot((x - HILL.x) * 0.92, z - HILL.z);
  h += HILL.height * (1 - smooth(HILL.flat, HILL.reach, r));
  // Cross-axle ditch, cut at an angle so one corner drops in at a time.
  const s = (x + 17.2) * Math.sin(0.72) + (z + 15.7) * Math.cos(0.72) * 1;
  const along = (x + 17.2) * Math.cos(0.72) - (z + 15.7) * Math.sin(0.72);
  h -= 0.5 * Math.exp(-((s / 0.85) ** 2)) * (1 - smooth(3.4, 6, Math.abs(along)));
  // Staggered humps, one wheel track at a time.
  for (let i = 0; i < 6; i++) {
    const dx = x - (-8.6 + i * 2.15), dz = z + 16.3 + (i % 2 ? 0.88 : -0.88);
    h += 0.4 * Math.exp(-((dx * dx) / 0.62 + (dz * dz) / 0.6));
  }
  // Beyond the trail the hill rolls off, steeper and steeper.
  const d = edgeDistance(x, z);
  if (d > -5) {
    const t = Math.max(0, (d - 13) / 48), wild = smooth(-5, 14, d);
    h -= 40.8 * (t < 1 ? t ** 3 - t ** 4 / 2 : t - 0.5);
    h += wild * (0.55 * noise2(x * 0.09 + 3, z * 0.09) + 0.2 * noise2(x * 0.27, z * 0.27 + 8) + 0.07 * noise2(x * 0.7 + 5, z * 0.7));
  }
  return h;
}

export function makeLoop() {
  const curve = new THREE.CatmullRomCurve3(LOOP.map(([x, z]) => new THREE.Vector3(x, 0, z)), true, 'centripetal');
  const n = 720;
  const pts = curve.getSpacedPoints(n).slice(0, n).map((p) => [p.x, p.z]);
  return { points: pts, length: curve.getLength(), step: curve.getLength() / n };
}

/** A weathered boulder: an icosphere pushed about by noise, sitting partly in the ground. */
export function rockGeometry(seed, sx, sy, sz, detail = 3) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  const o = seed * 17.31;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const big = noise3(v.x * 1.1 + o, v.y * 1.1, v.z * 1.1);
    const mid = noise3(v.x * 2.6 + o, v.y * 2.6 + 5, v.z * 2.6);
    const fine = noise3(v.x * 6 + o, v.y * 6, v.z * 6 + 3);
    let r = 1 + 0.24 * big + 0.12 * mid + 0.035 * fine;
    // Split planes give granite its flat faces.
    for (let k = 0; k < 4; k++) {
      const a = hash(seed, k, 1) * 6.283, b = 0.15 + hash(seed, k, 2) * 0.75;
      const nx = Math.cos(a) * Math.sqrt(1 - b * b), nz = Math.sin(a) * Math.sqrt(1 - b * b);
      const d = v.x * nx + v.y * b + v.z * nz;
      if (d > 0.1) r = Math.min(r, (0.74 + 0.14 * hash(seed, k, 3)) / d);
    }
    v.multiplyScalar(r);
    p.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  g.computeVertexNormals();
  return g;
}

/** Which grid square a coordinate is in. */
function square(list, half, v) {
  if (v >= -half && v < half) return SLOPE + (((v + half) / GRID) | 0);
  let lo = v < 0 ? 0 : list.length - 1 - SLOPE, hi = v < 0 ? SLOPE : list.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (list[mid] <= v) lo = mid;
    else hi = mid;
  }
  return lo;
}

export class Terrain {
  /** `shapes` are the scanned rocks; without them the rocks are made up. */
  constructor(shapes = null) {
    this.shapes = shapes;
    this.grid = new Float32Array(NX * NZ);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) this.grid[j * NX + i] = baseHeight(XS[i], ZS[j]);
    this.loop = makeLoop();
    this.places = { start: START, ...PLACES };
    this.patches = [];
    this.cells = new Map();
    this.objects = [];
    this._n = [0, 1, 0];
    this._build();
  }

  /** Gone down the hillside. */
  lost(p) {
    return p[1] < -7;
  }

  /** Height for the map in the Navigate menu: rocks and all. */
  survey(x, z) {
    return this.heightAt(x, z);
  }

  /** Smooth ground only. Matches the drawn triangles. */
  ground(x, z) {
    const i = square(XS, HALF_X, x), j = square(ZS, HALF_Z, z);
    const a = Math.min(1, Math.max(0, (x - XS[i]) / (XS[i + 1] - XS[i]))), b = Math.min(1, Math.max(0, (z - ZS[j]) / (ZS[j + 1] - ZS[j])));
    const g = this.grid, k = j * NX + i;
    // Same diagonal as the mesh: (i+1, j) to (i, j+1).
    if (a + b <= 1) return g[k] + (g[k + 1] - g[k]) * a + (g[k + NX] - g[k]) * b;
    return g[k + NX + 1] + (g[k + NX] - g[k + NX + 1]) * (1 - a) + (g[k + 1] - g[k + NX + 1]) * (1 - b);
  }

  heightAt(x, z) {
    let h = this.ground(x, z);
    const list = this.cells.get(((x + 512) | 0) * 1024 + ((z + 512) | 0));
    if (list) {
      for (let n = 0; n < list.length; n++) {
        const p = list[n];
        const u = (x - p.x) / p.step, v = (z - p.z) / p.step;
        if (u < 0 || v < 0 || u >= p.nx - 1 || v >= p.nz - 1) continue;
        const i = u | 0, j = v | 0, a = u - i, b = v - j, k = j * p.nx + i, d = p.data;
        const y = (d[k] * (1 - a) + d[k + 1] * a) * (1 - b) + (d[k + p.nx] * (1 - a) + d[k + p.nx + 1] * a) * b;
        if (y > h) h = y;
      }
    }
    return h;
  }

  normalAt(x, z) {
    const e = 0.035;
    const dx = this.heightAt(x + e, z) - this.heightAt(x - e, z);
    const dz = this.heightAt(x, z + e) - this.heightAt(x, z - e);
    const n = this._n, s = 1 / Math.hypot(dx, 2 * e, dz);
    n[0] = -dx * s;
    n[1] = 2 * e * s;
    n[2] = -dz * s;
    return n;
  }

  /** Make the ground solid where this geometry (already in world space) is. */
  stamp(geometry, step = 0.04) {
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox;
    const x0 = min.x - step * 2, z0 = min.z - step * 2;
    const nx = Math.ceil((max.x - min.x) / step) + 5, nz = Math.ceil((max.z - min.z) / step) + 5;
    const data = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) data[j * nx + i] = this.ground(x0 + i * step, z0 + j * step);
    const p = geometry.attributes.position, idx = geometry.index;
    const count = idx ? idx.count : p.count;
    for (let t = 0; t < count; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => (idx ? idx.getX(t + k) : t + k));
      const ax = (p.getX(a) - x0) / step, az = (p.getZ(a) - z0) / step, ay = p.getY(a);
      const bx = (p.getX(b) - x0) / step, bz = (p.getZ(b) - z0) / step, by = p.getY(b);
      const cx = (p.getX(c) - x0) / step, cz = (p.getZ(c) - z0) / step, cy = p.getY(c);
      const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(det) < 1e-9) continue;
      const i1 = Math.min(nx - 1, Math.ceil(Math.max(ax, bx, cx))), j1 = Math.min(nz - 1, Math.ceil(Math.max(az, bz, cz)));
      for (let j = Math.max(0, Math.floor(Math.min(az, bz, cz))); j <= j1; j++) {
        for (let i = Math.max(0, Math.floor(Math.min(ax, bx, cx))); i <= i1; i++) {
          const u = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / det;
          const v = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / det;
          if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
          const y = u * ay + v * by + (1 - u - v) * cy;
          if (y > data[j * nx + i]) data[j * nx + i] = y;
        }
      }
    }
    const patch = { x: x0, z: z0, nx, nz, step, data };
    this.patches.push(patch);
    for (let cx = Math.floor(x0); cx <= Math.floor(x0 + nx * step); cx++) {
      for (let cz = Math.floor(z0); cz <= Math.floor(z0 + nz * step); cz++) {
        const key = (cx + 512) * 1024 + (cz + 512);
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push(patch);
      }
    }
  }

  _add(kind, geometry, extra = {}) {
    this.stamp(geometry, extra.step);
    this.objects.push({ kind, geometry, ...extra });
  }

  /**
   * Put a scanned shape on the ground. `size` is the wanted width, height and depth; `sink` is the share
   * of the height below ground. Made-up boulders stand in when the scans could not be loaded.
   */
  _rock(name, seed, x, z, [w, h, l], sink, turn = 0, tilt = 0) {
    const shape = this.shapes?.[name];
    let g;
    if (shape) {
      const s = shape.boundingBox.getSize(new THREE.Vector3());
      g = shape.clone();
      g.scale(w / s.x, h / s.y, l / s.z);
    } else {
      g = rockGeometry(seed, w / 2, h / 2, l / 2, w > 0.7 ? 3 : 2);
      g.translate(0, h / 2, 0);
    }
    if (tilt) g.rotateZ(tilt * Math.cos(seed)).rotateX(tilt * Math.sin(seed));
    g.rotateY(turn);
    g.translate(x, this.ground(x, z) - h * sink, z);
    this._add('rock', g, { tint: hash(seed, 7) });
  }

  _build() {
    const r = rng(41);
    // Rock garden on the south straight: small enough to crawl, dense enough to work the axles.
    const placed = [], kinds = ['slab', 'wedge', 'stoneA', 'block', 'stoneB', 'dome', 'wedge', 'stoneA'];
    for (let n = 0; n < 900 && placed.length < 40; n++) {
      const x = 0.6 + r() * 11.4, z = 15.85 + (r() - 0.5) * 4.6;
      const s = 0.2 + 0.3 * r() * r() + 0.06;
      if (placed.some((q) => Math.hypot(q.x - x, q.z - z) < (q.s + s) * 1.02)) continue;
      placed.push({ x, z, s });
      const k = placed.length;
      this._rock(kinds[k % kinds.length], 100 + k, x, z, [s * (2 + 0.5 * r()), s * (1.05 + 0.3 * r()), s * (2 + 0.6 * r())], 0.24, r() * 6.3, 0.12 * r());
    }
    // The boulder the Jeep starts on.
    this._rock('block', 7, START.x - 1.22, START.z + 0.86, [1.45, 0.72, 1.7], 0.24, 1.35);
    // Boulders away from the wheel tracks, and more out on the rim.
    for (const [x, z, s, seed, name] of [
      [-17.4, 21.9, 1.25, 11, 'dome'], [-15.7, 23, 0.8, 12, 'wedge'], [17.5, 20.2, 1.4, 13, 'block'], [20.8, 10.4, 0.9, 14, 'pile'], [-24.4, 6, 1.3, 15, 'block'],
      [-25.2, 7.8, 0.75, 16, 'slab'], [-34, -11.6, 1.3, 17, 'dome'], [31.8, -15.5, 1.5, 18, 'pile'], [29.6, -17.4, 0.9, 19, 'wedge'], [12.6, -8.4, 1.1, 20, 'pile'], [-4.6, -21, 1.2, 21, 'block'],
      [33, 14.4, 1.1, 22, 'dome'], [-19.6, -8.6, 1, 23, 'slab'], [-38, 4.5, 1.6, 24, 'block'], [-41, 6.8, 1, 25, 'pile'], [-33, 27, 1.5, 26, 'pile'], [6, 29.5, 1.7, 27, 'dome'], [8.6, 31, 1, 28, 'wedge'],
      [35, 24, 1.3, 29, 'block'], [43, -2, 1.8, 30, 'pile'], [45, 0.8, 1.1, 33, 'dome'], [28, -29, 1.7, 34, 'block'], [2, -31, 1.4, 35, 'pile'], [-15, -28, 1.8, 36, 'dome'], [-17.6, -26.4, 0.9, 37, 'slab'], [-37, -24, 1.6, 38, 'block'],
      [-51, -8, 1.9, 39, 'dome'], [19, 36, 1.8, 40, 'block'], [-12, 38, 1.7, 41, 'pile'], [52, 15, 1.9, 42, 'block'], [47, -21, 1.6, 43, 'dome'], [-46, 19, 1.8, 44, 'pile'],
    ]) {
      const shape = this.shapes?.[name], b = shape?.boundingBox.getSize(new THREE.Vector3()) ?? { x: 2.3, y: 1.7, z: 2 }, k = (2.35 * s) / Math.max(b.x, b.z);
      this._rock(name, seed, x, z, [b.x * k, b.y * k, b.z * k], 0.2, seed, 0.06);
    }
    // Logs across the west side.
    [[4.1, 0.15], [1.7, 0.19], [-1.1, 0.22]].forEach(([z, radius], i) => {
      const x = -30.1 + 0.15 * i, trunk = this.shapes?.trunk;
      let g;
      if (trunk) {
        const s = trunk.boundingBox.getSize(new THREE.Vector3()), k = (2 * radius) / Math.max(s.y, s.z);
        g = trunk.clone();
        g.translate(0, -s.y / 2, 0);
        g.rotateX(i * 2.2);
        g.scale(4.5 / s.x, k, k);
        if (i === 1) g.rotateY(Math.PI);
      } else {
        g = new THREE.CylinderGeometry(radius * 0.94, radius, 4.6, 22, 6);
        g.rotateZ(Math.PI / 2);
      }
      g.rotateY(0.1 * (i - 1));
      g.translate(x, this.ground(x, z) + radius * 0.62, z);
      this._add('log', g, { step: 0.03, radius, tint: 0.5 });
    });
    // Two rock steps on the way up the hill.
    for (const [x, z, turn, seed] of [[13.1, -14.9, -0.36, 31], [16.3, -13.55, -0.46, 32]]) {
      const shape = this.shapes?.block;
      const g = shape ? shape.clone() : new THREE.BoxGeometry(2.4, 1.47, 3.07, 10, 3, 22).translate(0, 0.735, 0);
      const top = shape ? shape.boundingBox.max.y : 1.47;
      g.scale(1.75 / 2.41, 0.62, 3.8 / 3.07);
      if (seed === 32) g.rotateY(Math.PI);
      g.rotateZ(-0.06);
      g.rotateY(turn);
      // Slopes with the hill, standing about 0.2 m proud on the low side.
      const slope = Math.atan((this.ground(x + 0.7, z) - this.ground(x - 0.7, z)) / 1.4);
      g.applyMatrix4(new THREE.Matrix4().makeRotationZ(slope * 0.55));
      g.translate(x, this.ground(x, z) + (shape ? 0.085 : -0.08) - top * 0.62, z);
      this._add('rock', g, { tint: 0.4 });
    }
    // Flex ramp in the yard: a 20 degree wedge for one side of the Jeep.
    {
      const { length, width, angle } = RAMP;
      const rise = Math.tan(angle) * length;
      const s = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(-length, rise), new THREE.Vector2(-length, 0)]);
      const g = new THREE.ExtrudeGeometry(s, { depth: width, bevelEnabled: false });
      const y = this.ground(RAMP.x - length / 2, RAMP.z);
      g.translate(RAMP.x, y - 0.01, RAMP.z - width / 2);
      this._add('ramp', g, { step: 0.05, ramp: { ...RAMP, rise, y } });
    }
  }
}
export { NX, NZ };
