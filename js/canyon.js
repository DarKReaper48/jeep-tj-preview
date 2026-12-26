// Pritchett Canyon near Moab, Utah: the whole jeep trail, from Kane Creek to the top of the canyon.
//
// The shape of the ground is measured. It comes from the U.S. Geological Survey's 2020 laser survey, about five
// points to the square metre: every half metre beside the trail, every 2 m on the walls and every 8 m beyond.
// What a survey from the air cannot see is made up here: rock beds a hand or two thick on the slopes, a little
// roughness, and the loose rocks. The big obstacles have ground of their own, every eighth of a metre: the same laser
// points with their ledges cut sharp again, after photographs. See scene/pritchett/README.md.
//
// X runs east and Z runs south, in metres from the middle of the map.
import * as THREE from 'three';
import { DIRT, ROCK, SAND } from './surfaces.js';
import { noise2, rng, rockGeometry } from './terrain.js';

export const HALF = 3072; // half the width of the map
const STEP = 0.25; // between the points of the ground the tires feel
const BLOCK = 8, SIDE = BLOCK / STEP + 1; // that ground is worked out in squares of this many metres, when needed
const SHARP = 65; // points along a square at a big obstacle, twice as close together
const CELL = 16; // and so are the loose rocks
const FINE = 4; // and looked up in squares of this size
const STEEP = 0.28; // ground that slopes more than this is bare rock, 16 degrees. The picture turns to rock there too

