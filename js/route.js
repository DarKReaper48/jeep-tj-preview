// The way a tight line takes from the winch to its anchor: round the trunks and big rocks that stand in between, and over
// the ground. Like a string pulled tight, it remembers which side of each thing it lies on. Knows nothing about forces.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const cross = (ax, az, bx, bz) => ax * bz - az * bx;
const CORNERS = 12; // of a trunk
const TWIG = 0.012; // m, thinner stems don't stop a line
const MOST = 10; // things it can lie against at once
const OFF = 0.02; // m, half the line and some bark
const ROUGH = 0.05; // m, the same for a rock, whose outline is only known in 24 directions
const GRIP = 2.2; // radians. Bent this far round something, it doesn't jump off to the other side

export const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** How far a rock reaches out at height `y`, in 24 directions from its middle. */
export function section(terrain, { x, z, wide }, y) {
  return Array.from({ length: 24 }, (_, i) => {
    const c = Math.cos((i * Math.PI) / 12), s = Math.sin((i * Math.PI) / 12);
    const onRock = (px, pz) => terrain.heightAt(px, pz) > Math.max(y, terrain.ground(px, pz) + 0.03);
    let r = 0.15;
    while (r < wide * 0.75 && onRock(x + c * r, z + s * r)) r += 0.05;
    return r;
  });
}

