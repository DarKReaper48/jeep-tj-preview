// The trail board: a 72 x 50 m slab with a loop of obstacles around a gravel yard.
// Heights come from a smooth ground grid plus any number of solid objects "stamped" on top,
// so the tires feel exactly the shapes that are drawn.
import * as THREE from 'three';

export const HALF_X = 36;
export const HALF_Z = 25;
const CORNER = 6;
const GRID = 0.4;
const NX = Math.round((2 * HALF_X) / GRID) + 1;
const NZ = Math.round((2 * HALF_Z) / GRID) + 1;
const ABYSS = -60;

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

/** Signed distance to the rounded edge of the board, negative inside. */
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
  // Grass bank around the edge.
  const e = -edgeDistance(x, z);
  h += 0.5 * Math.exp(-(((e - 1.7) / 1.1) ** 2)) + 0.16 * noise2(x * 0.33 + 9, z * 0.33) * (1 - smooth(1.5, 4.5, e));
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

export class Terrain {
  constructor() {
    this.grid = new Float32Array(NX * NZ);
    for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) this.grid[j * NX + i] = baseHeight(i * GRID - HALF_X, j * GRID - HALF_Z);
    this.loop = makeLoop();
    this.patches = [];
    this.cells = new Map();
    this.objects = [];
    this._n = [0, 1, 0];
    this._build();
  }

  /** Smooth ground only. Matches the drawn triangles. */
  ground(x, z) {
    const u = (x + HALF_X) / GRID, v = (z + HALF_Z) / GRID;
    if (u < 0 || v < 0 || u > NX - 1 || v > NZ - 1) return ABYSS;
    const i = Math.min(NX - 2, u | 0), j = Math.min(NZ - 2, v | 0);
    const a = u - i, b = v - j, k = j * NX + i;
    const g = this.grid;
    // Same diagonal as the mesh: (i+1, j) to (i, j+1).
    if (a + b <= 1) return g[k] + (g[k + 1] - g[k]) * a + (g[k + NX] - g[k]) * b;
    return g[k + NX + 1] + (g[k + NX] - g[k + NX + 1]) * (1 - a) + (g[k + 1] - g[k + NX + 1]) * (1 - b);
  }

  heightAt(x, z) {
    // Off the edge of the board there is nothing. Only check near the rim.
    if ((x > HALF_X - CORNER || x < CORNER - HALF_X || z > HALF_Z - CORNER || z < CORNER - HALF_Z) && edgeDistance(x, z) > 0) return ABYSS;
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

  _rock(seed, x, z, sx, sy, sz, sink, turn = 0, detail = 3) {
    const g = rockGeometry(seed, sx, sy, sz, detail);
    g.rotateY(turn);
    g.translate(x, this.ground(x, z) + sy * (1 - 2 * sink), z);
    this._add('rock', g, { tint: hash(seed, 7) });
  }

  _build() {
    const r = rng(41);
    // Rock garden on the south straight: small enough to crawl, dense enough to work the axles.
    const placed = [];
    for (let n = 0; n < 900 && placed.length < 40; n++) {
      const x = 0.6 + r() * 11.4, z = 15.85 + (r() - 0.5) * 4.6;
      const s = 0.2 + 0.3 * r() * r() + 0.06;
      if (placed.some((q) => Math.hypot(q.x - x, q.z - z) < (q.s + s) * 1.02)) continue;
      placed.push({ x, z, s });
      this._rock(100 + placed.length, x, z, s * (1 + 0.35 * r()), s * (0.62 + 0.2 * r()), s * (1 + 0.25 * r()), 0.24, r() * 6.3, s > 0.36 ? 3 : 2);
    }
    // The boulder the Jeep starts on.
    this._rock(7, START.x - 1.22, START.z + 0.86, 0.84, 0.34, 0.72, 0.16, 0.5, 4);
    // Scenery boulders away from the wheel tracks.
    for (const [x, z, s, seed] of [
      [-17.4, 20.4, 1.25, 11], [-15.7, 21.3, 0.8, 12], [17.5, 20.2, 1.4, 13], [20.8, 10.4, 0.9, 14], [-24.4, 6, 1.3, 15],
      [-25.2, 7.8, 0.75, 16], [-34, -11.6, 1.3, 17], [31.8, -15.5, 1.5, 18], [29.6, -17.4, 0.9, 19], [12.6, -8.4, 1.1, 20], [-4.6, -21, 1.2, 21],
      [33, 14.4, 1.1, 22], [-19.6, -8.6, 1, 23],
    ]) this._rock(seed, x, z, s * 1.15, s * 0.85, s, 0.22, seed, 3);
    // Logs across the west side.
    [[4.1, 0.15], [1.7, 0.19], [-1.1, 0.22]].forEach(([z, radius], i) => {
      const g = new THREE.CylinderGeometry(radius * 0.94, radius, 4.6, 22, 6);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const a = Math.atan2(p.getZ(k), p.getX(k));
        const w = 1 + 0.05 * Math.sin(a * 3 + p.getY(k) * 0.9 + i) + 0.03 * Math.sin(a * 7 + i * 2);
        p.setX(k, p.getX(k) * w);
        p.setZ(k, p.getZ(k) * w);
      }
      g.rotateZ(Math.PI / 2);
      g.rotateY(0.1 * (i - 1));
      const x = -30.1 + 0.15 * i;
      g.translate(x, this.ground(x, z) + radius * 0.62, z);
      g.computeVertexNormals();
      this._add('log', g, { step: 0.03, radius });
    });
    // Two ledges on the way up the hill.
    for (const [x, z, turn, seed] of [[13.1, -14.9, -0.36, 31], [16.3, -13.55, -0.46, 32]]) {
      const g = new THREE.BoxGeometry(1.5, 0.62, 3.7, 10, 3, 22);
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const X = p.getX(k), Y = p.getY(k), Z = p.getZ(k);
        const n = noise3(X * 1.7 + seed, Y * 1.7, Z * 1.7), m = noise3(X * 5 + seed, Y * 5, Z * 5);
        p.setXYZ(k, X * (1 + 0.1 * n) + 0.06 * m, Y + 0.05 * n + 0.015 * m, Z * (1 + 0.05 * n) + 0.05 * m);
      }
      g.rotateZ(-0.06);
      g.rotateY(turn);
      // Slopes with the hill, standing about 0.2 m proud on the low side.
      const slope = Math.atan((this.ground(x + 0.7, z) - this.ground(x - 0.7, z)) / 1.4);
      const m = new THREE.Matrix4().makeRotationZ(slope * 0.55);
      g.applyMatrix4(m);
      g.translate(x, this.ground(x, z) - 0.225, z);
      g.computeVertexNormals();
      this._add('ledge', g, { tint: 0.4 });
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
export { GRID, NX, NZ, ABYSS };
