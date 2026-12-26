// Soft ground on the hilltop: a mud pit, snow over a ridge, and a patch of sand. Each lies on the firm ground the tires
// stand on, as deep as they sink into it, and keeps the tracks they press. The tracks are only drawn (coverview.js).
import { MUD, PACKED, SAND, SNOW } from './surfaces.js';

export const CELL = 0.1; // metres between two points of its shape
const FULL = 200; // untouched ground, in the numbers of the tracks. Above that it is heaped up
const LUG = 0.011, PITCH = 0.074; // how deep and how far apart the bars of the tread print, in metres

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/**
 * How each kind behaves behind a tire: `stay` is the share of its depth left in the bottom of a track, because mud flows
 * back and sand runs down the sides, `heap` how high the edges are pushed up, as a share of the depth, and `print` how
 * clearly the tread shows.
 */
const KINDS = {
  mud: { surface: MUD, stay: 0.42, heap: 0.16, print: 0.5 },
  snow: { surface: SNOW, stay: 0.07, heap: 0.1, print: 1 },
  sand: { surface: SAND, stay: 0.4, heap: 0.14, print: 0.35 },
};

export class Cover {
  /** `depth(x, z)` in metres, below zero where there is none, and `packed(x, z)` from 0 to 1. `fine` is the size of a track's dots. */
  constructor(kind, [x0, z0, x1, z1], depth, { packed = null, fine = 0.025 } = {}) {
    Object.assign(this, { kind, ...KINDS[kind], x0, z0, fine });
    const nx = (this.nx = Math.round((x1 - x0) / CELL) + 1), nz = (this.nz = Math.round((z1 - z0) / CELL) + 1);
    this.depth = new Float32Array(nx * nz);
    this.trodden = packed && new Uint8Array(nx * nz);
    for (let j = 0, k = 0; j < nz; j++) {
      for (let i = 0; i < nx; i++, k++) {
        const x = x0 + i * CELL, z = z0 + j * CELL;
        this.depth[k] = depth(x, z);
        if (packed) this.trodden[k] = 255 * packed(x, z);
      }
    }
    this.w = Math.round((x1 - x0) / fine);
    this.h = Math.round((z1 - z0) / fine);
    this.tracks = new Uint8Array(this.w * this.h).fill(FULL);
    this.fresh = []; // the parts pressed since they were last drawn: [x, y, width, height] in dots
  }

  /** The nearest point of its shape, or -1 outside. */
  _at(x, z) {
    const i = Math.round((x - this.x0) / CELL), j = Math.round((z - this.z0) / CELL);
    return i < 0 || j < 0 || i >= this.nx || j >= this.nz ? -1 : j * this.nx + i;
  }

  /** How far the untouched top is above the firm ground. */
  deep(x, z) {
    const k = this._at(x, z);
    return k < 0 ? 0 : Math.max(0, this.depth[k]);
  }

  /** What the tires feel here, or -1 where it is too thin to matter. */
  surfaceAt(x, z) {
    const k = this._at(x, z);
    if (k < 0) return -1;
    if (this.trodden?.[k] > 127) return this.depth[k] > 0 ? PACKED : -1;
    return this.depth[k] > 0.05 ? this.surface : -1;
  }

  /**
   * Press in what a wheel takes away: as much of its round shape as lies below the top. x, z is where it stands, ax, az
   * the way it rolls, `radius` how far its hub is up and `turned` how far it has rolled, in metres.
   */
  press(x, z, ax, az, radius, turned, half = 0.165) {
    const { fine, w, h, tracks, stay, heap, print, nx, nz } = this, reach = radius * 0.95, side = half + 0.17, scale = fine / CELL;
    const wide = Math.abs(ax) * reach + Math.abs(az) * side, high = Math.abs(az) * reach + Math.abs(ax) * side;
    const i0 = Math.max(0, Math.floor((x - wide - this.x0) / fine)), i1 = Math.min(w - 1, Math.ceil((x + wide - this.x0) / fine));
    const j0 = Math.max(0, Math.floor((z - high - this.z0) / fine)), j1 = Math.min(h - 1, Math.ceil((z + high - this.z0) / fine));
    if (i1 < i0 || j1 < j0) return;
    let any = false;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const dx = this.x0 + (i + 0.5) * fine - x, dz = this.z0 + (j + 0.5) * fine - z, s = dx * ax + dz * az, c = dx * az - dz * ax, off = Math.abs(c) - half;
        if (Math.abs(s) > reach || off > 0.17) continue;
        const deep = this.depth[Math.min(nz - 1, Math.round((j + 0.5) * scale)) * nx + Math.min(nx - 1, Math.round((i + 0.5) * scale))];
        if (deep <= 0) continue;
        const k = j * w + i, was = tracks[k];
        let to = was;
        if (off <= 0) {
          // The middle bars of the tread are set half a step from those on the shoulders.
          const bar = Math.floor((turned + s) / PITCH * 2 + (Math.abs(c) > 0.085 ? 1 : 0)) & 1, up = radius - Math.sqrt(radius * radius - s * s) + bar * LUG * print;
          to = Math.min(was, FULL * Math.max(stay + (bar * LUG * print) / deep, up / deep));
        } else if (was >= FULL && Math.abs(s) < 0.12) to = Math.max(was, FULL * (1 + heap * Math.sin((off / 0.17) * Math.PI)));
        to = Math.round(Math.min(255, to));
        if (to === was) continue;
        tracks[k] = to;
        any = true;
      }
    }
    if (any) this.fresh.push([i0, j0, i1 - i0 + 1, j1 - j0 + 1]);
  }

  /** Smooth it all over again. */
  reset() {
    this.tracks.fill(FULL);
    this.fresh = [[0, 0, this.w, this.h]];
  }
}