const BASE = 'scene/pritchett/';
const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Unpack a 16-bit grey PNG. (A canvas would round it to 8 bits.) */
export async function readHeights(buffer) {
  const bytes = new Uint8Array(buffer), view = new DataView(buffer), parts = [];
  let width = 0, height = 0;
  for (let at = 8; at < bytes.length;) {
    const size = view.getUint32(at), type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IHDR') {
      width = view.getUint32(at + 8);
      height = view.getUint32(at + 12);
      if (bytes[at + 16] !== 16 || bytes[at + 17] !== 0 || bytes[at + 20] !== 0) throw new Error('Not a 16-bit grey PNG.');
    } else if (type === 'IDAT') parts.push(bytes.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const stream = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer()), row = width * 2, out = new Uint16Array(width * height);
  let above = new Uint8Array(row);
  for (let y = 0; y < height; y++) {
    const kind = raw[y * (row + 1)], line = raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    for (let i = 0; i < row; i++) {
      const a = i > 1 ? line[i - 2] : 0, b = above[i];
      let guess = 0;
      if (kind === 1) guess = a;
      else if (kind === 2) guess = b;
      else if (kind === 3) guess = (a + b) >> 1;
      else if (kind === 4) {
        const c = i > 1 ? above[i - 2] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      line[i] = line[i] + guess;
    }
    for (let x = 0; x < width; x++) out[y * width + x] = (line[x * 2] << 8) | line[x * 2 + 1];
    above = line;
  }
  return { width, height, data: out };
}

/** Square tiles of 64 x 64 heights cut from one picture, with the row and column they share with their neighbours. */
class Tiles {
  /** `metres` turns a number from the picture into a height, given the tile's entry in the list. */
  constructor(picture, list, size, beyond, metres = (v) => v / 100 - 200) {
    this.size = size;
    this.step = size / 64;
    this.beyond = beyond;
    this.wide = Math.ceil((2 * HALF) / size);
    this.index = new Int16Array(this.wide * this.wide).fill(-1);
    list.forEach(([i, j], n) => (this.index[this._slot(i, j)] = n));
    const across = picture.width / 64, D = (this.data = new Float32Array(list.length * 65 * 65));
    const read = (n, x, y) => metres(picture.data[(((n / across) | 0) * 64 + y) * picture.width + (n % across) * 64 + x], list[n]);
    list.forEach(([i, j], n) => {
      for (let y = 0; y < 65; y++) {
        for (let x = 0; x < 65; x++) {
          const from = x < 64 && y < 64 ? n : this.tile(i + (x >> 6), j + (y >> 6));
          D[(n * 65 + y) * 65 + x] = from < 0 ? beyond((i + x / 64) * size, (j + y / 64) * size) : read(from, x & 63, y & 63);
        }
      }
    });
  }

  _slot(i, j) {
    return (j + this.wide / 2) * this.wide + i + this.wide / 2;
  }

  tile(i, j) {
    const h = this.wide / 2;
    return i < -h || j < -h || i >= h || j >= h ? -1 : this.index[this._slot(i, j)];
  }

  at(x, z) {
    const i = Math.floor(x / this.size), j = Math.floor(z / this.size), n = this.tile(i, j);
    if (n < 0) return this.beyond(x, z);
    const u = (x - i * this.size) / this.step, v = (z - j * this.size) / this.step;
    const a = Math.min(63, u | 0), b = Math.min(63, v | 0), s = u - a, t = v - b, k = (n * 65 + b) * 65 + a, D = this.data;
    return (D[k] * (1 - s) + D[k + 1] * s) * (1 - t) + (D[k + 65] * (1 - s) + D[k + 66] * s) * t;
  }
}

/** The trail as evenly spaced points, with a quick way to find the nearest one. */
class Line {
  constructor(flat) {
    // Kept every 2 m, in centimetres from the point before; 0.4 m apart here.
    const rough = [];
    for (let i = 0, x = 0, z = 0; i < flat.length; i += 2) rough.push(new THREE.Vector3((x += flat[i]) / 100, 0, (z += flat[i + 1]) / 100));
    const curve = new THREE.CatmullRomCurve3(rough, false, 'catmullrom', 0.5), n = rough.length - 1, p = new THREE.Vector3();
    this.points = [];
    for (let i = 0; i <= n * 5; i++) {
      curve.getPoint(i / (n * 5), p);
      this.points.push([p.x, p.z]);
    }
    this.step = 0.4;
    this.closed = false;
    this.cells = new Map();
    this.points.forEach(([x, z], i) => {
      const key = this._key(Math.floor(x / BLOCK), Math.floor(z / BLOCK)), list = this.cells.get(key);
      if (list) list[1] = i + 1;
      else this.cells.set(key, [i, i + 1]);
    });
  }

  _key(i, j) {
    return (j + 512) * 1024 + i + 512;
  }

  /** Metres left (+) or right (-) of the trail and how far along it, or null when it is more than about 8 m away. */
  near(x, z) {
    const i = Math.floor(x / BLOCK), j = Math.floor(z / BLOCK), P = this.points;
    let best = 1e9, at = -1;
    for (let b = j - 1; b <= j + 1; b++) {
      for (let a = i - 1; a <= i + 1; a++) {
        const run = this.cells.get(this._key(a, b));
        if (!run) continue;
        for (let k = run[0]; k < run[1]; k += 3) {
          const d = (P[k][0] - x) ** 2 + (P[k][1] - z) ** 2;
          if (d < best) [best, at] = [d, k];
        }
      }
    }
    if (at < 0) return null;
    let side = 0;
    best = 1e9;
    for (let k = Math.max(0, at - 3), last = Math.min(P.length - 2, at + 3); k <= last; k++) {
      const [ax, az] = P[k], dx = P[k + 1][0] - ax, dz = P[k + 1][1] - az, px = x - ax, pz = z - az;
      const t = Math.min(1, Math.max(0, (px * dx + pz * dz) / (dx * dx + dz * dz))), d = Math.hypot(px - t * dx, pz - t * dz);
      if (d < best) [best, side, at] = [d, dx * pz - dz * px > 0 ? -1 : 1, k];
    }
    return [best * side, at];
  }
}

export class Canyon {
  /**
   * `shade` is how brightly each spot sent the laser back: rock, sand and tire marks. `stain` is the rubber and the
   * yellow rock on the big obstacles. Both are only for looks.
   */
  static async load(shapes, shade = null, stain = null) {
    const get = async (name, how) => {
      const r = await fetch(BASE + name);
      if (!r.ok) throw new Error(`${BASE + name} could not be loaded (${r.status}).`);
      return r[how]();
    };
    const [map, ...pictures] = await Promise.all([get('map.json', 'json'), ...['near', 'mid', 'wide', 'sharp'].map((n) => get(`${n}.png`, 'arrayBuffer').then(readHeights))]);
    return new Canyon(map, pictures, shapes, shade, stain);
  }

  constructor(map, [near, mid, wide, sharp], shapes = null, shade = null, stain = null) {
    this.map = map;
    this.shapes = shapes;
    const W = wide.width;
    this.wide = Float32Array.from(wide.data, (v) => v / 25 - 200);
    const far = (x, z) => {
      const u = Math.min(W - 1.001, Math.max(0, (x + HALF) / 8)), v = Math.min(W - 1.001, Math.max(0, (z + HALF) / 8));
      const i = u | 0, j = v | 0, s = u - i, t = v - j, k = j * W + i, D = this.wide;
      return (D[k] * (1 - s) + D[k + 1] * s) * (1 - t) + (D[k + W] * (1 - s) + D[k + W + 1] * s) * t;
    };
    this.mid = new Tiles(mid, map.mid, 128, far);
    this.near = new Tiles(near, map.near, 32, (x, z) => this.mid.at(x, z));
    this.sharp = new Tiles(sharp, map.sharp, BLOCK, (x, z) => this._plain(x, z), (v, [, , low]) => low / 100 + v * 0.003);
    this.shade = shade;
    this.stains = stain;
    this.sight = 56000; // metres to the farthest mountains
    this.steep = true; // the camera has walls to stay clear of
    this.loop = new Line(map.line);
    this.blocks = new Map();
    this.kinds = new Map();
    this.cells = new Map();
    this.beside = new Map();
    // Broken rock lies thick on the slopes round the big obstacles: the squares of loose rocks this applies to.
    this.broken = new Set();
    for (const [i, j] of map.sharp) for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) this.broken.add(this._cell(Math.floor((i * BLOCK) / CELL) + a, Math.floor((j * BLOCK) / CELL) + b));
    // Rocks put down by hand at the big obstacles: shape, place, size, turn, tilt both ways, height and depth in the ground.
    this.placed = new Map();
    this.reach = 1.3;
    for (const stone of map.stones ?? []) {
      const key = this._cell(Math.floor(stone[1] / CELL), Math.floor(stone[2] / CELL));
      if (!this.placed.has(key)) this.placed.set(key, []);
      this.placed.get(key).push(stone);
      this.reach = Math.max(this.reach, stone[3] * 0.75);
    }
    this._n = [0, 1, 0];
    this.places = Object.fromEntries(Object.entries(map.places).map(([k, m]) => [k, this.place(m)]));
  }

  /** A spot on the trail this many metres from its beginning, facing up the canyon. */
  place(metres) {
    const P = this.loop.points, i = Math.min(P.length - 6, Math.round(metres / this.loop.step)), [x, z] = P[i], [a, b] = P[i + 5];
    return { x, z, heading: Math.atan2(b - z, x - a), metres };
  }

  /** Height for the map in the Navigate menu, straight from the laser survey. */
  survey(x, z) {
    return this.mid.at(x, z);
  }

  /** Quick height for the camera: without the small rock beds and the loose rocks, see boulders(). */
  rough(x, z) {
    return this.isSharp(x, z) ? this.sharp.at(x, z) : this.near.at(x, z);
  }

  /** The loose rocks big enough to be in the way of a camera, as rounded lumps: middle, half their width and height. */
  boulders(x, z, reach) {
    const out = [], n = Math.ceil(reach / CELL), i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL);
    for (let j = j0 - n; j <= j0 + n; j++) {
      for (let i = i0 - n; i <= i0 + n; i++) {
        for (const { at, size } of this.rocks(i, j)) if (size > 0.45 && Math.hypot(at[0] - x, at[2] - z) < reach) out.push({ x: at[0], y: at[1] + 0.12 * size, z: at[2], r: size * 0.5, h: size * 0.4 });
      }
    }
    return out;
  }

  /** The rocks within `reach` that are heavy enough to matter to a winch, with their weight in kg. */
  solids(x, z, reach) {
    const out = [], i0 = Math.floor((x - reach) / CELL), i1 = Math.floor((x + reach) / CELL), j0 = Math.floor((z - reach) / CELL), j1 = Math.floor((z + reach) / CELL);
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const rock of this.rocks(i, j)) {
          const { name, at, size, matrix } = rock;
          if (size < 1.6 || name === 'pile' || Math.hypot(at[0] - x, at[2] - z) > reach) continue;
          if (!rock.solid) {
            const box = this._shape(name).boundingBox.clone().applyMatrix4(matrix), s = box.getSize(new THREE.Vector3());
            rock.solid = { x: at[0], z: at[2], y: at[1], top: box.max.y, wide: (s.x + s.z) / 2, mass: 0.5 * s.x * s.y * s.z * 2300 }; // sandstone, about half of the box round it
          }
          out.push(rock.solid);
        }
      }
    }
    return out;
  }

  /** Off the map, or fallen through it. */
  lost(p) {
    return Math.max(Math.abs(p[0]), Math.abs(p[2])) > HALF - 60 || p[1] < this.near.at(p[0], p[2]) - 4;
  }

  /** How loose the surface is, for the sound of the tires: 0 on bare rock, 1 on sand and dirt. */
  loose(x, z) {
    const slope = Math.hypot(this.near.at(x + 0.7, z) - this.near.at(x - 0.7, z), this.near.at(x, z + 0.7) - this.near.at(x, z - 0.7)) / 1.4;
    return 1 - smooth(0.14, 0.32, slope + 0.05 * noise2(x * 0.7, z * 0.7));
  }

  /**
   * How deep the sand is, 0 to 1: loose above a half. `map.sand` has a digit for every 4 m of the trail, from how
   * brightly the level ground there sent the laser back: dry sand is the brightest thing on the canyon floor.
   */
  sand(x, z, line = this.loop.near(x, z)) {
    const { sand } = this.map;
    if (!line || Math.abs(line[0]) > 9) return 0;
    const at = Math.min(sand.length - 1.001, Math.max(0, (line[1] * this.loop.step) / 4 - 0.5)), i = at | 0;
    const deep = (Number(sand[i]) + (Number(sand[i + 1]) - Number(sand[i])) * (at - i)) / 9;
    // Its edge wanders, a few metres off the trail.
    const wander = 0.5 * noise2(x * 0.23 + 5, z * 0.23) + 0.2 * noise2(x * 0.9, z * 0.9 + 3);
    return Math.min(1, Math.max(0, deep + 0.35 * wander)) * smooth(7.6, 4, Math.abs(line[0]) + 1.6 * wander);
  }

  /** What the tires stand on here: one of the numbers in surfaces.js. */
  surfaceAt(x, z) {
    if (Math.abs(x) >= HALF - BLOCK || Math.abs(z) >= HALF - BLOCK || this.heightAt(x, z) > this.ground(x, z) + 0.01) return ROCK;
    const i = Math.floor(x / BLOCK), j = Math.floor(z / BLOCK), kinds = this._kinds(i, j), side = kinds.length === SIDE * SIDE ? SIDE : SHARP, per = (side - 1) / BLOCK;
    return kinds[Math.round((z - j * BLOCK) * per) * side + Math.round((x - i * BLOCK) * per)];
  }

  /** The surface at every point of a square of ground. */
  _kinds(i, j) {
    const key = this._cell(i, j);
    let kinds = this.kinds.get(key);
    if (kinds) return kinds;
    const b = this.block(i, j), side = b.length === SIDE * SIDE ? SIDE : SHARP, step = BLOCK / (side - 1), reach = Math.round(0.25 / step);
    // Sand every metre, evened out between.
    const deep = Array.from({ length: (BLOCK + 1) ** 2 }, (_, k) => this.sand(i * BLOCK + (k % (BLOCK + 1)), j * BLOCK + ((k / (BLOCK + 1)) | 0)));
    kinds = new Uint8Array(side * side);
    for (let n = 0; n < side; n++) {
      for (let m = 0; m < side; m++) {
        const w = Math.max(0, m - reach), e = Math.min(side - 1, m + reach), s = Math.max(0, n - reach), t = Math.min(side - 1, n + reach);
        const slope = Math.hypot((b[n * side + e] - b[n * side + w]) / (e - w), (b[t * side + m] - b[s * side + m]) / (t - s)) / step;
        const u = Math.min(BLOCK - 1, (m * step) | 0), v = Math.min(BLOCK - 1, (n * step) | 0), p = m * step - u, q = n * step - v, k = v * (BLOCK + 1) + u;
        const sand = (deep[k] * (1 - p) + deep[k + 1] * p) * (1 - q) + (deep[k + BLOCK + 1] * (1 - p) + deep[k + BLOCK + 2] * p) * q;
        kinds[n * side + m] = slope > STEEP ? ROCK : sand > 0.5 ? SAND : DIRT;
      }
    }
    if (this.kinds.size > 300) this.kinds.delete(this.kinds.keys().next().value);
    this.kinds.set(key, kinds);
    return kinds;
  }

  /** The ground without its loose rocks. */
  shape(x, z) {
    return this.isSharp(x, z) ? this.sharp.at(x, z) : this._plain(x, z);
  }

  /** At one of the big obstacles, where the ground is known every eighth of a metre. */
  isSharp(x, z) {
    return this.sharp.tile(Math.floor(x / BLOCK), Math.floor(z / BLOCK)) >= 0;
  }

  /** The surveyed ground with small rock beds and roughness added, wherever the survey is fine enough to deserve them. */
  _plain(x, z) {
    const h = this.near.at(x, z);
    if (this.near.tile(Math.floor(x / 32), Math.floor(z / 32)) < 0) return h;
    const e = 0.7, dx = this.near.at(x + e, z) - this.near.at(x - e, z), dz = this.near.at(x, z + e) - this.near.at(x, z - e);
    const slope = Math.hypot(dx, dz) / (2 * e), rock = smooth(0.16, 0.42, slope);
    let y = h + 0.012 * noise2(x * 2.3, z * 2.3) * (0.4 + rock) + 0.02 * noise2(x * 0.8 + 9, z * 0.8) * (0.5 + rock);
    if (rock > 0) {
      // Sandstone breaks along its beds, so slopes weather into small steps. The beds are nearly level.
      const lie = 0.4 * noise2(x * 0.045 + 3, z * 0.045), thick = 0.3 + 0.1 * noise2(x * 0.02, z * 0.02 + 7);
      const u = (h + lie) / thick, bed = Math.floor(u), f = u - bed;
      const cut = 0.55 + 0.45 * noise2(x * 0.16 + bed * 7.7, z * 0.16);
      y += (smooth(0.3, 0.7, f) - f) * thick * rock * cut;
    }
    return y;
  }

  /** Brightness in the laser survey, 0 to 1, or -1 where it was not kept. */
  brightness(x, z) {
    const { shade } = this, i = Math.floor(x / 32), j = Math.floor(z / 32), n = shade ? this.near.tile(i, j) : -1;
    if (n < 0) return -1;
    const across = shade.width / 64, u = Math.min(63, (x - i * 32) * 2) | 0, v = Math.min(63, (z - j * 32) * 2) | 0;
    return shade.data[(((n / across) | 0) * 64 + v) * shade.width + (n % across) * 64 + u] / 255;
  }

  /** What the big obstacles are stained with, 0 to 255: tire rubber, yellow rock, and how far a ledge is cut away below. */
  stain(x, z, out) {
    const { stains } = this, i = Math.floor(x / BLOCK), j = Math.floor(z / BLOCK), n = stains ? this.sharp.tile(i, j) : -1;
    if (n < 0) return out.fill(0);
    const across = stains.width / 96, u = Math.min(31, (x - i * BLOCK) * 4) | 0, v = Math.min(31, (z - j * BLOCK) * 4) | 0;
    const at = (((n / across) | 0) * 32 + v) * stains.width + (n % across) * 96 + u;
    for (let k = 0; k < 3; k++) out[k] = stains.data[at + k * 32];
    return out;
  }

  /** How high the ground stands in the way, as a sine, in `out.length` directions round a point: west, then by north. */
  horizon(x, y, z, out) {
    for (let k = 0; k < out.length; k++) {
      const a = ((k + 0.5) / out.length - 0.5) * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a);
      let top = 0;
      for (let d = 5; d < 1500; d *= 1.28) top = Math.max(top, (this.mid.at(x + c * d, z + s * d) - y) / d);
      out[k] = top / Math.hypot(1, top);
    }
    return out;
  }

  _cell(i, j) {
    return (j + 512) * 1024 + i + 512;
  }

  /** One square of the ground the tires feel: heights every 0.25 m, or 0.125 m at the big obstacles. */
  block(i, j) {
    const key = this._cell(i, j);
    let b = this.blocks.get(key);
    if (!b) {
      const side = this.sharp.tile(i, j) < 0 ? SIDE : SHARP, step = BLOCK / (side - 1);
      b = new Float32Array(side * side);
      for (let n = 0; n < side; n++) for (let m = 0; m < side; m++) b[n * side + m] = this.shape(i * BLOCK + m * step, j * BLOCK + n * step);
      if (this.blocks.size > 900) this.blocks.delete(this.blocks.keys().next().value);
      this.blocks.set(key, b);
    }
    return b;
  }

  /** The ground without the loose rocks. Matches the drawn triangles. */
  ground(x, z) {
    if (Math.abs(x) >= HALF - BLOCK || Math.abs(z) >= HALF - BLOCK) return this.near.at(x, z);
    const i = Math.floor(x / BLOCK), j = Math.floor(z / BLOCK);
    if (i !== this._i || j !== this._j || !this._b) {
      this._b = this.block(i, j);
      this._side = this._b.length === SIDE * SIDE ? SIDE : SHARP;
      this._i = i;
      this._j = j;
    }
    const g = this._b, side = this._side, per = (side - 1) / BLOCK, u = (x - i * BLOCK) * per, v = (z - j * BLOCK) * per;
    const m = Math.min(side - 2, u | 0), n = Math.min(side - 2, v | 0), a = u - m, b = v - n, k = n * side + m;
    // Same diagonal as the mesh: (m+1, n) to (m, n+1).
    if (a + b <= 1) return g[k] + (g[k + 1] - g[k]) * a + (g[k + side] - g[k]) * b;
    return g[k + side + 1] + (g[k + side] - g[k + side + 1]) * (1 - a) + (g[k + 1] - g[k + side + 1]) * (1 - b);
  }

  heightAt(x, z) {
    let h = this.ground(x, z);
    const i = Math.floor(x / FINE), j = Math.floor(z / FINE);
    if (i !== this._ci || j !== this._cj) {
      this._near = this._rocksAt(i, j);
      this._ci = i;
      this._cj = j;
    }
    for (const p of this._near) {
      const u = (x - p.x) / p.step, v = (z - p.z) / p.step;
      if (u < 0 || v < 0 || u >= p.nx - 1 || v >= p.nz - 1) continue;
      const a = u | 0, b = v | 0, s = u - a, t = v - b, k = b * p.nx + a, d = p.top;
      const y = (d[k] * (1 - s) + d[k + 1] * s) * (1 - t) + (d[k + p.nx] * (1 - s) + d[k + p.nx + 1] * s) * t;
      if (y > h) h = y;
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

  /** Rocks that reach into one 4 m square, ready to be driven over. */
  _rocksAt(i, j) {
    const key = (j + 1024) * 2048 + i + 1024;
    let list = this.beside.get(key);
    if (list) return list;
    list = [];
    const x0 = i * FINE, z0 = j * FINE, { reach } = this, seen = new Set();
    for (const a of [x0 - reach, x0 + FINE + reach]) {
      for (const b of [z0 - reach, z0 + FINE + reach]) seen.add(this.rocks(Math.floor(a / CELL), Math.floor(b / CELL)));
    }
    for (const rocks of seen) {
      for (const p of rocks) {
        const half = p.size * 0.75;
        if (p.at[0] + half > x0 && p.at[0] - half < x0 + FINE && p.at[2] + half > z0 && p.at[2] - half < z0 + FINE) list.push(p.stamp ??= this._stamp(p));
      }
    }
    this.beside.set(key, list);
    return list;
  }

  /** The loose rocks of one 16 m square, laid out the first time they are needed. */
  rocks(i, j) {
    const key = this._cell(i, j);
    let list = this.cells.get(key);
    if (list) return list;
    list = [];
    this.cells.set(key, list);
    if (this.near.tile(i >> 1, j >> 1) < 0) return list;
    const placed = this.placed.get(key) ?? [];
    placed.forEach(([name, x, z, size, turn, pitch, roll, flat, sink], n) => list.push(this._rock(name, key + 100 + n, x, z, size, flat, turn, pitch, roll, sink)));
    const r = rng(key * 7 + 11), kinds = ['block', 'slab', 'wedge', 'stoneA', 'pile', 'block', 'stoneB', 'slab'];
    // More of them, and bigger, lie about where ledges have broken off.
    const broken = this.broken.has(key);
    for (let n = 0; n < (broken ? 70 : 26); n++) {
      const x = (i + r()) * CELL, z = (j + r()) * CELL, big = r() ** (broken ? 3.2 : 5), turn = r() * 6.283, tilt = 0.16 * (r() - 0.5), name = kinds[(r() * kinds.length) | 0], chance = r(), flat = 0.75 + 0.35 * r();
      const size = 0.22 + 1.5 * big, line = this.loop.near(x, z), off = line ? Math.abs(line[0]) : 9;
      // Clear of the wheels, apart from stones small enough to roll over.
      if (off < (size < 0.32 ? 0.2 : 1.25 + size * 0.75)) continue;
      // They come to rest in hollows and at the foot of steps, not out on bare slickrock.
      const h = this.near.at(x, z), e = 2.2, around = (this.near.at(x + e, z) + this.near.at(x - e, z) + this.near.at(x, z + e) + this.near.at(x, z - e)) / 4;
      const slope = Math.hypot(this.near.at(x + 1, z) - this.near.at(x - 1, z), this.near.at(x, z + 1) - this.near.at(x, z - 1)) / 2;
      if (placed.some((p) => Math.hypot(p[1] - x, p[2] - z) < (p[3] + size) * 0.55)) continue;
      if (slope > (broken ? 0.95 : 0.75) || chance > (broken ? 0.12 : 0.1) + 2.2 * Math.max(0, around - h) + (broken ? 0.55 : 0.25) * smooth(0.1, 0.35, slope)) continue;
      list.push(this._rock(name, key + n, x, z, size, flat, turn, tilt));
    }
    return list;
  }

  /** One rock, where it lies. */
  _rock(name, seed, x, z, size, flat, turn, tilt, roll = tilt * 0.7, sink = 0.24) {
    const b = this._shape(name).boundingBox.getSize(new THREE.Vector3()), k = size / Math.max(b.x, b.z), foot = this.shape(x, z);
    const matrix = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(tilt, turn, roll, 'YXZ')).scale(new THREE.Vector3(k, k * flat, k));
    matrix.setPosition(x, foot - b.y * k * flat * sink, z);
    return { name, matrix, seed, size, at: [x, foot, z] };
  }

  _shape(name) {
    const shapes = (this.shapes ??= {}), shape = shapes[name] ?? (shapes[name] = rockGeometry(name.length * 5 + name.charCodeAt(0), 0.5, 0.36, 0.5, 2).translate(0, 0.36, 0));
    if (!shape.boundingBox) shape.computeBoundingBox();
    return shape;
  }

  /** The top of a rock as a small grid of heights, for the tires. */
  _stamp({ name, matrix, size, at: [x, , z] }) {
    const shape = this._shape(name);
    const step = size < 0.5 ? 0.04 : 0.06, half = size * 0.75, nx = Math.ceil((2 * half) / step) + 2, nz = nx, x0 = x - half, z0 = z - half;
    const top = new Float32Array(nx * nz).fill(-1e6), P = shape.attributes.position, I = shape.index, v = [0, 1, 2].map(() => new THREE.Vector3());
    for (let t = 0, count = I ? I.count : P.count; t < count; t += 3) {
      v.forEach((q, n) => {
        q.fromBufferAttribute(P, I ? I.getX(t + n) : t + n).applyMatrix4(matrix);
        q.x = (q.x - x0) / step;
        q.z = (q.z - z0) / step;
      });
      const [A, B, C] = v, det = (B.z - C.z) * (A.x - C.x) + (C.x - B.x) * (A.z - C.z);
      if (Math.abs(det) < 1e-9) continue;
      const m1 = Math.min(nx - 1, Math.ceil(Math.max(A.x, B.x, C.x))), n1 = Math.min(nz - 1, Math.ceil(Math.max(A.z, B.z, C.z)));
      for (let n = Math.max(0, Math.floor(Math.min(A.z, B.z, C.z))); n <= n1; n++) {
        for (let m = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x))); m <= m1; m++) {
          const s = ((B.z - C.z) * (m - C.x) + (C.x - B.x) * (n - C.z)) / det, w = ((C.z - A.z) * (m - C.x) + (A.x - C.x) * (n - C.z)) / det;
          if (s < -1e-6 || w < -1e-6 || s + w > 1 + 1e-6) continue;
          const y = s * A.y + w * B.y + (1 - s - w) * C.y;
          if (y > top[n * nx + m]) top[n * nx + m] = y;
        }
      }
    }
    // Its foot meets the ground instead of dropping away.
    for (let n = 0; n < nz; n++) for (let m = 0; m < nx; m++) if (top[n * nx + m] < -1e5) top[n * nx + m] = this.ground(x0 + m * step, z0 + n * step) - 0.01;
    return { x: x0, z: z0, nx, nz, step, top };
  }
}

export { CELL };