/** The corners of the smallest shape without hollows round these points, from +X toward +Z. */
export function hull(points) {
  const list = points.toSorted((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (from) => {
    const out = [];
    for (const p of from) {
      while (out.length > 1 && cross(out.at(-1)[0] - out.at(-2)[0], out.at(-1)[1] - out.at(-2)[1], p[0] - out.at(-2)[0], p[1] - out.at(-2)[1]) <= 1e-9) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(list), ...half(list.toReversed())];
}

const inside = (p, corners) => corners.every((a, i) => {
  const b = corners[(i + 1) % corners.length];
  return cross(b[0] - a[0], b[1] - a[1], p[0] - a[0], p[1] - a[1]) >= 0;
});

/** The corner where a line from `p` touches, with everything else to its left (`side` 1) or right (-1). */
function touch(p, corners, side) {
  let best = 0;
  for (let i = 1; i < corners.length; i++) {
    const a = corners[best], b = corners[i];
    if (side * cross(a[0] - p[0], a[1] - p[1], b[0] - p[0], b[1] - p[1]) < 0) best = i;
  }
  return best;
}

/** How many metres of the way from `a` to `b` run through the shape. */
function through(a, b, corners) {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dz = b[1] - a[1];
  for (let i = 0; i < corners.length; i++) {
    const p = corners[i], q = corners[(i + 1) % corners.length], ex = q[0] - p[0], ez = q[1] - p[1];
    const at = cross(ex, ez, a[0] - p[0], a[1] - p[1]), by = cross(ex, ez, dx, dz);
    if (Math.abs(by) < 1e-12) {
      if (at < 0) return 0;
    } else if (by > 0) t0 = Math.max(t0, -at / by);
    else t1 = Math.min(t1, -at / by);
  }
  return Math.max(0, t1 - t0) * Math.hypot(dx, dz);
}

export class Route {
  constructor(terrain, woods) {
    Object.assign(this, { terrain, woods });
    this.wraps = []; // what the line lies against, from the winch to the anchor: { plant, rock or jeep, side, y, corners }
    this.sides = new Map(); // which side of the trees close by it lies on
    this.path = []; // corners of the line, both ends included
    this.on = []; // and for each of them the wrap it lies against, if any
    this.length = 0;
  }

  /** Everything within `reach` of a spot that can stop the line. */
  things(x, z, reach) {
    return [
      ...this.woods.within(x, z, reach).filter((p) => p.thick >= TWIG).map((plant) => ({ plant, x: plant.x, z: plant.z, r: plant.thick / 2 + OFF })),
      ...(this.terrain.solids?.(x, z, reach + 2) ?? []).map((rock) => ({ rock, x: rock.x, z: rock.z, r: rock.wide * 0.75 })),
    ];
  }

  /**
   * Pull the line tight from `from` to `to`, past the `things` and over the ground. It keeps `spare` metres before its
   * end clear of the ground. `anchor` is what it is hooked to, `jeep` the outline of the Jeep from above.
   */
  lay(from, to, things, anchor, spare = 0.1, jeep = null) {
    this.jeep = jeep;
    const free = things.filter((t) => (t.plant ? t.plant !== anchor.plant && !t.plant.motion?.broken : t.rock !== anchor.rock));
    this.wraps = this.wraps.filter((w) => !w.plant?.motion?.broken);
    for (const w of this.wraps) this._shape(w, w.y);
    const over = new Set(); // rocks that it is shorter to go over
    this._pull(from, to);
    const kept = this.wraps.filter((w) => !w.rock || this._free(w));
    if (kept.length < this.wraps.length) {
      for (const w of this.wraps) if (!kept.includes(w)) over.add(w.rock);
      this.wraps = kept;
      this._pull(from, to);
    }
    for (let turn = 0; turn < 2 * MOST && this.wraps.length < MOST; turn++) {
      const hit = this._hit(from, to, free, over);
      if (!hit) break;
      const { at, wrap } = hit;
      if (wrap.rock) {
        const before = this.wraps, was = this._drape(from, to, spare).length;
        this.wraps = before.toSpliced(at, 0, wrap);
        this._pull(from, to);
        if (this._free(wrap) && this._drape(from, to, spare).length < was) continue;
        this.wraps = before;
        over.add(wrap.rock);
      } else this.wraps.splice(at, 0, wrap);
      this._pull(from, to);
    }
    Object.assign(this, this._drape(from, to, spare));
    this.path.forEach((p, i) => {
      if (this.on[i]) this.on[i].y = p[1];
    });
    this._remember(from, to, free);
    return this;
  }

  /** The outline of a thing at height `y`. */
  _shape(w, y) {
    w.y = y;
    if (w.jeep) {
      w.corners = this.jeep;
      w.at = [0, 1].map((k) => w.corners.reduce((sum, c) => sum + c[k], 0) / w.corners.length);
    } else if (w.plant) {
      const p = w.plant, s = clamp(y - p.y, 0.05, 0.9 * p.high), r = ((p.thick / 2) * (1 - (0.85 * s) / p.high) + OFF) / Math.cos(Math.PI / CORNERS), c = this.woods.along(p, s);
      w.up = s;
      w.at = [c[0], c[2]];
      w.corners = Array.from({ length: CORNERS }, (_, i) => [c[0] + r * Math.cos((i * 2 * Math.PI) / CORNERS), c[2] + r * Math.sin((i * 2 * Math.PI) / CORNERS)]);
    } else if (!w.corners || Math.abs(y - w.cut) > 0.1) {
      const { x, z } = w.rock, ring = section(this.terrain, w.rock, y);
      w.cut = y;
      w.at = [x, z];
      w.corners = hull(ring.map((r, i) => [x + (r + ROUGH) * Math.cos((i * Math.PI) / 12), z + (r + ROUGH) * Math.sin((i * Math.PI) / 12)]));
    }
    return w;
  }

  /** Seen from above: where the line touches each thing. Lets go of those that it doesn't press against any more. */
  _pull(from, to) {
    const a = [from[0], from[2]], b = [to[0], to[2]];
    for (const w of this.wraps) w.in = w.out = null;
    for (let round = 0, moved = true; round < 12 && moved; round++) {
      moved = false;
      for (let i = 0; i < this.wraps.length; i++) {
        const w = this.wraps[i], { corners: c, side } = w, p = this.wraps[i - 1]?.out ?? a, next = this.wraps[i + 1], n = next ? next.in ?? next.at : b;
        let off = inside(p, c) || inside(n, c);
        if (!off) {
          const i0 = touch(p, c, side), i1 = touch(n, c, -side), dx = c[i0][0] - p[0], dz = c[i0][1] - p[1], ex = n[0] - c[i1][0], ez = n[1] - c[i1][1];
          let turn = side * Math.atan2(cross(dx, dz, ex, ez), dx * ex + dz * ez);
          if (turn < 0 && w.turn > GRIP) turn += 2 * Math.PI;
          const steps = (side * (i1 - i0) + c.length) % c.length;
          off = turn < 0 || (turn < 1 && steps > c.length / 2);
          moved ||= w.i0 !== i0 || w.i1 !== i1 || !w.in;
          Object.assign(w, { i0, i1, steps, turn, in: c[i0], out: c[i1] });
        }
        if (!off) continue;
        this.wraps.splice(i--, 1);
        moved = true;
      }
    }
  }

  /** Is there air beside this rock where the line would go, and not another rock? */
  _free(w) {
    if (!this.wraps.includes(w)) return true;
    for (let k = 0; k <= w.steps; k++) {
      const [x, z] = w.corners[(w.i0 + w.side * k + w.corners.length) % w.corners.length], dx = x - w.at[0], dz = z - w.at[1], out = 1 + 0.1 / Math.hypot(dx, dz);
      if (this.terrain.heightAt(w.at[0] + dx * out, w.at[1] + dz * out) > w.y + 0.1) return false;
    }
    return true;
  }

  /** The corners of the line from above, each with the wrap it lies against. */
  _corners(from, to) {
    const out = [[from[0], from[2], null]];
    for (const w of this.wraps) {
      for (let k = 0; k <= w.steps; k++) out.push([...w.corners[(w.i0 + w.side * k + w.corners.length) % w.corners.length], w]);
    }
    out.push([to[0], to[2], null]);
    return out;
  }

  /** The first thing the line runs through, as a new wrap, and its place among the others. */
  _hit(from, to, things, over) {
    const line = this._corners(from, to), all = along(line);
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k];
      if (a[2] && a[2] === b[2]) continue;
      const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz);
      if (this.jeep && !this.wraps.some((w) => w.jeep) && through(a, b, this.jeep) > 0.01 && !inside(a, this.jeep) && !inside(b, this.jeep)) {
        const wrap = this._shape({ jeep: true }, from[1]);
        wrap.side = cross(dx, dz, wrap.at[0] - a[0], wrap.at[1] - a[1]) < 0 ? -1 : 1;
        return { wrap, at: a[2] ? this.wraps.indexOf(a[2]) + 1 : 0 };
      }
      let first = null, nearest = 1;
      for (const t of things) {
        if (l < 0.05 || over.has(t.rock) || this.wraps.some((w) => (t.plant ? w.plant === t.plant : w.rock === t.rock))) continue;
        const f = ((t.x - a[0]) * dx + (t.z - a[1]) * dz) / l ** 2, away = cross(dx, dz, t.x - a[0], t.z - a[1]) / l;
        if (f * l < -t.r - 0.5 || (f - 1) * l > t.r + 0.5 || Math.abs(away) > t.r + 2) continue;
        const s = (all[k - 1] + clamp(f, 0, 1) * l) / all.at(-1), y = Math.max(from[1] + (to[1] - from[1]) * s, this.terrain.ground(t.x, t.z) + 0.02);
        const { plant, rock } = t;
        if (plant ? y > plant.y + 0.9 * plant.high : y > rock.top - 0.25 || Math.abs(away) > t.r) continue;
        const w = this._shape({ plant, rock }, y);
        if (inside(a, w.corners) || inside(b, w.corners)) continue;
        const g = ((w.at[0] - a[0]) * dx + (w.at[1] - a[1]) * dz) / l ** 2, now = cross(dx, dz, w.at[0] - a[0], w.at[1] - a[1]) < 0 ? -1 : 1, was = this.sides.get(plant);
        // A quick swing can carry the line right past a thin stem from one look to the next.
        const passed = was && was !== now && g > 0 && g < 1;
        if (!passed && through(a, b, w.corners) < (rock ? 0.1 : 1e-4)) continue;
        if (g > nearest) continue;
        nearest = g;
        first = Object.assign(w, { side: was ?? now });
      }
      if (first) return { wrap: first, at: a[2] ? this.wraps.indexOf(a[2]) + 1 : 0 };
    }
    return null;
  }

  _remember(from, to, things) {
    this.sides.clear();
    const line = this._corners(from, to);
    for (const { plant, x, z } of things) {
      if (!plant) continue;
      const own = this.wraps.find((w) => w.plant === plant);
      if (own) {
        this.sides.set(plant, own.side);
        continue;
      }
      for (let k = 1; k < line.length; k++) {
        const a = line[k - 1], dx = line[k][0] - a[0], dz = line[k][1] - a[1];
        if (Math.abs(cross(dx, dz, x - a[0], z - a[1])) > 2 * Math.hypot(dx, dz)) continue;
        const [px, , pz] = this.woods.along(plant, 0.5), f = (px - a[0]) * dx + (pz - a[1]) * dz;
        if (f > 0 && f < dx * dx + dz * dz) this.sides.set(plant, cross(dx, dz, px - a[0], pz - a[1]) < 0 ? -1 : 1);
      }
    }
  }

  /** Lay that way over the ground: the line in space, and its length. */
  _drape(from, to, spare) {
    const line = this._corners(from, to), at = along(line), all = at.at(-1), n = Math.min(140, Math.ceil(all / 0.2)), top = [[0, from[1]]];
    const add = (s, y) => {
      while (top.length > 1) {
        const [a, b] = [top.at(-2), top.at(-1)];
        if ((b[1] - a[1]) * (s - a[0]) > (y - a[1]) * (b[0] - a[0])) break;
        top.pop();
      }
      top.push([s, y]);
    };
    const rocks = this.wraps.filter((w) => w.rock);
    for (let i = 1, k = 1; i < n; i++) {
      const s = (i / n) * all;
      if (s < 0.3 || s > all - spare) continue;
      while (at[k] < s) k++;
      const t = (s - at[k - 1]) / (at[k] - at[k - 1]), x = line[k - 1][0] + (line[k][0] - line[k - 1][0]) * t, z = line[k - 1][1] + (line[k][1] - line[k - 1][1]) * t;
      // Where it lies against the side of a rock it doesn't also go over it.
      const beside = rocks.some(({ at: [cx, cz], corners }) => {
        const l = Math.hypot(x - cx, z - cz), k = Math.max(0, 1 - 0.2 / l);
        return inside([cx + (x - cx) * k, cz + (z - cz) * k], corners);
      });
      const y = (beside ? this.terrain.ground(x, z) : this.terrain.heightAt(x, z)) + 0.02;
      if (y > from[1] + ((to[1] - from[1]) * s) / all) add(s, y);
    }
    add(all, to[1]);
    const path = [], on = [];
    for (let i = 0, k = 1; i < line.length; i++) {
      // The bends over the ground that come before this corner.
      for (; k < top.length - 1 && top[k][0] < at[i] - 1e-6; k++) {
        const t = (top[k][0] - at[i - 1]) / (at[i] - at[i - 1]);
        path.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, top[k][1], line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t]);
        on.push(line[i][2] === line[i - 1][2] ? line[i][2] : null);
      }
      const j = Math.max(1, top.findIndex((p) => p[0] >= at[i] - 1e-9)), [a, b] = [top[j - 1], top[j]];
      path.push([line[i][0], a[1] + ((b[1] - a[1]) * (at[i] - a[0])) / (b[0] - a[0] || 1), line[i][1]]);
      on.push(line[i][2]);
    }
    return { path, on, length: total(path) };
  }
}

export const total = (path) => {
  let sum = 0;
  for (let i = 1; i < path.length; i++) sum += dist(path[i], path[i - 1]);
  return sum;
};
/** How far along the line each corner lies, from above. */
const along = (line) => {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  return out;
};
